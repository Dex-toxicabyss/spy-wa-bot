import type { WAMessage, WASocket } from 'baileys';
import type { LogExecutionStatus, MessageLogDto, MetaWebhookPayload } from '@spy/shared';
import { AdapterCapabilityError, type AdapterSendResult, type MessagingAdapter } from '../adapters/types.js';
import type { CommandExecutionContext } from '../commands/context.js';
import {
  formatNumber,
  formatWibTime,
  spyCard,
  spyCooldownError,
  spyPaywall,
} from './formatter.js';
import {
  handleFunCommand,
  handleRamalanCommand,
} from '../commands/handlers/fun-ramalan-handler.js';
import {
  handleAnonymousCommand,
  handleGameCommand,
} from '../commands/handlers/game-anon-handler.js';
import { handleBaileysGroupOrOwnerCommand } from '../commands/handlers/group-baileys-handler.js';
import {
  handleMainCommand,
  handleUserEconomyCommand,
} from '../commands/handlers/main-user-handler.js';
import {
  handleMakerCommand,
  handleMediaCommand,
  handleOwnerCloudCommand,
  handleStickerCommand,
  handleToolsCommand,
} from '../commands/handlers/media-tools-maker-owner-handler.js';
import {
  handleAnimeCommand,
  handleDownloaderCommand,
  handleSearchCommand,
} from '../commands/handlers/search-anime-downloader-handler.js';
import type { AppEnv } from '../config/env.js';
import type { AnonymousChatService } from '../services/anonymous-chat.js';
import { BaileysAutomationService } from '../services/baileys-automation-service.js';
import type { DuelService } from '../services/duel-service.js';
import type { GameEngine } from '../services/game-engine.js';
import { computeLevelFromExp } from '../store/helpers.js';
import type { BotStore } from '../store/types.js';
import type { DispatchQueueController } from '../workers/media-worker.js';
import type {
  DownloaderQueueController,
  MakerQueueController,
} from '../commands/context.js';

export interface DispatcherExtraServices {
  automation?: BaileysAutomationService;
  duelService?: DuelService;
  setAutoFarm?: (phone: string, enabled: boolean) => Promise<string>;
  downloaderQueue?: DownloaderQueueController;
  makerQueue?: MakerQueueController;
}

export interface InboundDispatchInput {
  botId?: string | null;
  senderPhone: string;
  senderName: string;
  replyJid?: string;
  messageText: string;
  waMessageId?: string;
  mediaId?: string;
  mediaBase64?: string;
  quotedText?: string;
  rawMessage?: WAMessage | null;
  payloadJson?: unknown;
  adapterOverride?: MessagingAdapter;
  baileysSocket?: WASocket | null;
  storeOverride?: BotStore;
  ownerNumbersOverride?: string[];
}

export interface InboundDispatchOutcome {
  status: LogExecutionStatus;
  latencyMs: number;
  commandMatched: string | null;
  cloudApiSupported: boolean | null;
  logEntry: MessageLogDto;
}

