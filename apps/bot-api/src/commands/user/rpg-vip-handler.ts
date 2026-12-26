import type { VipTier } from '@spy/shared';
import {
  formatNumber,
  formatWibTime,
  maskPhone,
  progressBar,
  spyCard,
  spyCooldownError,
  spyEmptyList,
  spyPaywall,
  spyUsageError,
} from '../../core/formatter.js';
import { CRYPTO_PRICES, SHOP_ITEMS } from '../../data/knowledge-base.js';
import type { BotUserRecord } from '../../store/types.js';
import { safeFetchJson } from '../../utils/http.js';
import type { CommandExecutionContext } from '../context.js';

export type GachaRarity = 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY';

export interface GachaOutcome {
  rarity: GachaRarity;
  rewardPoints: number;
  itemCode: string;
}

const VIP_SHOP_ITEMS = [
  { id: 'dragon_pickaxe', name: 'Dragon Pickaxe', price: 2200, rarity: 'EPIC', minTier: 'PRO' as const },
  { id: 'golden_rod', name: 'Golden Rod', price: 2000, rarity: 'EPIC', minTier: 'PRO' as const },
  { id: 'mythic_crate', name: 'Mythic Crate', price: 4500, rarity: 'LEGENDARY', minTier: 'ULTIMATE' as const },
];

const PET_CATALOG = [
  { type: 'cat', label: 'Cyber Cat', cost: 1200, bonusType: 'EXP +15%' },
  { type: 'fox', label: 'Emerald Fox', cost: 1800, bonusType: 'POINTS +15%' },
  { type: 'phoenix', label: 'Solar Phoenix', cost: 3500, bonusType: 'LUCK +20%' },
  { type: 'dragon', label: 'Void Dragon', cost: 6000, bonusType: 'ALL +25%' },
];

export function getVipMultiplier(vipTier: VipTier): number {
  if (vipTier === 'ULTIMATE') return 2.0;
  if (vipTier === 'PRO') return 1.5;
  return 1.0;
}

export function isTierAtLeast(tier: VipTier, required: 'PRO' | 'ULTIMATE'): boolean {
  if (required === 'PRO') return tier === 'PRO' || tier === 'ULTIMATE';
  return tier === 'ULTIMATE';
}

export function rollWeightedGacha(luckBonus = 0, rollInput?: number): GachaOutcome {
  const roll = Math.min(0.999999, Math.max(0, (rollInput ?? Math.random()) + luckBonus));
  if (roll >= 0.97) {
    return { rarity: 'LEGENDARY', rewardPoints: 1200, itemCode: 'mythic_crate' };
  }
  if (roll >= 0.85) {
    return { rarity: 'EPIC', rewardPoints: 600, itemCode: 'diamond' };
  }
  if (roll >= 0.60) {
    return { rarity: 'RARE', rewardPoints: 320, itemCode: 'lucky_charm' };
  }
  return { rarity: 'COMMON', rewardPoints: 120, itemCode: 'potion' };
}

function computeRegeneratedEnergy(user: BotUserRecord): { energy: number; maxEnergy: number; nowIso: string } {
  const lastMs = user.lastEnergyAt ? new Date(user.lastEnergyAt).getTime() : Date.now();
  const elapsedMin = Math.max(0, Math.floor((Date.now() - lastMs) / 120_000));
  const energy = Math.min(user.maxEnergy, user.energy + elapsedMin);
  return { energy, maxEnergy: user.maxEnergy, nowIso: new Date().toISOString() };
}

function renderShopDesc(desc: string, prefix: string): string {
  return desc.replaceAll('{prefix}', prefix).replace(/!([a-z]+)/g, `${prefix}$1`);
}

function buildUpgradeCard(user: BotUserRecord, prefix: string): string {
  return spyCard({
    title: 'UPGRADE PAKET VIP',
    badge: user.vipTier,
    sections: [
      {
        lines: [
          `• Paket Saat Ini: *${user.vipTier}*`,
          `• Saldo Dompet: *${formatNumber(user.points)} Points*`,
        ],
      },
      {
        heading: 'Pilihan Paket 30 Hari',
        lines: [
          `• *PRO* (5.000 Points): Unlimited Limit, AI + Maker PRO, Multiplier *1.5x*`,
          `• *ULTIMATE* (10.000 Points): Semua fitur PRO + 8 Max Games + AutoFarm + Multiplier *2.0x*`,
        ],
      },
      {
        heading: 'Cara Upgrade',
        lines: [
          `• \`${prefix}buy pro\` — Aktivasi PRO 30 hari`,
          `• \`${prefix}buy ultimate\` — Aktivasi ULTIMATE 30 hari`,
        ],
      },
    ],
    footer: `Kumpulkan Points lewat ${prefix}daily, ${prefix}mine, atau ${prefix}tebakkata.`,
  });
}

