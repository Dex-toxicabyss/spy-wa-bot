import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import type { LogExecutionStatus, MessageLogDto, MetaWebhookPayload } from '@spy/shared';
import { AdapterCapabilityError, type MessagingAdapter } from '../adapters/types.js';
import type { CommandExecutionContext } from '../commands/context.js';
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
): MessagingAdapter {
  if (!replyJid || replyJid === senderPhone) return base;
  const mapTarget = (to: string) => (to === senderPhone ? replyJid : to);
  return {
    channel: base.channel,
    supportsCloudApi: base.supportsCloudApi,
    sendText: (to, body, replyToMessageId) => base.sendText(mapTarget(to), body, replyToMessageId),
    sendImageByUrl: (to, imageUrl, caption) => base.sendImageByUrl(mapTarget(to), imageUrl, caption),
    uploadMedia: (buffer, mimeType, filename) => base.uploadMedia(buffer, mimeType, filename),
    sendSticker: (to, mediaIdOrUrl, isUrl) => base.sendSticker(mapTarget(to), mediaIdOrUrl, isUrl),
    sendImageBuffer: (to, buffer, mimeType, caption, filename) =>
      base.sendImageBuffer(mapTarget(to), buffer, mimeType, caption, filename),
    sendStickerBuffer: (to, webpBuffer, filename) =>
      base.sendStickerBuffer(mapTarget(to), webpBuffer, filename),
    sendDocumentBuffer: (to, buffer, mimeType, filename, caption) =>
      base.sendDocumentBuffer(mapTarget(to), buffer, mimeType, filename, caption),
    downloadMedia: base.downloadMedia ? (id) => base.downloadMedia!(id) : undefined,
    markAsRead: (id, remoteJid, participant) =>
      base.markAsRead(id, remoteJid ?? replyJid, participant),
  };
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
    const adapter = wrapReplyTargetAdapter(rawAdapter, input.senderPhone, input.replyJid);
    const config = await activeStore.getConfig();
    let user = await activeStore.getOrCreateUser(input.senderPhone, input.senderName);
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
    const rawText = input.messageText.trim();
    const isGroup = Boolean(input.replyJid?.endsWith('@g.us'));
    const ns = input.botId ?? 'main';
    const automation = this.getAutomation();
    const rootState = await automation.getState(ns);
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
      const msg = `🚫 Akun kamu diblokir: ${user.banReason ?? 'Melanggar ketentuan layanan.'}`;
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('BANNED', null, null, msg, null);
    }

    const isPrefixed = rawText.startsWith(config.prefix);

    if (!isPrefixed) {
      const autoRespon = await activeStore.findAutoRespon(rawText);
      if (autoRespon) {
        await adapter.sendText(input.senderPhone, autoRespon.reply, input.waMessageId);
        return finalize('AUTO_RESPON', null, null, autoRespon.reply, true);
      }

      const relay = await this.anonService.relayMessage(input.senderPhone, rawText, adapter);
      if (relay.relayed) {
        return finalize(
          'ANON_RELAY',
          'anon_relay',
          'ANONYMOUS',
          `Relayed to ${relay.partnerPhone}`,
          true,
        );
      }

      const gameEval = await this.gameEngine.evaluateGuess(input.senderPhone, rawText);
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
        return finalize('GAME_ANSWER', 'game_guess', 'GAME', gameEval.replyText ?? 'OK', true);
      }

      if (
        rootState.autochatai &&
        rawText.toLowerCase().includes(config.botName.toLowerCase())
      ) {
        const aiReply = `🤖 *${config.botName} AI:* Hai ${user.pushName}! Ada yang bisa dibantu? Ketik *${config.prefix}menu* untuk daftar fitur atau *${config.prefix}ai <tanya>*.`;
        await adapter.sendText(input.senderPhone, aiReply, input.waMessageId);
        return finalize('AUTO_RESPON', 'autochatai', 'MAIN', aiReply, true);
      }

      return finalize('SUCCESS', null, null, 'Pesan non-command diabaikan', true);
    }

    if (rootState.onlygroup && !isGroup && !isOwner) {
      const msg = '👥 Mode *Only Group* aktif: bot hanya melayani perintah di dalam grup.';
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (rootState.onlyindo && !input.senderPhone.startsWith('62') && !isOwner) {
      const msg = '🌏 Mode *Only Indonesia* aktif (+62).';
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (rootState.pconlyprem && !isGroup && !user.premium && !isOwner) {
      const msg = '⭐ Obrolan pribadi bot dikhususkan untuk member Premium.';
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
      const msg = '🚫 Grup ini belum masuk daftar izin *!layani* bot.';
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (isGroup && !isOwner && grpState && grpState.sewaExpiresAt === null && rootState.modesewa === 'warn') {
      const msg = '⏳ Grup ini belum menyewa bot (*modesewa*). Hubungi Owner.';
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }

    if (config.maintenanceMode && !isOwner) {
      const msg = '🛠️ Bot sedang dalam pemeliharaan (Maintenance Mode).';
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (config.mode === 'self' && !isOwner) {
      const msg = '🔒 Bot sedang dalam *Self Mode* (khusus Owner).';
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }
    if (config.mode === 'onlypremium' && !user.premium && !isOwner) {
      const msg = '⭐ Bot sedang dalam mode *Only Premium*.';
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', null, null, msg, true);
    }

    const withoutPrefix = rawText.slice(config.prefix.length).trim();
    if (!withoutPrefix) {
      return finalize('SUCCESS', null, null, 'Prefix kosong', true);
    }

    const parts = withoutPrefix.split(/\s+/);
    const cmdToken = (parts[0] || '').toLowerCase();
    const args = parts.slice(1);
    const rawArgs = withoutPrefix.slice(cmdToken.length).trim();

    const cmd = await activeStore.getCommand(cmdToken);
    if (!cmd) {
      const msg = `❓ Command *${config.prefix}${cmdToken}* tidak dikenal. Ketik *${config.prefix}menu* untuk melihat daftar perintah.`;
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('ERROR', cmdToken, null, msg, null);
    }

    if (!cmd.enabled) {
      const msg = `⛔ Command *${config.prefix}${cmd.name}* sedang dinonaktifkan oleh admin.`;
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }

    try {
      if (!cmd.cloudApiSupported && adapter.supportsCloudApi) {
        throw new AdapterCapabilityError(
          cmd.name,
          cmd.unavailableReason ??
            `Command ${config.prefix}${cmd.name} membutuhkan Baileys WebSocket adapter.`,
        );
      }
    } catch (err) {
      if (err instanceof AdapterCapabilityError) {
        const msg = [
          `⚠️ *Adapter Baileys Diperlukan*`,
          `Command *${config.prefix}${err.commandName}* (${cmd.category}) tidak didukung oleh Meta WhatsApp Cloud API resmi.`,
          `Alasan: ${err.message}`,
        ].join('\n');
        await adapter.sendText(input.senderPhone, msg, input.waMessageId);
        return finalize('ADAPTER_UNSUPPORTED', cmd.name, cmd.category, msg, false);
      }
      throw err;
    }

    if (cmd.accessLevel === 'owner' && !isOwner) {
      const msg = `🔐 Command *${config.prefix}${cmd.name}* hanya dapat dijalankan oleh Owner.`;
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }

    if (cmd.accessLevel === 'registered' && !user.registered && !isOwner) {
      const msg = `📝 Daftar akun terlebih dahulu dengan *${config.prefix}register <nama>* untuk memakai *${config.prefix}${cmd.name}*.`;
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }

    if (
      !isOwner &&
      (cmd.accessLevel === 'premium' || cmd.minPlan === 'PRO' || cmd.minPlan === 'ULTIMATE')
    ) {
      if (!user.premium && user.vipTier === 'FREE') {
        const msg = `⭐ Fitur *${config.prefix}${cmd.name}* khusus member Premium (*PRO / ULTIMATE*). Ketik *${config.prefix}buy premium* atau upgrade di dashboard.`;
        await adapter.sendText(input.senderPhone, msg, input.waMessageId);
        return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
      }
      if (cmd.minPlan === 'ULTIMATE' && user.vipTier !== 'ULTIMATE') {
        const msg = `💎 Fitur *${config.prefix}${cmd.name}* khusus paket *ULTIMATE (Max)*.`;
        await adapter.sendText(input.senderPhone, msg, input.waMessageId);
        return finalize('DISABLED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
      }
    }

    if (!isOwner && cmd.cooldownSeconds > 0) {
      const cd = await activeStore.checkCooldown(input.senderPhone, cmd.name, cmd.cooldownSeconds);
      if (!cd.allowed) {
        const msg = `⏳ Cooldown *${config.prefix}${cmd.name}*: tunggu ${cd.remainingSeconds} detik lagi.`;
        await adapter.sendText(input.senderPhone, msg, input.waMessageId);
        return finalize('RATE_LIMITED', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
      }
    }

    if (!isOwner && !user.premium && cmd.limitCost > 0 && user.limitRemaining < cmd.limitCost) {
      const msg = `⚡ Limit tidak cukup (butuh ${cmd.limitCost}, sisa ${user.limitRemaining}). Klaim *${config.prefix}daily* atau beli di *${config.prefix}shop*.`;
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('INSUFFICIENT_FUNDS', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }

    if (!isOwner && cmd.limitCost > 0 && !user.premium) {
      await activeStore.updateUser(user.phone, {
        limitRemaining: Math.max(0, user.limitRemaining - cmd.limitCost),
      });
    }

    const ctx: CommandExecutionContext = {
      botId: input.botId ?? null,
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
            preview = (await handleMainCommand(ctx)) ?? 'OK';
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
          await adapter
            .sendText(
              input.senderPhone,
              `🎉 *LEVEL UP!* @${user.pushName} naik ke *Level ${fresh.level}*!`,
            )
            .catch(() => {});
        }
      }

      return finalize('SUCCESS', cmd.name, cmd.category, preview, cmd.cloudApiSupported);
    } catch (err) {
      const msg = `⚠️ Terjadi kesalahan saat menjalankan *${config.prefix}${cmd.name}*: ${
        err instanceof Error ? err.message : 'Unknown error'
      }`;
      await adapter.sendText(input.senderPhone, msg, input.waMessageId);
      return finalize('ERROR', cmd.name, cmd.category, msg, cmd.cloudApiSupported);
    }
  }
}