function wrapReplyTargetAdapter(
  base: MessagingAdapter,
  senderPhone: string,
  replyJid?: string,
  privateGroupReplies = false,
  ownerNumbers: string[] = [],
  ownerLabel?: string,
  senderName?: string,
): MessagingAdapter {
  if ((!replyJid || replyJid === senderPhone) && !ownerLabel) return base;
  const mapTarget = (to: string) => (to === senderPhone ? replyJid ?? to : to);
  const isPrivateReply = (to: string) => privateGroupReplies && Boolean(replyJid?.endsWith('@g.us')) &&
    (to === senderPhone || to === replyJid);
  const ownerContext = `Balasan bot untuk ${senderName ?? senderPhone} (${senderPhone}) di ${replyJid}:`;
  const deliver = async (to: string, send: (target: string) => Promise<AdapterSendResult>) => {
    if (!isPrivateReply(to)) return send(mapTarget(to));
    const result = await send(senderPhone);
    for (const owner of new Set(ownerNumbers.filter((phone) => phone !== senderPhone))) {
      await base.sendText(owner, `${ownerContext}\n[Media]`).catch(() => undefined);
      await send(owner).catch(() => undefined);
    }
    return result;
  };
  return {
    channel: base.channel,
    supportsCloudApi: base.supportsCloudApi,
    sendText: (to, body, replyToMessageId) => {
      const addressed = ownerLabel && (to === senderPhone || to === replyJid)
        ? `${ownerLabel}\n${body}` : body;
      if (isPrivateReply(to)) {
        return (async () => {
          const result = await base.sendText(senderPhone, addressed);
          for (const owner of new Set(ownerNumbers.filter((phone) => phone !== senderPhone))) {
            await base.sendText(owner, `${ownerContext}\n${addressed}`).catch(() => undefined);
          }
          return result;
        })();
      }
      return deliver(to, (target) =>
        base.sendText(target, addressed, target === replyJid ? replyToMessageId : undefined));
    },
    sendImageByUrl: (to, imageUrl, caption) => deliver(to, (target) => base.sendImageByUrl(target, imageUrl, caption)),
    uploadMedia: (buffer, mimeType, filename) => base.uploadMedia(buffer, mimeType, filename),
    sendSticker: (to, mediaIdOrUrl, isUrl) => deliver(to, (target) => base.sendSticker(target, mediaIdOrUrl, isUrl)),
    sendImageBuffer: (to, buffer, mimeType, caption, filename) =>
      deliver(to, (target) => base.sendImageBuffer(target, buffer, mimeType, caption, filename)),
    sendStickerBuffer: (to, webpBuffer, filename) =>
      deliver(to, (target) => base.sendStickerBuffer(target, webpBuffer, filename)),
    sendDocumentBuffer: (to, buffer, mimeType, filename, caption) =>
      deliver(to, (target) => base.sendDocumentBuffer(target, buffer, mimeType, filename, caption)),
    downloadMedia: base.downloadMedia ? (id) => base.downloadMedia!(id) : undefined,
    markAsRead: (id, remoteJid, participant) =>
      base.markAsRead(id, remoteJid ?? replyJid, participant),
  };
}