export async function handleRpgAndEconomyCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, config, store, user, args, rawArgs, adapter, senderPhone, isOwner } = ctx;
  const prefix = ctx.prefix || config.prefix;
  const name = command.name;
  const multiplier = getVipMultiplier(user.vipTier);

  if (name === 'daily') {
    const now = Date.now();
    if (user.lastDailyAt) {
      const elapsed = now - new Date(user.lastDailyAt).getTime();
      const cooldownMs = 86_400_000;
      if (elapsed < cooldownMs) {
        const remainingSec = Math.max(1, Math.ceil((cooldownMs - elapsed) / 1000));
        const msg = spyCooldownError({
          command: 'daily',
          prefix,
          remainingSec,
          tierHint: user.premium
            ? `Kamu juga dapat mengklaim bonus ekstra melalui *${prefix}vipdaily* untuk tier *${user.vipTier}*.`
            : `Upgrade ke PRO/ULTIMATE untuk menikmati multiplier reward 1.5x–2.0x setiap kali klaim.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }
    const rewardPts = Math.round(config.defaultDailyPoints * multiplier);
    const rewardExp = Math.round(50 * multiplier);
    const rewardLim = config.defaultDailyLimit;
    const updated = await store.updateUser(user.phone, {
      pointsDelta: rewardPts,
      limitRemaining: user.limitRemaining + rewardLim,
      expDelta: rewardExp,
      energy: user.maxEnergy,
      lastEnergyAt: new Date(now).toISOString(),
      lastDailyAt: new Date(now).toISOString(),
    });
    const msg = spyCard({
      title: 'KLAIM HARIAN',
      badge: `${user.vipTier} ${multiplier}x`,
      sections: [
        {
          lines: [
            `• Points Diterima: *+${formatNumber(rewardPts)}* (Total: *${formatNumber(updated?.points ?? user.points + rewardPts)}*)`,
            `• Limit Harian: *+${formatNumber(rewardLim)}* (Sisa: *${formatNumber(updated?.limitRemaining ?? user.limitRemaining + rewardLim)}*)`,
            `• Bonus EXP: *+${formatNumber(rewardExp)} EXP*`,
            `• Energy RPG: \`${progressBar(user.maxEnergy, user.maxEnergy, 10)}\``,
          ],
        },
      ],
      footer: `Ketik ${prefix}profile untuk melihat ringkasan akun atau ${prefix}shop untuk belanja.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'weekly') {
    const now = Date.now();
    if (user.lastWeeklyAt && now - new Date(user.lastWeeklyAt).getTime() < 7 * 86_400_000) {
      const remainingSec = Math.max(
        1,
        Math.ceil((7 * 86_400_000 - (now - new Date(user.lastWeeklyAt).getTime())) / 1000),
      );
      const msg = spyCooldownError({
        command: 'weekly',
        prefix,
        remainingSec,
        tierHint: `Klaim mingguan aktif setiap 7 hari. Sambil menunggu, manfaatkan ${prefix}daily atau ${prefix}mine.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const pts = Math.round(2500 * multiplier);
    const expGain = Math.round(200 * multiplier);
    const updated = await store.updateUser(user.phone, {
      pointsDelta: pts,
      limitRemaining: user.limitRemaining + 30,
      expDelta: expGain,
      lastWeeklyAt: new Date(now).toISOString(),
    });
    const msg = spyCard({
      title: 'KLAIM MINGGUAN',
      badge: `${user.vipTier} ${multiplier}x`,
      sections: [
        {
          lines: [
            `• Points: *+${formatNumber(pts)}* (Dompet: *${formatNumber(updated?.points ?? user.points + pts)}*)`,
            `• Bonus Limit: *+30 Limit*`,
            `• Bonus EXP: *+${formatNumber(expGain)} EXP*`,
          ],
        },
      ],
      footer: `Ketik ${prefix}deposit all untuk mengamankan Points ke Bank ATM.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'vipdaily') {
    if (!isOwner && !user.premium) {
      const msg = spyPaywall({
        command: 'vipdaily',
        prefix,
        requiredTier: 'PRO',
        creditCost: 5000,
        currentCredits: user.points,
        perkHighlight: 'Klaim harian eksklusif +1.000 Points (hingga +2.000 ULTIMATE), +120 EXP & isi ulang Energy penuh.',
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const pts = Math.round(1000 * multiplier);
    const expGain = Math.round(120 * multiplier);
    await store.atomicSpendAndReward({
      phone: user.phone,
      cost: 0,
      rewardPoints: pts,
      expDelta: expGain,
    });
    await store.updateUser(user.phone, {
      energy: user.maxEnergy,
      lastEnergyAt: new Date().toISOString(),
    });
    const msg = spyCard({
      title: 'KLAIM VIP HARIAN',
      badge: `${user.vipTier} ${multiplier}x`,
      sections: [
        {
          lines: [
            `• Hadiah Points: *+${formatNumber(pts)} Points*`,
            `• Hadiah EXP: *+${formatNumber(expGain)} EXP*`,
            `• Energy RPG: \`${progressBar(user.maxEnergy, user.maxEnergy, 10)}\` (Penuh)`,
          ],
        },
      ],
      footer: `Belanjakan hasilmu di ${prefix}vipshop untuk perlengkapan tier EPIC/LEGENDARY.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'limit') {
    const msg = spyCard({
      title: 'KUOTA LIMIT HARIAN',
      badge: user.vipTier,
      sections: [
        {
          lines: [
            `• Sisa Limit: ${user.premium ? '*Unlimited*' : `*${formatNumber(user.limitRemaining)} Limit*`}`,
            `• Paket Akun: *${user.vipTier}*`,
            `• Saldo Dompet: *${formatNumber(user.points)} Points*`,
          ],
        },
      ],
      footer: user.premium
        ? `Nikmati akses bebas limit bersama status ${user.vipTier}.`
        : `Tambah kuota lewat ${prefix}daily atau ${prefix}buy limit 5.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'cekpremium') {
    const expStr = user.premiumExpiredAt
      ? formatWibTime(user.premiumExpiredAt, 'datetime')
      : 'Tidak Terbatas';
    const msg = spyCard({
      title: 'STATUS KEANGGOTAAN',
      badge: user.vipTier,
      sections: [
        {
          lines: [
            `• Akun: *${user.pushName}* (\`${maskPhone(user.phone)}\`)`,
            `• Paket Aktif: *${user.vipTier}* (Multiplier *${multiplier}x*)`,
            `• Kuota Studio: *${user.premium ? `Hingga ${ctx.env.PREMIUM_MAX_BOTS_PER_USER} bot` : `Maks ${ctx.env.FREE_MAX_BOTS_PER_USER} bot`}*`,
            user.premium ? `• Berlaku Hingga: *${expStr}*` : `• Upgrade: Ketik \`${prefix}upgrade\``,
          ],
        },
      ],
      footer: user.premium
        ? `Akses toko eksklusif melalui ${prefix}vipshop.`
        : `Ketik ${prefix}upgrade untuk melihat rincian paket PRO & ULTIMATE.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'shop') {
    const lines = spyCard({
      title: 'SPY SHOP & KUOTA',
      badge: `${formatNumber(user.points)} PTS`,
      sections: [
        {
          heading: 'Kuota & Paket VIP',
          lines: [
            '• `limit` — 50 Points / 1 Limit',
            '• `pro` — 5.000 Points (PRO 30 hari)',
            '• `ultimate` — 10.000 Points (ULTIMATE 30 hari)',
          ],
        },
        {
          heading: 'Perlengkapan RPG',
          lines: SHOP_ITEMS.map(
            (i) =>
              `• \`${i.id}\` — ${formatNumber(i.buyPrice)} Pts (${renderShopDesc(i.description, prefix)})`,
          ),
        },
      ],
      footer: `Beli dengan ${prefix}buy <item> [jumlah] (contoh: ${prefix}buy limit 5).`,
    });
    await adapter.sendText(senderPhone, lines);
    return 'Katalog shop dikirim';
  }

  if (name === 'vipshop') {
    if (!isOwner && !user.premium) {
      const msg = spyPaywall({
        command: 'vipshop',
        prefix,
        requiredTier: 'PRO',
        creditCost: 5000,
        currentCredits: user.points,
        perkHighlight: 'Akses item langka EPIC & LEGENDARY (Dragon Pickaxe, Golden Rod, Mythic Crate).',
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const itemReq = (args[0] || '').toLowerCase();
    if (!itemReq) {
      const lines = spyCard({
        title: 'VIP SHOP EKSKLUSIF',
        badge: user.vipTier,
        sections: [
          {
            lines: VIP_SHOP_ITEMS.map(
              (i) =>
                `• \`${i.id}\` [${i.minTier}] — ${formatNumber(i.price)} Pts (${i.rarity})`,
            ),
          },
        ],
        footer: `Beli langsung lewat ${prefix}vipshop <item_id>.`,
      });
      await adapter.sendText(senderPhone, lines);
      return 'Katalog VIP Shop dikirim';
    }
    const vipItem = VIP_SHOP_ITEMS.find((i) => i.id === itemReq);
    if (!vipItem) {
      const msg = spyUsageError({
        command: 'vipshop',
        prefix,
        reason: `Item VIP "${itemReq}" tidak ditemukan di katalog.`,
        usage: `${prefix}vipshop <item_id>`,
        examples: [`${prefix}vipshop dragon_pickaxe`, `${prefix}vipshop golden_rod`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (!isOwner && !isTierAtLeast(user.vipTier, vipItem.minTier)) {
      const msg = spyPaywall({
        command: `vipshop ${vipItem.id}`,
        prefix,
        requiredTier: vipItem.minTier,
        creditCost: 10000,
        currentCredits: user.points,
        perkHighlight: `Item ${vipItem.name} [${vipItem.rarity}] hanya tersedia untuk anggota paket ${vipItem.minTier}.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const res = await store.atomicPurchase({
      phone: user.phone,
      cost: vipItem.price,
      item: { itemCode: vipItem.id, quantity: 1, rarity: vipItem.rarity },
    });
    const msg = res.ok
      ? spyCard({
          title: 'PEMBELIAN VIP SELESAI',
          badge: vipItem.rarity,
          sections: [
            {
              lines: [
                `• Item: *${vipItem.name}*`,
                `• Total Bayar: *${formatNumber(vipItem.price)} Points*`,
                `• Sisa Dompet: *${formatNumber(res.user?.points ?? user.points - vipItem.price)} Points*`,
              ],
            },
          ],
          footer: `Cek tas perlengkapanmu dengan ${prefix}inventory.`,
        })
      : spyCard({
          title: 'TRANSAKSI BELUM DIPROSES',
          badge: 'SALDO',
          sections: [
            {
              lines: [
                `• Kendala: ${res.reason ?? 'Saldo Points tidak mencukupi.'}`,
                `• Harga Item: *${formatNumber(vipItem.price)} Points*`,
                `• Dompet Saat Ini: *${formatNumber(user.points)} Points*`,
              ],
            },
          ],
          footer: `Tarik tabungan lewat ${prefix}withdraw atau klaim ${prefix}vipdaily.`,
        });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'buy') {
    const isUpgradeAlias = (ctx.invokedCommand ?? '').toLowerCase() === 'upgrade';
    const itemId = (args[0] || '').toLowerCase();
    const qty = Math.max(1, Number.parseInt(args[1] || '1', 10) || 1);

    if ((isUpgradeAlias && !itemId) || itemId === 'upgrade') {
      const upgradeCard = buildUpgradeCard(user, prefix);
      await adapter.sendText(senderPhone, upgradeCard);
      return upgradeCard;
    }

    if (!itemId) {
      const msg = spyUsageError({
        command: 'buy',
        prefix,
        reason: 'Nama item atau paket yang ingin dibeli belum ditentukan.',
        usage: `${prefix}buy <limit|pro|ultimate|item_id> [jumlah]`,
        examples: [`${prefix}buy limit 5`, `${prefix}buy pro`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (itemId === 'limit') {
      const cost = 50 * qty;
      const res = await store.atomicPurchase({
        phone: user.phone,
        cost,
        limitDelta: qty,
      });
      const msg = res.ok
        ? spyCard({
            title: 'PEMBELIAN LIMIT',
            badge: `+${formatNumber(qty)} LIMIT`,
            sections: [
              {
                lines: [
                  `• Biaya: *${formatNumber(cost)} Points*`,
                  `• Sisa Limit: *${formatNumber(res.user?.limitRemaining ?? user.limitRemaining + qty)}*`,
                  `• Sisa Dompet: *${formatNumber(res.user?.points ?? user.points - cost)} Points*`,
                ],
              },
            ],
            footer: `Ketik ${prefix}limit untuk memantau kuota kapan saja.`,
          })
        : spyCard({
            title: 'SALDO TIDAK MENCUKUPI',
            badge: `${prefix}buy limit`,
            sections: [
              {
                lines: [
                  `• Kendala: ${res.reason ?? 'Saldo Points tidak cukup.'}`,
                  `• Dibutuhkan: *${formatNumber(cost)} Points*`,
                  `• Dompetmu: *${formatNumber(user.points)} Points*`,
                ],
              },
            ],
            footer: `Kumpulkan Points melalui ${prefix}daily atau ${prefix}mine.`,
          });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (itemId === 'premium' || itemId === 'pro' || itemId === 'ultimate' || itemId === 'max') {
      const tier: VipTier =
        itemId === 'ultimate' || itemId === 'max' || (itemId === 'premium' && qty >= 2)
          ? 'ULTIMATE'
          : 'PRO';
      const months = itemId === 'ultimate' || itemId === 'max' || itemId === 'pro' ? qty : itemId === 'premium' && qty >= 2 ? 1 : qty;
      const unitCost = tier === 'ULTIMATE' ? 10000 : 5000;
      const cost = unitCost * months;
      const days = 30 * months;
      const expires = new Date(Date.now() + days * 86_400_000).toISOString();
      const res = await store.atomicPurchase({
        phone: user.phone,
        cost,
        premiumPatch: { premium: true, vipTier: tier, premiumExpiredAt: expires },
      });
      const msg = res.ok
        ? spyCard({
            title: `UPGRADE PAKET ${tier}`,
            badge: `${days} HARI`,
            sections: [
              {
                lines: [
                  `• Paket Aktif: *${tier}* (Multiplier *${getVipMultiplier(tier)}x*)`,
                  `• Masa Aktif: *${days} hari* s.d. ${formatWibTime(expires, 'datetime')}`,
                  `• Kuota Studio: Hingga *${ctx.env.PREMIUM_MAX_BOTS_PER_USER} bot*`,
                ],
              },
            ],
            footer: `Coba fitur eksklusif lewat ${prefix}vipdaily atau ${prefix}vipshop.`,
          })
        : spyCard({
            title: 'UPGRADE MEMBUTUHKAN POINTS',
            badge: tier,
            sections: [
              {
                lines: [
                  `• Kendala: ${res.reason ?? 'Saldo Points belum mencukupi.'}`,
                  `• Biaya ${tier}: *${formatNumber(cost)} Points*`,
                  `• Saldo Kamu: *${formatNumber(user.points)} Points*`,
                ],
              },
            ],
            footer: `Kumpulkan Points lewat ${prefix}daily, ${prefix}mine, atau tarik ATM (${prefix}withdraw all).`,
          });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    if (!item) {
      const msg = spyUsageError({
        command: 'buy',
        prefix,
        reason: `Item "${itemId}" tidak tersedia di katalog toko.`,
        usage: `${prefix}buy <item_id> [jumlah]`,
        examples: [`${prefix}buy pickaxe 1`, `${prefix}shop`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const cost = item.buyPrice * qty;
    const res = await store.atomicPurchase({
      phone: user.phone,
      cost,
      item: { itemCode: item.id, quantity: qty },
    });
    const msg = res.ok
      ? spyCard({
          title: 'PEMBELIAN TOKO SELESAI',
          badge: `${qty}x ${item.name}`,
          sections: [
            {
              lines: [
                `• Item: *${qty}x ${item.name}*`,
                `• Total Bayar: *${formatNumber(cost)} Points*`,
                `• Sisa Dompet: *${formatNumber(res.user?.points ?? user.points - cost)} Points*`,
              ],
            },
          ],
          footer: `Cek inventaris kamu dengan ${prefix}inventory.`,
        })
      : spyCard({
          title: 'TRANSAKSI TOKO TERTAHAN',
          badge: item.id,
          sections: [
            {
              lines: [
                `• Kendala: ${res.reason ?? 'Saldo Points tidak mencukupi.'}`,
                `• Harga Total: *${formatNumber(cost)} Points*`,
              ],
            },
          ],
          footer: `Periksa saldo dengan ${prefix}balance atau lihat opsi lain di ${prefix}shop.`,
        });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'sell') {
    const itemId = (args[0] || '').toLowerCase();
    const qty = Math.max(1, Number.parseInt(args[1] || '1', 10) || 1);
    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    if (!item) {
      const msg = spyUsageError({
        command: 'sell',
        prefix,
        reason: itemId
          ? `Item "${itemId}" tidak terdaftar untuk dijual di ${prefix}shop.`
          : 'Nama item yang ingin dijual belum dimasukkan.',
        usage: `${prefix}sell <item_id> [jumlah]`,
        examples: [`${prefix}sell iron_ore 2`, `${prefix}sell diamond 1`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const earn = item.sellPrice * qty;
    const res = await store.atomicSellItem(user.phone, itemId, qty, earn);
    const msg = res.ok
      ? spyCard({
          title: 'PENJUALAN ITEM',
          badge: `+${formatNumber(earn)} PTS`,
          sections: [
            {
              lines: [
                `• Item Dijual: *${qty}x ${item.name}*`,
                `• Hasil Penjualan: *+${formatNumber(earn)} Points*`,
                `• Dompet Baru: *${formatNumber(res.user?.points ?? user.points + earn)} Points*`,
              ],
            },
          ],
          footer: `Ketik ${prefix}inventory untuk mengecek sisa barang di tas.`,
        })
      : spyCard({
          title: 'PENJUALAN TIDAK DIPROSES',
          badge: item.id,
          sections: [
            {
              lines: [
                `• Kendala: ${res.reason ?? 'Jumlah item di inventaris tidak mencukupi.'}`,
              ],
            },
          ],
          footer: `Pastikan stok tersedia melalui ${prefix}inventory.`,
        });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'redeem') {
    const code = args[0]?.trim();
    if (!code) {
      const msg = spyUsageError({
        command: 'redeem',
        prefix,
        reason: 'Kode voucher promo yang ingin ditukar belum dimasukkan.',
        usage: `${prefix}redeem <kode_promo>`,
        examples: [`${prefix}redeem SPYLAUNCH2026`, `${prefix}shop`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const res = await store.redeemCode(user.phone, code);
    if (!res.ok) {
      const msg = spyCard({
        title: 'KLAIM VOUCHER DITOLAK',
        badge: code.toUpperCase(),
        sections: [
          {
            lines: [
              `• Kode: \`${code.toUpperCase()}\``,
              `• Alasan: ${res.reason ?? 'Kode tidak valid atau kuota klaim habis.'}`,
            ],
          },
        ],
        footer: `Ketik ${prefix}daily untuk mengklaim bonus harian alternatif.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'KODE REDEEM DIKLAIM',
      badge: code.toUpperCase(),
      sections: [
        {
          lines: [
            `• Kode Voucher: \`${code.toUpperCase()}\``,
            `• Points: *+${formatNumber(res.rewardPoints ?? 0)} Points*`,
            `• Limit: *+${formatNumber(res.rewardLimit ?? 0)} Limit*`,
            res.rewardPremiumDays ? `• Bonus VIP: *+${res.rewardPremiumDays} Hari PRO*` : null,
          ],
        },
      ],
      footer: `Ketik ${prefix}profile untuk melihat pembaruan dompet & status akun.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'transfer') {
    const target = (args[0] || '').replace(/\D/g, '');
    const amount = Number.parseInt(args[1] || '0', 10);
    if (!target || !Number.isFinite(amount) || amount <= 0) {
      const msg = spyUsageError({
        command: 'transfer',
        prefix,
        reason: 'Nomor tujuan atau nominal Points positif belum lengkap.',
        usage: `${prefix}transfer <nomor_wa> <jumlah>`,
        examples: [
          `${prefix}transfer 6281234567890 250`,
          `${prefix}transfer 6285711223344 1000`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const res = await store.transferPoints(user.phone, target, amount);
    const msg = res.ok
      ? spyCard({
          title: 'TRANSFER POINTS SELESAI',
          badge: `${formatNumber(amount)} PTS`,
          sections: [
            {
              lines: [
                `• Penerima: \`${maskPhone(target)}\``,
                `• Nominal: *${formatNumber(amount)} Points*`,
                `• Sisa Dompet: *${formatNumber(res.from?.points ?? Math.max(0, user.points - amount))} Points*`,
                `• Waktu: ${formatWibTime()}`,
              ],
            },
          ],
          footer: `Transaksi dicatat secara atomik pada buku besar ekonomi.`,
        })
      : spyCard({
          title: 'TRANSFER TIDAK DIPROSES',
          badge: `${formatNumber(amount)} PTS`,
          sections: [
            {
              lines: [
                `• Alasan: ${res.reason ?? 'Saldo dompet tidak mencukupi.'}`,
                `• Dompet Kamu: *${formatNumber(user.points)} Points*`,
              ],
            },
          ],
          footer: `Tarik tabungan dengan ${prefix}withdraw jika Points berada di ATM.`,
        });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'leaderboard' || name === 'toplocal') {
    const all = (await store.listUsers()).filter((u) => !u.hideLeaderboard);
    const top = [...all]
      .sort((a, b) => b.points + b.bankBalance - (a.points + a.bankBalance))
      .slice(0, 10);
    const title = name === 'toplocal' ? 'TOP LOKAL AKTIF' : 'GLOBAL LEADERBOARD';
    if (top.length === 0) {
      const msg = spyEmptyList({
        title,
        description: 'Belum ada pemain yang tercatat pada papan peringkat publik saat ini.',
        nextCommand: `${prefix}daily`,
        footer: `Mulai kumpulkan Points dengan ${prefix}daily dan ${prefix}mine.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const lines = spyCard({
      title,
      badge: `TOP ${top.length}`,
      sections: [
        {
          lines: top.map(
            (u, idx) =>
              `${idx + 1}. *${u.pushName}* [${u.vipTier}] — *${formatNumber(u.points + u.bankBalance)} pts* (Lv.${u.level})`,
          ),
        },
      ],
      footer: `Ketik ${prefix}hidetop on jika ingin menyembunyikan namamu dari peringkat.`,
    });
    await adapter.sendText(senderPhone, lines);
    return `${title} dikirim`;
  }

  if (name === 'hidetop') {
    const flag = rawArgs.trim().toLowerCase();
    const next = flag === 'off' ? false : flag === 'on' ? true : !user.hideLeaderboard;
    await store.updateUser(user.phone, { hideLeaderboard: next });
    const msg = spyCard({
      title: 'PRIVASI LEADERBOARD',
      badge: next ? 'TERSEMBUNYI' : 'PUBLIK',
      sections: [
        {
          lines: [
            `• Visibilitas Akun: *${next ? 'Disembunyikan dari Peringkat' : 'Ditampilkan di Peringkat'}*`,
          ],
        },
      ],
      footer: `Ubah kembali dengan ${prefix}hidetop ${next ? 'off' : 'on'}.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'balance' || name === 'atm') {
    const { energy, maxEnergy } = computeRegeneratedEnergy(user);
    const msg = spyCard({
      title: 'DOMPET & BANK ATM',
      badge: user.vipTier,
      sections: [
        {
          lines: [
            `• Pemilik: *${user.pushName}*`,
            `• Wallet Tunai: Rp ${formatNumber(user.points)}`,
            `• Tabungan ATM: Rp ${formatNumber(user.bankBalance)}`,
            `• Total Aset: *Rp ${formatNumber(user.points + user.bankBalance)}*`,
            `• Energy: \`${progressBar(energy, maxEnergy, 10)}\` (${energy}/${maxEnergy})`,
          ],
        },
      ],
      footer: `Gunakan ${prefix}deposit all untuk menyimpan aman ke Bank ATM.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'deposit' || name === 'withdraw') {
    const isDep = name === 'deposit';
    const maxAmt = isDep ? user.points : user.bankBalance;
    const raw = (args[0] || '').toLowerCase();
    const amount = raw === 'all' ? maxAmt : Number.parseInt(raw, 10);
    if (!Number.isFinite(amount) || amount <= 0) {
      const msg = spyUsageError({
        command: name,
        prefix,
        reason: isDep
          ? 'Nominal setoran harus angka positif atau kata "all" (pastikan saldo dompet > 0).'
          : 'Nominal penarikan harus angka positif atau kata "all" (pastikan saldo ATM > 0).',
        usage: `${prefix}${name} <jumlah|all>`,
        examples: [`${prefix}${name} 500`, `${prefix}${name} all`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const res = isDep
      ? await store.depositPoints(user.phone, amount)
      : await store.withdrawPoints(user.phone, amount);
    const msg = res.ok
      ? spyCard({
          title: isDep ? 'SETORAN ATM' : 'PENARIKAN ATM',
          badge: `${formatNumber(amount)} PTS`,
          sections: [
            {
              lines: [
                `• Nominal: *${formatNumber(amount)} Points*`,
                `• Dompet Baru: *${formatNumber(res.user?.points ?? 0)} Points*`,
                `• Tabungan ATM: *${formatNumber(res.user?.bankBalance ?? 0)} Points*`,
              ],
            },
          ],
          footer: `Saldo ATM terlindungi dari taruhan atau duel mendadak.`,
        })
      : spyCard({
          title: isDep ? 'SETORAN TERTAHAN' : 'PENARIKAN TERTAHAN',
          badge: 'SALDO',
          sections: [{ lines: [`• Alasan: ${res.reason ?? 'Saldo tidak cukup untuk transaksi ini.'}`] }],
          footer: `Cek rincian asetmu lewat ${prefix}balance.`,
        });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'inventory') {
    const items = await store.getUserInventory(user.phone);
    const fallbackEntries =
      items.length > 0
        ? items.map((i) => `• \`${i.itemCode}\` [${i.rarity}]: *${formatNumber(i.quantity)}x*`)
        : Object.entries(user.inventory)
            .filter(([, q]) => q > 0)
            .map(([k, v]) => `• \`${k}\`: *${formatNumber(v)}x*`);
    if (fallbackEntries.length === 0) {
      const msg = spyEmptyList({
        title: `INVENTARIS ${user.pushName.toUpperCase()}`,
        description: 'Tas penyimpananmu saat ini masih belum memiliki item perlengkapan maupun hasil tambang.',
        nextCommand: `${prefix}shop`,
        footer: `Beli pickaxe di ${prefix}shop atau tambang item lewat ${prefix}mine.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'INVENTARIS PEMAIN',
      badge: `${formatNumber(fallbackEntries.length)} JENIS`,
      sections: [{ lines: fallbackEntries }],
      footer: `Jual hasil tambang kapan saja lewat ${prefix}sell <item_id> [jumlah].`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'crypto') {
    const action = (args[0] || '').toLowerCase();
    const live = await safeFetchJson<{
      bitcoin?: { usd: number; usd_24h_change?: number };
      ethereum?: { usd: number; usd_24h_change?: number };
      solana?: { usd: number; usd_24h_change?: number };
    }>(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=usd&include_24hr_change=true',
    );
    const market: Record<string, { name: string; price: number; change24h: string }> = {
      ...CRYPTO_PRICES,
    };
    if (live.ok) {
      if (live.data.bitcoin?.usd) {
        market.BTC = {
          name: 'Bitcoin',
          price: Math.round(live.data.bitcoin.usd),
          change24h: `${(live.data.bitcoin.usd_24h_change ?? 0).toFixed(2)}%`,
        };
      }
      if (live.data.ethereum?.usd) {
        market.ETH = {
          name: 'Ethereum',
          price: Math.round(live.data.ethereum.usd),
          change24h: `${(live.data.ethereum.usd_24h_change ?? 0).toFixed(2)}%`,
        };
      }
      if (live.data.solana?.usd) {
        market.SOL = {
          name: 'Solana',
          price: Math.round(live.data.solana.usd),
          change24h: `${(live.data.solana.usd_24h_change ?? 0).toFixed(2)}%`,
        };
      }
    }

    if (action === 'buy' || action === 'sell') {
      const ticker = (args[1] || 'SPY').toUpperCase();
      const qty = Math.max(1, Number.parseInt(args[2] || '1', 10) || 1);
      const tokenPrice = ticker === 'SPY' ? 100 : market[ticker] ? Math.max(100, Math.round(market[ticker]!.price / 100)) : 0;
      if (!tokenPrice) {
        const msg = spyUsageError({
          command: 'crypto',
          prefix,
          reason: `Ticker aset kripto "${ticker}" tidak didukung (${Object.keys(market).join(', ')}).`,
          usage: `${prefix}crypto <buy|sell> <TICKER> [jumlah]`,
          examples: [`${prefix}crypto buy BTC 1`, `${prefix}crypto sell SPY 2`],
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const itemCode = `crypto_${ticker.toLowerCase()}`;
      if (action === 'buy') {
        const res = await store.atomicPurchase({
          phone: user.phone,
          cost: tokenPrice * qty,
          item: { itemCode, quantity: qty, rarity: 'RARE' },
        });
        const msg = res.ok
          ? spyCard({
              title: 'SIMULASI BELI KRIPTO',
              badge: `${qty} ${ticker}`,
              sections: [
                {
                  lines: [
                    `• Aset Dibeli: *${qty} ${ticker}*`,
                    `• Nilai Beli: *${formatNumber(tokenPrice * qty)} Points*`,
                  ],
                },
              ],
              footer: `Pantau kepemilikan lewat ${prefix}inventory.`,
            })
          : spyCard({
              title: 'ORDER BELI DITOLAK',
              badge: ticker,
              sections: [{ lines: [`• Kendala: ${res.reason ?? 'Saldo Points tidak mencukupi.'}`] }],
              footer: `Periksa dompetmu lewat ${prefix}balance.`,
            });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const res = await store.atomicSellItem(user.phone, itemCode, qty, tokenPrice * qty);
      const msg = res.ok
        ? spyCard({
            title: 'SIMULASI JUAL KRIPTO',
            badge: `+${formatNumber(tokenPrice * qty)} PTS`,
            sections: [
              {
                lines: [
                  `• Aset Dijual: *${qty} ${ticker}*`,
                  `• Hasil Masuk: *+${formatNumber(tokenPrice * qty)} Points*`,
                ],
              },
            ],
            footer: `Ketik ${prefix}crypto untuk melihat harga pasar terkini.`,
          })
        : spyCard({
            title: 'ORDER JUAL DITOLAK',
            badge: ticker,
            sections: [{ lines: [`• Kendala: ${res.reason ?? 'Jumlah aset di tas tidak cukup.'}`] }],
            footer: `Cek portofolio kripto dengan ${prefix}inventory.`,
          });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const ticker = (args[0] || '').toUpperCase();
    if (ticker && market[ticker]) {
      const c = market[ticker]!;
      const msg = spyCard({
        title: `${c.name.toUpperCase()} (${ticker})`,
        badge: c.change24h,
        sections: [
          {
            lines: [
              `• Harga Pasar: *$${c.price.toLocaleString('en-US')} USD*`,
              `• Perubahan 24 Jam: *${c.change24h}*`,
            ],
          },
        ],
        footer: `Paper trade cepat: ${prefix}crypto buy ${ticker} 1`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'PANTAUAN PASAR KRIPTO',
      badge: live.ok ? 'COINGECKO LIVE' : 'SPY INDEX',
      sections: [
        {
          lines: Object.entries(market).map(
            ([k, v]) => `• *${k}*: $${v.price.toLocaleString('en-US')} (${v.change24h})`,
          ),
        },
      ],
      footer: `Beli aset kertas lewat ${prefix}crypto buy BTC 1.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'gacha') {
    const luckBonus = (user.inventory.lucky_charm ?? 0) > 0 ? 0.08 : 0;
    const outcome = rollWeightedGacha(luckBonus);
    const rewardPts = Math.round(outcome.rewardPoints * multiplier);
    const expGain = Math.round(30 * multiplier);
    const res = await store.atomicSpendAndReward({
      phone: user.phone,
      cost: 200,
      rewardPoints: rewardPts,
      expDelta: expGain,
      item: { itemCode: outcome.itemCode, quantity: 1, rarity: outcome.rarity },
    });
    if (!res.ok) {
      const msg = spyCard({
        title: 'SALDO GACHA TIDAK CUKUP',
        badge: '200 PTS',
        sections: [
          {
            lines: [
              '• Biaya Putar Gacha: *200 Points*',
              `• Saldo Dompetmu: *${formatNumber(user.points)} Points*`,
            ],
          },
        ],
        footer: `Klaim bonus lewat ${prefix}daily atau bekerja di ${prefix}work.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'UNDIAN GACHA',
      badge: outcome.rarity,
      sections: [
        {
          lines: [
            '• Taruhan: *200 Points*',
            `• Hadiah Points: *+${formatNumber(rewardPts)} Points*`,
            `• Hadiah EXP: *+${formatNumber(expGain)} EXP*`,
            `• Drop Item: \`${outcome.itemCode}\``,
          ],
        },
      ],
      footer: `Putar lagi dengan ${prefix}gacha atau jual item lewat ${prefix}sell.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'pet') {
    const sub = (args[0] || '').toLowerCase();
    const existingPet = await store.getUserPet(user.phone);
    if (sub === 'buy') {
      const pType = (args[1] || 'cat').toLowerCase();
      const spec = PET_CATALOG.find((p) => p.type === pType);
      if (!spec) {
        const msg = spyUsageError({
          command: 'pet',
          prefix,
          reason: `Jenis pet "${pType}" belum tersedia (${PET_CATALOG.map((p) => p.type).join(', ')}).`,
          usage: `${prefix}pet buy <cat|fox|phoenix|dragon> [nama]`,
          examples: [`${prefix}pet buy cat Momo`, `${prefix}pet buy fox Rubahku`],
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const purchase = await store.atomicPurchase({ phone: user.phone, cost: spec.cost });
      if (!purchase.ok) {
        const errCard = spyCard({
          title: 'ADOPSI PET TERTAHAN',
          badge: spec.type.toUpperCase(),
          sections: [
            {
              lines: [
                `• Kendala: ${purchase.reason ?? 'Saldo Points tidak mencukupi.'}`,
                `• Biaya Adopsi: *${formatNumber(spec.cost)} Points*`,
                `• Dompetmu: *${formatNumber(user.points)} Points*`,
              ],
            },
          ],
          footer: `Kumpulkan Points lewat ${prefix}mine atau ${prefix}daily.`,
        });
        await adapter.sendText(senderPhone, errCard);
        return errCard;
      }
      const petName = args.slice(2).join(' ') || spec.label;
      const saved = await store.upsertUserPet({
        userPhone: user.phone,
        petType: spec.type,
        name: petName,
        bonusType: spec.bonusType,
        expDelta: 0,
      });
      const msg = spyCard({
        title: 'ADOPSI PET SELESAI',
        badge: spec.label,
        sections: [
          {
            lines: [
              `• Nama Peliharaan: *${saved.name}*`,
              `• Efek Pasif: *${saved.bonusType}*`,
              `• Biaya: *${formatNumber(spec.cost)} Points*`,
            ],
          },
        ],
        footer: `Beri makan peliharaanmu dengan ${prefix}pet feed.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (sub === 'feed' || sub === 'train') {
      if (!existingPet) {
        const msg = spyEmptyList({
          title: 'PELIHARAAN RPG',
          description: 'Kamu belum memiliki pet aktif untuk dirawat atau dilatih.',
          nextCommand: `${prefix}pet buy cat Neko`,
          footer: `Lihat katalog pet terlebih dahulu lewat ${prefix}pet.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const updated = await store.upsertUserPet({
        userPhone: user.phone,
        petType: existingPet.petType,
        name: existingPet.name,
        bonusType: existingPet.bonusType,
        expDelta: sub === 'train' ? 35 : 20,
      });
      const msg = spyCard({
        title: sub === 'train' ? 'PET SELESAI BERLATIH' : 'PET DIBERI MAKAN',
        badge: `LV ${updated.level}`,
        sections: [
          {
            lines: [
              `• Pet: *${updated.name}* (${updated.petType})`,
              `• Level: *Lv.${updated.level}* (EXP: *${formatNumber(updated.exp)}*)`,
              `• Bonus Aktif: *${updated.bonusType}*`,
            ],
          },
        ],
        footer: `Pet otomatis menambah +15% perolehan aksi ${prefix}mine & ${prefix}work.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const msg = existingPet
      ? spyCard({
          title: `PET AKTIF • ${existingPet.name.toUpperCase()}`,
          badge: `LV ${existingPet.level}`,
          sections: [
            {
              lines: [
                `• Spesies: *${existingPet.petType}*`,
                `• EXP: *${formatNumber(existingPet.exp)}*`,
                `• Efek Pasif: *${existingPet.bonusType}*`,
              ],
            },
          ],
          footer: `Ketik ${prefix}pet feed atau ${prefix}pet train untuk menaikkan level.`,
        })
      : spyCard({
          title: 'KATALOG PET SPY',
          badge: '4 SPESIES',
          sections: [
            {
              lines: PET_CATALOG.map(
                (p) => `• \`${p.type}\` — *${formatNumber(p.cost)} Pts* (${p.bonusType})`,
              ),
            },
          ],
          footer: `Adopsi sekarang dengan ${prefix}pet buy <jenis> <nama>.`,
        });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'guild') {
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'create') {
      const [rawTag = '', rawName = ''] = rawArgs.replace(/^create\s*/i, '').split('|', 2);
      if (!rawTag.trim() || !rawName.trim()) {
        const msg = spyUsageError({
          command: 'guild',
          prefix,
          reason: 'Tag singkat atau nama Guild baru belum lengkap dengan pemisah "|".',
          usage: `${prefix}guild create <TAG>|<Nama Guild>`,
          examples: [
            `${prefix}guild create SPY|Shadow Alliance`,
            `${prefix}guild create DEV|TypeScript Knights`,
          ],
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const res = await store.createGuild(user.phone, rawName, rawTag);
      const msg = res.ok
        ? spyCard({
            title: 'GUILD DIDIRIKAN',
            badge: res.guild?.tag ?? rawTag.toUpperCase(),
            sections: [
              {
                lines: [
                  `• Nama Guild: *${res.guild?.name ?? rawName.trim()}*`,
                  `• Tag: *[${res.guild?.tag ?? rawTag.trim().toUpperCase()}]*`,
                  `• Ketua: *${user.pushName}*`,
                ],
              },
            ],
            footer: `Ajak pemain lain bergabung dengan ${prefix}guild join ${res.guild?.tag ?? rawTag.trim().toUpperCase()}.`,
          })
        : spyCard({
            title: 'PENDIRIAN GUILD DITOLAK',
            badge: 'GUILD',
            sections: [{ lines: [`• Kendala: ${res.reason ?? 'Tag atau kuota tidak memenuhi syarat.'}`] }],
            footer: `Ketik ${prefix}guild untuk melihat daftar guild aktif.`,
          });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'join') {
      const res = await store.joinGuild(user.phone, args.slice(1).join(' '));
      const msg = res.ok
        ? spyCard({
            title: 'BERGABUNG KE GUILD',
            badge: res.guild?.tag ?? 'GUILD',
            sections: [
              {
                lines: [
                  `• Nama Guild: *[${res.guild?.tag}] ${res.guild?.name}*`,
                  `• Anggota Baru: *${user.pushName}*`,
                ],
              },
            ],
            footer: `Sumbang kas guild lewat ${prefix}guild deposit 500.`,
          })
        : spyCard({
            title: 'TIDAK DAPAT BERGABUNG',
            badge: 'GUILD',
            sections: [{ lines: [`• Kendala: ${res.reason ?? 'Guild tidak ditemukan.'}`] }],
            footer: `Lihat daftar guild tersedia melalui ${prefix}guild.`,
          });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'leave') {
      const res = await store.leaveGuild(user.phone);
      const msg = res.ok
        ? spyCard({
            title: 'KELUAR DARI GUILD',
            badge: 'SOLO',
            sections: [{ lines: ['Kamu resmi keluar dari keanggotaan Guild sebelumnya.'] }],
            footer: `Cari guild baru atau bangun sendiri via ${prefix}guild create.`,
          })
        : spyCard({
            title: 'AKSI GUILD DITOLAK',
            badge: 'GUILD',
            sections: [{ lines: [`• Kendala: ${res.reason ?? 'Kamu belum bergabung ke guild mana pun.'}`] }],
            footer: `Ketik ${prefix}guild untuk melihat status guild.`,
          });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'deposit') {
      const amt = Number.parseInt(args[1] || '0', 10);
      const res = await store.depositGuildTreasury(user.phone, amt);
      const msg = res.ok
        ? spyCard({
            title: 'DONASI KAS GUILD',
            badge: res.guildTag ?? 'TREASURY',
            sections: [
              {
                lines: [
                  `• Nominal: *+${formatNumber(amt)} Points*`,
                  `• Total Kas *[${res.guildTag}]*: *${formatNumber(res.treasury ?? 0)} Points*`,
                ],
              },
            ],
            footer: `Cek peringkat & info guild melalui ${prefix}guild.`,
          })
        : spyCard({
            title: 'DONASI GUILD TERTAHAN',
            badge: 'TREASURY',
            sections: [{ lines: [`• Kendala: ${res.reason ?? 'Pastikan nominal positif & kamu bergabung dalam guild.'}`] }],
            footer: `Contoh valid: ${prefix}guild deposit 500`,
          });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const guilds = await store.listGuilds();
    const myGuild = user.guildId ? await store.getGuildById(user.guildId) : null;
    if (myGuild) {
      const msg = spyCard({
        title: `GUILD • ${myGuild.name.toUpperCase()}`,
        badge: `[${myGuild.tag}]`,
        sections: [
          {
            lines: [
              `• Level Guild: *Lv.${myGuild.level}*`,
              `• Kas Treasury: *${formatNumber(myGuild.treasury)} Points*`,
              `• Jumlah Anggota: *${formatNumber(myGuild.memberCount)} pemain*`,
            ],
          },
        ],
        footer: `Ketik ${prefix}guild deposit 500 untuk memperkuat kas guild.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (guilds.length === 0) {
      const msg = spyEmptyList({
        title: 'DAFTAR GUILD',
        description: 'Belum ada Guild aktif yang didirikan oleh pemain.',
        nextCommand: `${prefix}guild create SPY|Shadow Alliance`,
        footer: `Jadilah pendiri Guild pertama di server ini.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'DAFTAR GUILD AKTIF',
      badge: `${formatNumber(guilds.length)} GUILD`,
      sections: [
        {
          lines: guilds
            .slice(0, 8)
            .map(
              (g) =>
                `• *[${g.tag}] ${g.name}* — Lv.${g.level} (${formatNumber(g.memberCount)} anggota)`,
            ),
        },
      ],
      footer: `Gabung lewat ${prefix}guild join <TAG> atau buat baru lewat ${prefix}guild create.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'duel') {
    if (!ctx.duelService) {
      const msg = spyCard({
        title: 'ARENA DUEL TIDAK AKTIF',
        badge: 'OFFLINE',
        sections: [{ lines: ['Layanan Duel PvP sedang tidak dimuat pada worker ini.'] }],
        footer: `Coba aktivitas RPG lain seperti ${prefix}mine atau ${prefix}hunt.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'accept') {
      const challenge = await ctx.duelService.consumeChallengeForTarget(senderPhone);
      if (!challenge) {
        const msg = spyEmptyList({
          title: 'TANTANGAN DUEL',
          description: 'Tidak ada tantangan duel masuk atau batas waktu 60 detik sudah habis.',
          nextCommand: `${prefix}duel 62812xxxx901 100`,
          footer: `Tantang pemain lain kapan saja dengan ${prefix}duel <nomor> <taruhan>.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const challenger = await store.getOrCreateUser(challenge.challengerPhone);
      if (challenger.points < challenge.wager || user.points < challenge.wager) {
        const msg = spyCard({
          title: 'DUEL DIBATALKAN',
          badge: `${formatNumber(challenge.wager)} PTS`,
          sections: [
            {
              lines: [
                'Saldo salah satu petarung tidak lagi mencukupi taruhan.',
                `• Taruhan: *${formatNumber(challenge.wager)} Points*`,
              ],
            },
          ],
          footer: `Pastikan saldo cukup di Dompet (bukan ATM) sebelum menerima duel.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const challengerScore = challenger.level * 10 + Math.floor(Math.random() * 60);
      const targetScore = user.level * 10 + Math.floor(Math.random() * 60);
      const winnerPhone = challengerScore >= targetScore ? challenger.phone : user.phone;
      const loserPhone = winnerPhone === challenger.phone ? user.phone : challenger.phone;
      const xfer = await store.transferPoints(loserPhone, winnerPhone, challenge.wager);
      if (!xfer.ok) {
        const errCard = spyCard({
          title: 'PENYELESAIAN DUEL TERTAHAN',
          sections: [{ lines: [`• Alasan: ${xfer.reason ?? 'Mutasi hadiah tidak dapat diselesaikan.'}`] }],
          footer: `Periksa saldo dengan ${prefix}balance.`,
        });
        await adapter.sendText(senderPhone, errCard);
        return errCard;
      }
      const resultMsg = spyCard({
        title: 'HASIL DUEL PVP',
        badge: `+${formatNumber(challenge.wager)} PTS`,
        sections: [
          {
            lines: [
              `• ${maskPhone(challenger.phone)}: *${challengerScore} pts*`,
              `• ${maskPhone(user.phone)}: *${targetScore} pts*`,
              `• Pemenang: *${maskPhone(winnerPhone)}* (+${formatNumber(challenge.wager)} Points)`,
            ],
          },
        ],
        footer: `Tantang ulang melalui ${prefix}duel <nomor> <taruhan>.`,
      });
      await adapter.sendText(senderPhone, resultMsg);
      await adapter.sendText(challenger.phone, resultMsg);
      return resultMsg;
    }

    if (sub === 'decline') {
      const challenge = await ctx.duelService.consumeChallengeForTarget(senderPhone);
      const msg = challenge
        ? spyCard({
            title: 'DUEL DITOLAK',
            sections: [
              {
                lines: [
                  `Tantangan taruhan *${formatNumber(challenge.wager)} Points* dari \`${maskPhone(challenge.challengerPhone)}\` telah ditolak.`,
                ],
              },
            ],
            footer: `Ketik ${prefix}duel <nomor> <taruhan> jika ingin membalas tantangan.`,
          })
        : spyEmptyList({
            title: 'TANTANGAN DUEL',
            description: 'Tidak ada tantangan duel aktif untuk ditolak.',
            nextCommand: `${prefix}duel 62812xxxx901 100`,
          });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const target = (args[0] || '').replace(/\D/g, '');
    const wager = Math.max(50, Number.parseInt(args[1] || '100', 10) || 100);
    if (!target || target === senderPhone || user.points < wager) {
      const msg = spyUsageError({
        command: 'duel',
        prefix,
        reason:
          user.points < wager
            ? `Saldo dompet kamu (${formatNumber(user.points)} Points) kurang dari taruhan (${formatNumber(wager)} Points).`
            : 'Nomor lawan belum valid atau menantang nomor sendiri.',
        usage: `${prefix}duel <nomor_lawan> <taruhan_min_50>`,
        examples: [
          `${prefix}duel 6285711223344 100`,
          `${prefix}duel accept`,
        ],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await ctx.duelService.createChallenge(senderPhone, target, wager);
    await adapter.sendText(
      target,
      spyCard({
        title: 'TANTANGAN DUEL PVP',
        badge: `${formatNumber(wager)} PTS`,
        sections: [
          {
            lines: [
              `• Penantang: *${user.pushName}* (\`${maskPhone(senderPhone)}\`)`,
              `• Nilai Taruhan: *${formatNumber(wager)} Points*`,
              '• Berlaku Selama: *60 detik*',
            ],
          },
        ],
        footer: `Balas ${prefix}duel accept untuk bertarung atau ${prefix}duel decline.`,
      }),
    );
    const msg = spyCard({
      title: 'TANTANGAN DUEL DIKIRIM',
      badge: `${formatNumber(wager)} PTS`,
      sections: [
        {
          lines: [
            `• Target Lawan: \`${maskPhone(target)}\``,
            `• Taruhan: *${formatNumber(wager)} Points*`,
            '• Status: Menunggu respon selama *60 detik*.',
          ],
        },
      ],
      footer: `Pemenang ditentukan otomatis berdasarkan skor level & keberuntungan.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'autofarm') {
    if (!isOwner && user.vipTier !== 'ULTIMATE') {
      const msg = spyPaywall({
        command: 'autofarm',
        prefix,
        requiredTier: 'ULTIMATE',
        creditCost: 10000,
        currentCredits: user.points,
        perkHighlight: 'Penambangan pasif otomatis setiap 2 jam via BullMQ scheduler (+Points, +EXP, +Iron Ore).',
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (!ctx.setAutoFarm) {
      const msg = spyCard({
        title: 'AUTOFARM TIDAK TERSEDIA',
        badge: 'SCHEDULER',
        sections: [{ lines: ['Layanan scheduler AutoFarm tidak terpasang pada runner ini.'] }],
        footer: `Jalankan aktivitas manual lewat ${prefix}mine atau ${prefix}adventure.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const toggle = (args[0] || 'on').toLowerCase();
    const enabled = toggle !== 'off' && toggle !== 'stop';
    const msg = await ctx.setAutoFarm(senderPhone, enabled);
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // RPG actions: work, mine, fish, hunt, adventure
  const regen = computeRegeneratedEnergy(user);
  const energyCost = 10;
  if (regen.energy < energyCost) {
    const msg = spyCard({
      title: 'ENERGY RPG HABIS',
      badge: `${regen.energy}/${regen.maxEnergy}`,
      sections: [
        {
          lines: [
            `• Energy: \`${progressBar(regen.energy, regen.maxEnergy, 10)}\``,
            `• Dibutuhkan: *${energyCost} Energy* per aksi`,
          ],
        },
      ],
      footer: `Pulihkan penuh seketika dengan ${prefix}daily atau tunggu regenerasi alami (+1 / 2 menit).`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const baseReward =
    name === 'adventure' ? 280 : name === 'hunt' ? 220 : name === 'mine' ? 210 : 170;
  const pickBonus =
    name === 'mine'
      ? (user.inventory.dragon_pickaxe ?? 0) > 0
        ? 160
        : (user.inventory.pickaxe ?? 0) > 0
          ? 75
          : 0
      : 0;
  const rodBonus =
    name === 'fish'
      ? (user.inventory.golden_rod ?? 0) > 0
        ? 160
        : (user.inventory.fishing_rod ?? 0) > 0
          ? 75
          : 0
      : 0;
  const pet = await store.getUserPet(user.phone);
  const petFactor = pet ? 1.15 : 1.0;

  const rawPoints = baseReward + pickBonus + rodBonus + Math.floor(Math.random() * 90);
  const totalEarned = Math.round(rawPoints * multiplier * petFactor);
  const expGain = Math.round(40 * multiplier);

  const dropItem =
    name === 'mine'
      ? { itemCode: 'iron_ore', quantity: 1, rarity: 'COMMON' }
      : name === 'fish'
        ? { itemCode: 'fresh_fish', quantity: 1, rarity: 'COMMON' }
        : name === 'hunt'
          ? { itemCode: 'beast_fang', quantity: 1, rarity: 'UNCOMMON' }
          : undefined;

  await store.atomicSpendAndReward({
    phone: user.phone,
    cost: 0,
    rewardPoints: totalEarned,
    expDelta: expGain,
    item: dropItem,
  });
  const remainingEnergy = Math.max(0, regen.energy - energyCost);
  await store.updateUser(user.phone, {
    energy: remainingEnergy,
    lastEnergyAt: regen.nowIso,
    ...(name === 'work' ? { lastWorkAt: regen.nowIso } : {}),
  });

  const actionTitleMap: Record<string, string> = {
    work: 'BEKERJA',
    mine: 'MENAMBANG',
    fish: 'MEMANCING',
    hunt: 'BERBURU',
    adventure: 'PETUALANGAN',
    dungeon: 'DUNGEON RAID',
  };
  const badge = multiplier > 1 ? `${user.vipTier} ${multiplier}x` : `${prefix}${name}`;
  const msg = spyCard({
    title: `RPG • ${actionTitleMap[name] ?? name.toUpperCase()}`,
    badge,
    sections: [
      {
        lines: [
          `• Perolehan: *+${formatNumber(totalEarned)} Points* & *+${formatNumber(expGain)} EXP*`,
          dropItem ? `• Item Didapat: *+1* \`${dropItem.itemCode}\` [${dropItem.rarity}]` : null,
          pet ? `• Bonus Pet (${pet.name}): *+15% Points*` : null,
          `• Energy: \`${progressBar(remainingEnergy, regen.maxEnergy, 10)}\` (${remainingEnergy}/${regen.maxEnergy})`,
        ],
      },
    ],
    footer: `Jual hasil di ${prefix}sell atau cek tas lewat ${prefix}inventory.`,
  });
  await adapter.sendText(senderPhone, msg);
  return msg;
}