function isGroupAdminParticipant(
  participant: { id: string; admin?: string | null; phoneNumber?: string | null; lid?: string | null },
  senderPhone: string,
  senderJids: Array<string | null | undefined>,
): boolean {
  if (!participant.admin) return false;
  const normalize = (jid: string) => jid.trim().replace(/:\d+(?=@)/, '');
  const ids = [participant.id, participant.phoneNumber, participant.lid]
    .filter((jid): jid is string => Boolean(jid))
    .map(normalize);
  if (senderJids.some((jid) => jid && ids.includes(normalize(jid)))) return true;
  return ids.some((jid) =>
    (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@c.us')) &&
    jid.split('@')[0] === senderPhone,
  );
}

export class CommandDispatcher {
  private readonly fallbackAutomation = new BaileysAutomationService(null);

  constructor(
    private readonly store: BotStore,
    private readonly defaultAdapter: MessagingAdapter,
    private readonly gameEngine: GameEngine,
    private readonly anonService: AnonymousChatService,
    private readonly queue: DispatchQueueController,
    private readonly env: AppEnv,
    private readonly extraServices: DispatcherExtraServices = {},
  ) {}

  private getAutomation(): BaileysAutomationService {
    return this.extraServices.automation ?? this.fallbackAutomation;
  }

  async dispatchWebhookPayload(payload: MetaWebhookPayload): Promise<void> {
    for (const entry of payload.entry) {
      for (const change of entry.changes) {
        const value = change.value;
        const contacts = value.contacts ?? [];
        const messages = value.messages ?? [];
        for (const msg of messages) {
          const contactName =
            contacts.find((c) => c.wa_id === msg.from)?.profile?.name ?? msg.from;
          const textBody =
            msg.text?.body ??
            msg.image?.caption ??
            msg.video?.caption ??
            msg.interactive?.button_reply?.id ??
            msg.interactive?.list_reply?.id ??
            '';
          if (!textBody.trim()) continue;

          await this.dispatchMessage({
            senderPhone: msg.from,
            senderName: contactName,
            messageText: textBody,
            waMessageId: msg.id,
            mediaId: msg.image?.id ?? msg.audio?.id ?? msg.video?.id ?? msg.sticker?.id,
            payloadJson: payload,
          });
        }
      }
    }
  }

  async dispatchMessage(input: InboundDispatchInput): Promise<InboundDispatchOutcome> {
    const startedAtMs = Date.now();
    const activeStore = input.storeOverride ?? this.store;
    const ownerNumbers = input.ownerNumbersOverride ?? this.env.BOT_OWNER_NUMBERS;
    const scopedEnv: AppEnv =
      ownerNumbers === this.env.BOT_OWNER_NUMBERS
        ? this.env
        : { ...this.env, BOT_OWNER_NUMBERS: ownerNumbers };
    const rawAdapter = input.adapterOverride ?? this.defaultAdapter;
    const config = await activeStore.getConfig();
    let user = await activeStore.getOrCreateUser(input.senderPhone,
      ownerNumbers.includes(input.senderPhone) ? 'KING YU RUI ZHEN' : input.senderName);
    if (
      user.premium &&
      user.premiumExpiredAt &&
      new Date(user.premiumExpiredAt).getTime() <= Date.now()
    ) {
      user = (await activeStore.updateUser(user.phone, {
        premium: false,
        vipTier: 'FREE',
        premiumExpiredAt: null,
      })) ?? { ...user, premium: false, vipTier: 'FREE', premiumExpiredAt: null };
    }
    const isOwner = ownerNumbers.includes(input.senderPhone);
    if (isOwner) user = { ...user, pushName: 'KING YU RUI ZHEN' };
    const rawText = input.messageText.trim();
    const isGroup = Boolean(input.replyJid?.endsWith('@g.us'));
    const ns = input.botId ?? 'main';
    const automation = this.getAutomation();
    const rootState = await automation.getState(ns);
    const adapter = wrapReplyTargetAdapter(rawAdapter, input.senderPhone, input.replyJid,
      rootState.privateGroupReplies && !isOwner, ownerNumbers,
      isOwner ? '👑 Owner KING YU RUI ZHEN' : undefined, user.pushName);
    const grpState = isGroup && input.replyJid ? await automation.getGroupState(ns, input.replyJid) : null;
    if (grpState?.groupPremium && !user.premium) {
      user = { ...user, premium: true };
    }

    if ((config.autoReadMessages || rootState.autoread) && input.waMessageId) {
      await adapter.markAsRead(input.waMessageId, input.replyJid, input.senderPhone).catch(() => {});
    }

    const finalize = async (
      status: LogExecutionStatus,
      commandName: string | null,
      category: MessageLogDto['category'],
      responsePreview: string,
      cloudApiSupported: boolean | null,
    ): Promise<InboundDispatchOutcome> => {
      const latencyMs = Math.max(1, Date.now() - startedAtMs);
      const logEntry = await activeStore.appendLog({
        botId: input.botId ?? null,
        waMessageId: input.waMessageId ?? null,
        direction: 'INBOUND',
        senderPhone: input.senderPhone,
        senderName: user.pushName,
        rawText,
        commandName,
        category,
        adapterUsed: adapter.channel,
        status,
        latencyMs,
        responsePreview: responsePreview.slice(0, 300),
        payloadJson: input.payloadJson,
      });
      return {
        status,
        latencyMs,
        commandMatched: commandName,
        cloudApiSupported,
        logEntry,
      };
    };

    if (user.banned && !isOwner) {
      const msg = spyCard({
        title: 'AKUN DIBLOKIR',
        sections: [
          {
            lines: [
              `• Status: *Akses Dibatasi*`,
              `• Alasan: ${user.banReason ?? 'Melanggar ketentuan penggunaan bot.'}`,
              `• Waktu: ${formatWibTime()}`,
            ],
          },
        ],
        footer: `Hubungi Owner melalui ${config.prefix}owner jika butuh peninjauan.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('BANNED', null, null, msg, null);
    }

    const isPrefixed = rawText.startsWith(config.prefix);

    if (!isPrefixed) {
      const autoRespon = await activeStore.findAutoRespon(rawText, input.senderPhone);
      if (autoRespon) {
        const renderedReply = autoRespon.reply.replaceAll('{prefix}', config.prefix);
        await adapter.sendText(input.senderPhone, renderedReply, input.waMessageId);
        return finalize('AUTO_RESPON', null, null, renderedReply, true);
      }

      const relay = await this.anonService.relayMessage(input.senderPhone, rawText, adapter);
      if (relay.relayed) {
        return finalize(
          'ANON_RELAY',
          'anon_relay',
          'ANONYMOUS',
          `Pesan anonim diteruskan ke ${relay.partnerPhone}`,
          true,
        );
      }

      const gameEval = await this.gameEngine.evaluateGuess(
        input.senderPhone,
        rawText,
        config.prefix,
      );
      if (gameEval.handled) {
        if (gameEval.pointsAwarded || gameEval.expAwarded) {
          await activeStore.updateUser(user.phone, {
            pointsDelta: gameEval.pointsAwarded ?? 0,
            expDelta: gameEval.expAwarded ?? 0,
          });
        }
        if (gameEval.replyText) {
          await adapter.sendText(input.senderPhone, gameEval.replyText, input.waMessageId);
        }
        return finalize(
          'GAME_ANSWER',
          'game_guess',
          'GAME',
          gameEval.replyText ?? 'Jawaban game dievaluasi.',
          true,
        );
      }

      if (
        rootState.autochatai &&
        rawText.toLowerCase().includes(config.botName.toLowerCase())
      ) {
        const aiReply = spyCard({
          title: `${config.botName} AI`,
          badge: 'ASISTEN',
          sections: [
            {
              lines: [
                `Hai *${user.pushName}*, ada yang bisa dibantu?`,
                `• Daftar Fitur: \`${config.prefix}menu\``,
                `• Tanya AI: \`${config.prefix}ai <pertanyaan>\``,
              ],
            },
          ],
          footer: `Ketik ${config.prefix}menu untuk menjelajahi seluruh fitur.`,
        });
        await adapter.sendText(input.senderPhone, aiReply, input.waMessageId);
        return finalize('AUTO_RESPON', 'autochatai', 'MAIN', aiReply, true);
      }

      return finalize('SUCCESS', null, null, 'Pesan non-command diabaikan.', true);
    }

    if (rootState.onlygroup && !isGroup && !isOwner) {
      const msg = spyCard({
        title: 'MODE GRUP AKTIF',
        sections: [
          {
            lines: [
              'Bot saat ini hanya melayani perintah di dalam obrolan grup.',
              `• Ruang Saat Ini: *Chat Pribadi*`,
              `• Akses: *Khusus Grup*`,
            ],
          },
        ],
        footer: `Kirim perintah di grup terdaftar atau hubungi ${config.prefix}owner.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (rootState.onlyindo && !input.senderPhone.startsWith('62') && !isOwner) {
      const msg = spyCard({
        title: 'PEMBATASAN WILAYAH',
        badge: '+62',
        sections: [
          {
            lines: [
              'Mode *Only Indonesia (+62)* sedang aktif pada bot ini.',
              'Hanya nomor berkode negara Indonesia yang diizinkan.',
            ],
          },
        ],
        footer: `Hubungi Owner untuk informasi akses global.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (rootState.pconlyprem && !isGroup && !user.premium && !isOwner) {
      const msg = spyPaywall({
        command: 'menu',
        prefix: config.prefix,
        requiredTier: 'PRO',
        currentCredits: user.points,
        perkHighlight: 'Akses penuh seluruh perintah di Chat Pribadi + kuota limit bebas pakai.',
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (
      isGroup &&
      !isOwner &&
      rootState.allowedGroups.length > 0 &&
      input.replyJid &&
      !rootState.allowedGroups.includes(input.replyJid)
    ) {
      const msg = spyCard({
        title: 'GRUP BELUM DIIZINKAN',
        sections: [
          {
            lines: [
              `Grup ini belum masuk daftar izin *${config.prefix}layani* bot.`,
              `• Group JID: \`${input.replyJid}\``,
            ],
          },
          {
            heading: 'Aktivasi Grup',
            lines: [`Minta Owner menjalankan \`${config.prefix}layani\` di grup ini.`],
          },
        ],
        footer: `Ketik ${config.prefix}owner untuk menghubungi pengelola bot.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (isGroup && !isOwner && grpState && grpState.sewaExpiresAt === null && rootState.modesewa === 'warn') {
      const msg = spyCard({
        title: 'MASA SEWA BELUM AKTIF',
        sections: [
          {
            lines: [
              'Grup ini belum memiliki paket sewa aktif (*modesewa*).',
              `• Cek Status: \`${config.prefix}ceksewa\``,
            ],
          },
        ],
        footer: `Hubungi Owner lewat ${config.prefix}sewa untuk mengaktifkan grup.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }

    if (config.maintenanceMode && !isOwner) {
      const msg = spyCard({
        title: 'PEMELIHARAAN SISTEM',
        badge: 'MAINTENANCE',
        sections: [
          {
            lines: [
              `${config.botName} sedang dalam pemeliharaan berkala oleh Owner.`,
              `• Waktu Cek: ${formatWibTime()}`,
            ],
          },
        ],
        footer: 'Silakan coba kembali beberapa saat lagi.',
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (config.mode === 'self' && !isOwner) {
      const msg = spyCard({
        title: 'SELF MODE AKTIF',
        sections: [
          {
            lines: [
              'Bot sedang beroperasi dalam mode privat (*Self Mode*).',
              'Hanya nomor Owner terdaftar yang dapat mengeksekusi perintah.',
            ],
          },
        ],
        footer: `Hubungi ${config.prefix}owner untuk informasi status operasional.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (config.mode === 'onlypremium' && !user.premium && !isOwner) {
      const msg = spyPaywall({
        command: 'menu',
        prefix: config.prefix,
        requiredTier: 'PRO',
        currentCredits: user.points,
        perkHighlight: 'Mode Only Premium sedang aktif — buka akses PRO/ULTIMATE untuk terus memakai bot.',
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }

    const withoutPrefix = rawText.slice(config.prefix.length).trim();
    if (!withoutPrefix) {
      return finalize('SUCCESS', null, null, 'Prefix tanpa perintah diabaikan.', true);
    }

    const parts = withoutPrefix.split(/\s+/);
    const cmdToken = (parts[0] || '').toLowerCase();
    const args = parts.slice(1);
    const rawArgs = withoutPrefix.slice(cmdToken.length).trim();

    const cmd = await activeStore.getCommand(cmdToken);
    if (!cmd) {
      const msg = spyCard({
        title: 'PERINTAH TIDAK DIKENAL',
        badge: `${config.prefix}${cmdToken}`,
        sections: [
          {
            lines: [
              `Perintah \`${config.prefix}${cmdToken}\` tidak terdaftar di katalog ${config.botName}.`,
              `• Prefix Aktif: \`${config.prefix}\``,
            ],
          },
          {
            heading: 'Saran Cepat',
            lines: [
              `• Daftar Lengkap: \`${config.prefix}menu\``,
              `• Cek Profil: \`${config.prefix}profile\``,
            ],
          },
        ],
        footer: `Ketik ${config.prefix}menu untuk melihat seluruh perintah tersedia.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('ERROR', cmdToken, null, msg, null);
    }

    if (!cmd.enabled) {
      const msg = spyCard({
        title: 'PERINTAH DINONAKTIFKAN',
        badge: `${config.prefix}${cmd.name}`,
        sections: [
          {
            lines: [
              `Perintah \`${config.prefix}${cmd.name}\` sedang dinonaktifkan oleh admin.`,
              `• Kategori: *${cmd.category}*`,
            ],
          },
        ],
        footer: `Ketik ${config.prefix}menu untuk memilih perintah lain.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }

    try {
      if (!cmd.cloudApiSupported && adapter.supportsCloudApi) {
        throw new AdapterCapabilityError(
          cmd.name,
          cmd.unavailableReason ??
            `Perintah ${config.prefix}${cmd.name} membutuhkan Baileys WebSocket adapter.`,
        );
      }
    } catch (err) {
      if (err instanceof AdapterCapabilityError) {
        const msg = spyCard({
          title: 'Adapter Baileys Diperlukan',
          badge: `${config.prefix}${err.commandName}`,
          sections: [
            {
              lines: [
                `• Kategori: *${cmd.category}*`,
                `• Status Cloud API: *Tidak Didukung*`,
                `• Alasan: ${err.message}`,
              ],
            },
            {
              heading: 'Solusi Koneksi',
              lines: ['Hubungkan sesi WhatsApp Web di menu Link Device (Baileys Adapter) Dashboard.'],
            },
          ],
          footer: `Ketik ${config.prefix}status untuk mengecek adapter aktif saat ini.`,
        });
        await adapter.sendText(input.senderPhone, msg, input.waMessageId);
        return finalize('ADAPTER_UNSUPPORTED', cmd.name, cmd.category, msg, false);
      }
      throw err;
    }

    if (cmd.accessLevel === 'owner' && !isOwner) {
      const msg = spyCard({
        title: 'AKSES KHUSUS OWNER',
        badge: `${config.prefix}${cmd.name}`,
        sections: [
          {
            lines: [
              `Perintah \`${config.prefix}${cmd.name}\` dibatasi hanya untuk Owner utama bot.`,
              `• Level Dibutuhkan: *Owner*`,
            ],
          },
        ],
        footer: `Ketik ${config.prefix}owner untuk melihat daftar kontak Owner resmi.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }

    if (cmd.accessLevel === 'registered' && !user.registered && !isOwner) {
      const msg = spyCard({
        title: 'REGISTRASI DIPERLUKAN',
        badge: `${config.prefix}${cmd.name}`,
        sections: [
          {
            lines: [
              `Daftar akun terlebih dahulu sebelum menjalankan \`${config.prefix}${cmd.name}\`.`,
              `• Bonus Daftar: *+250 Points*`,
            ],
          },
          {
            heading: 'Cara Daftar Cepat',
            lines: [
              `\`${config.prefix}register NamaKamu\``,
              `• Contoh: \`${config.prefix}register Raffa\``,
            ],
          },
        ],
        footer: `Ketik ${config.prefix}register untuk langsung mengaktifkan akunmu.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }

    if (
      !isOwner &&
      (cmd.accessLevel === 'premium' || cmd.minPlan === 'PRO' || cmd.minPlan === 'ULTIMATE')
    ) {
      if (!user.premium && user.vipTier === 'FREE') {
        const msg = spyPaywall({
          command: cmd.name,
          prefix: config.prefix,
          requiredTier: cmd.minPlan === 'ULTIMATE' ? 'ULTIMATE' : 'PRO',
          creditCost: 5000,
          currentCredits: user.points,
          perkHighlight:
            'Akses AI Assistant, Cloud Maker PRO, Poll/Absen Grup, limit harian Unlimited & multiplier 1.5x–2.0x.',
        });
        await adapter.sendText(input.senderPhone, msg, input.waMessageId);
        return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
      }
      if (cmd.minPlan === 'ULTIMATE' && user.vipTier !== 'ULTIMATE') {
        const msg = spyPaywall({
          command: cmd.name,
          prefix: config.prefix,
          requiredTier: 'ULTIMATE',
          creditCost: 10000,
          currentCredits: user.points,
          perkHighlight:
            'Buka 8 Interactive Games, AutoFarm otomatis 2 jam sekali, multiplier reward 2.0x & kuota bot maksimal.',
        });
        await adapter.sendText(input.senderPhone, msg, input.waMessageId);
        return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
      }
    }

    const ownerGlobalGroupToggle = isOwner && cmd.category === 'GROUP' && /^global(?:\s|$)/i.test(rawArgs);
    if (cmd.groupOnly && !isGroup && !(cmd.name === 'antiedit' && isOwner) && !ownerGlobalGroupToggle) {
      const msg = spyCard({
        title: 'KHUSUS OBROLAN GRUP',
        sections: [{ lines: [`Jalankan ${config.prefix}${cmd.name} di dalam grup WhatsApp.`] }],
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }

    if (cmd.adminOnly && !isOwner) {
      const metadata = isGroup && input.replyJid && input.baileysSocket
        ? await input.baileysSocket.groupMetadata(input.replyJid).catch(() => null)
        : null;
      const senderJids = [
        input.rawMessage?.key.participant,
        input.rawMessage?.key.participantAlt,
        input.rawMessage?.participant,
      ];
      const isAdmin = metadata?.participants.some((participant) =>
        isGroupAdminParticipant(participant, input.senderPhone, senderJids),
      ) ?? false;
      if (!isAdmin) {
        const msg = spyCard({
          title: metadata ? 'AKSES ADMIN GRUP DIPERLUKAN' : 'STATUS ADMIN BELUM DAPAT DIVERIFIKASI',
          sections: [{ lines: [`Perintah ${config.prefix}${cmd.name} hanya dapat dijalankan admin grup.`] }],
        });
        await adapter.sendText(input.senderPhone, msg, input.waMessageId);
        return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
      }
    }

    if (!isOwner && cmd.cooldownSeconds > 0) {
      const cd = await activeStore.checkCooldown(input.senderPhone, cmd.name, cmd.cooldownSeconds);
      if (!cd.allowed) {
        const msg = spyCooldownError({
          command: cmd.name,
          prefix: config.prefix,
          remainingSec: cd.remainingSeconds,
          tierHint: user.premium
            ? `Status *${user.vipTier}* aktif — jeda standar perintah ini ${cmd.cooldownSeconds} detik untuk menjaga stabilitas.`
            : `Paket *FREE* terkena jeda ${cmd.cooldownSeconds} detik. Member PRO/ULTIMATE mendapat bonus prioritas & limit Unlimited.`,
        });
        await adapter.sendText(input.senderPhone, msg, input.waMessageId);
        return finalize('RATE_LIMITED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
      }
    }

    if (!isOwner && !user.premium && cmd.limitCost > 0 && user.limitRemaining < cmd.limitCost) {
      const msg = spyCard({
        title: 'KUOTA LIMIT HABIS',
        badge: `${config.prefix}${cmd.name}`,
        sections: [
          {
            lines: [
              `• Kebutuhan Perintah: *${formatNumber(cmd.limitCost)} Limit*`,
              `• Sisa Kuota Kamu: *${formatNumber(user.limitRemaining)} Limit*`,
              `• Saldo Dompet: *${formatNumber(user.points)} Points*`,
            ],
          },
          {
            heading: 'Isi Ulang Kuota',
            lines: [
              `• Klaim Harian Gratis: \`${config.prefix}daily\``,
              `• Beli Limit (50 Pts/1): \`${config.prefix}buy limit 5\``,
            ],
          },
        ],
        footer: `Ketik ${config.prefix}upgrade untuk kuota harian Unlimited selamanya.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('INSUFFICIENT_FUNDS', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }

    const ctx: CommandExecutionContext = {
      botId: input.botId ?? null,
      prefix: config.prefix,
      invokedCommand: cmdToken,
      store: activeStore,
      adapter,
      config,
      user,
      command: cmd,
      args,
      rawArgs,
      senderPhone: input.senderPhone,
      senderName: user.pushName,
      replyJid: input.replyJid,
      baileysSocket: input.baileysSocket,
      rawMessage: input.rawMessage,
      quotedText: input.quotedText,
      isOwner,
      messageId: input.waMessageId,
      mediaId: input.mediaId,
      mediaBase64: input.mediaBase64,
      gameEngine: this.gameEngine,
      anonService: this.anonService,
      queue: this.queue,
      automation,
      duelService: this.extraServices.duelService,
      setAutoFarm: this.extraServices.setAutoFarm,
      downloaderQueue: this.extraServices.downloaderQueue,
      makerQueue: this.extraServices.makerQueue,
      env: scopedEnv,
      startedAtMs,
    };

    try {
      let preview = '';
      if (!cmd.cloudApiSupported) {
        preview = await handleBaileysGroupOrOwnerCommand(ctx);
      } else {
        switch (cmd.category) {
          case 'MAIN':
            preview =
              (await handleMainCommand(ctx)) ??
              `Perintah utama ${config.prefix}${cmd.name} selesai diproses.`;
            break;
          case 'USER':
            preview = await handleUserEconomyCommand(ctx);
            break;
          case 'FUN':
            preview = await handleFunCommand(ctx);
            break;
          case 'RAMALAN':
            preview = await handleRamalanCommand(ctx);
            break;
          case 'SEARCH':
            preview = await handleSearchCommand(ctx);
            break;
          case 'ANIME':
            preview = await handleAnimeCommand(ctx);
            break;
          case 'DOWNLOADER':
            preview = await handleDownloaderCommand(ctx);
            break;
          case 'GAME':
            preview = await handleGameCommand(ctx);
            break;
          case 'ANONYMOUS':
            preview = await handleAnonymousCommand(ctx);
            break;
          case 'STICKER':
            preview = await handleStickerCommand(ctx);
            break;
          case 'MEDIA':
            preview = await handleMediaCommand(ctx);
            break;
          case 'TOOLS':
            preview = await handleToolsCommand(ctx);
            break;
          case 'MAKER':
            preview = await handleMakerCommand(ctx);
            break;
          case 'OWNER':
            preview = await handleOwnerCloudCommand(ctx);
            break;
          case 'GROUP':
            preview = await handleBaileysGroupOrOwnerCommand(ctx);
            break;
        }
      }

      // Charge only completed operations. Worker queues charge nothing at enqueue time.
      const failureCard = /╭───「 \*[^\n]*(?:FORMAT KURANG TEPAT|OFFLINE|BELUM TERSEDIA|TIDAK DITEMUKAN|TIDAK TERJANGKAU|GAGAL|TERLALU BESAR|KENDALA|TIDAK VALID|BELUM ADA)/i.test(preview);
      if (
        !isOwner && !user.premium && cmd.limitCost > 0 &&
        ctx.limitChargeable !== false && !failureCard &&
        !preview.includes('FORMAT KURANG TEPAT')
      ) {
        const currentUser = await activeStore.getUserByPhone(user.phone);
        if (currentUser) {
          await activeStore.updateUser(user.phone, {
            limitRemaining: Math.max(0, currentUser.limitRemaining - cmd.limitCost),
          });
        }
      }

      await Promise.all([
        activeStore.incrementCommandUsage(cmd.name),
        activeStore.updateUser(user.phone, {
          commandCountDelta: 1,
          expDelta: 5,
        }),
      ]);

      if (grpState?.levelling) {
        const fresh = await activeStore.getUserByPhone(user.phone);
        if (fresh && computeLevelFromExp(fresh.exp) > user.level) {
          const levelMsg = spyCard({
            title: 'NAIK LEVEL',
            badge: `LV ${fresh.level}`,
            sections: [
              {
                lines: [
                  `• Pemain: *${user.pushName}*`,
                  `• Progres Level: ${user.level} → *${fresh.level}*`,
                  `• Total EXP: *${formatNumber(fresh.exp)}*`,
                ],
              },
            ],
            footer: `Ketik ${config.prefix}profile untuk melihat rincian statistik terbaru.`,
          });
          await adapter.sendText(input.senderPhone, levelMsg).catch(() => {});
        }
      }

      return finalize('SUCCESS', cmd.name, cmd.category, preview, cmd.cloudApiSupported);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Kendala internal layanan.';
      const msg = spyCard({
        title: 'KENDALA EKSEKUSI',
        badge: `${config.prefix}${cmd.name}`,
        sections: [
          {
            lines: [
              `Perintah \`${config.prefix}${cmd.name}\` belum dapat diselesaikan saat ini.`,
              `• Rincian: ${detail}`,
              `• Waktu: ${formatWibTime()}`,
            ],
          },
        ],
        footer: `Ulangi beberapa saat lagi atau ketik ${config.prefix}report untuk melapor.`,
      });
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('ERROR', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }
  }
}
