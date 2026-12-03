import type { VipTier } from '@spy/shared';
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

export async function handleRpgAndEconomyCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, config, store, user, args, rawArgs, adapter, senderPhone, isOwner } = ctx;
  const prefix = config.prefix;
  const name = command.name;
  const multiplier = getVipMultiplier(user.vipTier);

  if (name === 'daily') {
    const now = Date.now();
    if (user.lastDailyAt) {
      const elapsed = now - new Date(user.lastDailyAt).getTime();
      const cooldownMs = 86_400_000;
      if (elapsed < cooldownMs) {
        const remHours = Math.ceil((cooldownMs - elapsed) / 3_600_000);
        const msg = `⏳ Kamu sudah klaim *${prefix}daily* hari ini. Tunggu *${remHours} jam* lagi.`;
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
    const msg = `🎁 *Daily Claim (${user.vipTier} ${multiplier}x)!*\n• +${rewardPts} Points (Dompet: ${updated?.points})\n• +${rewardLim} Limit (Total: ${updated?.limitRemaining})\n• +${rewardExp} EXP & Full Energy ⚡`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'weekly') {
    const now = Date.now();
    if (user.lastWeeklyAt && now - new Date(user.lastWeeklyAt).getTime() < 7 * 86_400_000) {
      const msg = `⏳ Bonus mingguan *${prefix}weekly* sudah diklaim minggu ini.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const pts = Math.round(2500 * multiplier);
    const expGain = Math.round(200 * multiplier);
    await store.updateUser(user.phone, {
      pointsDelta: pts,
      limitRemaining: user.limitRemaining + 30,
      expDelta: expGain,
      lastWeeklyAt: new Date(now).toISOString(),
    });
    const msg = `🎉 *Weekly Claim (${user.vipTier})!* +${pts.toLocaleString('id-ID')} Points, +30 Limit, +${expGain} EXP.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'vipdaily') {
    if (!isOwner && !user.premium) {
      const msg = `⭐ Command *${prefix}vipdaily* khusus member *PRO / ULTIMATE*! Ketik *${prefix}buy premium*.`;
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
    const msg = `👑 *VIP Daily (${user.vipTier} ${multiplier}x)!*\n• +${pts.toLocaleString('id-ID')} Points\n• +${expGain} EXP\n• Energy dipulihkan penuh ⚡`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'limit') {
    const msg = `⚡ Sisa Limit: *${user.limitRemaining}* (Tier: *${user.vipTier}*${user.premium ? ' ⭐' : ''}).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'cekpremium') {
    const expStr = user.premiumExpiredAt
      ? new Date(user.premiumExpiredAt).toLocaleDateString('id-ID')
      : 'Tidak terbatas';
    const msg = user.premium
      ? `⭐ Akun *${user.pushName}* berstatus *${user.vipTier}* (Multiplier ${multiplier}x, Kuota Multi-Bot >3 bot, Aktif hingga: ${expStr}).`
      : `ℹ️ Akun *${user.pushName}* masih *FREE* (Kuota Multi-Bot max 3 bot). Ketik *${prefix}buy premium* (5.000 Points) untuk upgrade!`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'shop') {
    const lines = [
      `╭───「 SPY SHOP 」`,
      `│ • limit — 50 Points / 1 Limit`,
      `│ • premium — 5.000 Points (PRO 30 hari)`,
      ...SHOP_ITEMS.map((i) => `│ • ${i.id} — ${i.buyPrice} Points (${i.description})`),
      `╰────────────────────`,
      `Gunakan: *${prefix}buy <item> [jumlah]*`,
    ].join('\n');
    await adapter.sendText(senderPhone, lines);
    return 'Katalog shop dikirim';
  }

  if (name === 'vipshop') {
    if (!isOwner && !user.premium) {
      const msg = `⭐ *VIP Shop* khusus member *PRO / ULTIMATE*. Ketik *${prefix}buy premium*.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const itemReq = (args[0] || '').toLowerCase();
    if (!itemReq) {
      const lines = [
        `╭───「 VIP SHOP (${user.vipTier}) 」`,
        ...VIP_SHOP_ITEMS.map((i) => `│ • ${i.id} [${i.minTier}] — ${i.price} Points (${i.rarity})`),
        `╰────────────────────`,
        `Beli dengan: *${prefix}vipshop <item_id>*`,
      ].join('\n');
      await adapter.sendText(senderPhone, lines);
      return 'Katalog VIP Shop dikirim';
    }
    const vipItem = VIP_SHOP_ITEMS.find((i) => i.id === itemReq);
    if (!vipItem) {
      const msg = `❌ Item VIP "${itemReq}" tidak ditemukan.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (!isOwner && !isTierAtLeast(user.vipTier, vipItem.minTier)) {
      const msg = `🔒 Item *${vipItem.name}* membutuhkan tier *${vipItem.minTier}*.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const res = await store.atomicPurchase({
      phone: user.phone,
      cost: vipItem.price,
      item: { itemCode: vipItem.id, quantity: 1, rarity: vipItem.rarity },
    });
    const msg = res.ok
      ? `👑 Berhasil membeli *${vipItem.name}* [${vipItem.rarity}] seharga ${vipItem.price} Points!`
      : `❌ Gagal: ${res.reason}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'buy') {
    const itemId = (args[0] || '').toLowerCase();
    const qty = Math.max(1, Number.parseInt(args[1] || '1', 10) || 1);
    if (!itemId) {
      const msg = `Gunakan: *${prefix}buy <limit|premium|item_id> [jumlah]*`;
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
        ? `✅ Berhasil membeli *+${qty} Limit* seharga *${cost} Points*! Sisa Limit: ${res.user?.limitRemaining}.`
        : `❌ ${res.reason}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (itemId === 'premium') {
      const cost = 5000 * qty;
      const expires = new Date(Date.now() + 30 * qty * 86_400_000).toISOString();
      const tier: VipTier = qty >= 2 ? 'ULTIMATE' : 'PRO';
      const res = await store.atomicPurchase({
        phone: user.phone,
        cost,
        premiumPatch: { premium: true, vipTier: tier, premiumExpiredAt: expires },
      });
      const msg = res.ok
        ? `⭐ Selamat! Paket *${tier}* aktif selama *${30 * qty} hari* (bisa buat >3 bot di Web Studio)!`
        : `❌ ${res.reason}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    if (!item) {
      const msg = `❌ Item "${itemId}" tidak ada di *${prefix}shop*.`;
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
      ? `✅ Berhasil membeli *${qty}x ${item.name}* seharga *${cost} Points*.`
      : `❌ ${res.reason}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'sell') {
    const itemId = (args[0] || '').toLowerCase();
    const qty = Math.max(1, Number.parseInt(args[1] || '1', 10) || 1);
    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    if (!item) {
      const msg = `❌ Item "${itemId}" tidak terdaftar untuk dijual di *${prefix}shop*.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const earn = item.sellPrice * qty;
    const res = await store.atomicSellItem(user.phone, itemId, qty, earn);
    const msg = res.ok
      ? `💰 Berhasil menjual *${qty}x ${item.name}* senilai *+${earn} Points*.`
      : `❌ ${res.reason}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'redeem') {
    const code = args[0]?.trim();
    if (!code) {
      const msg = `Gunakan: *${prefix}redeem <kode_promo>* (contoh: *${prefix}redeem SPYLAUNCH2026*)`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const res = await store.redeemCode(user.phone, code);
    if (!res.ok) {
      const msg = `❌ Gagal redeem: ${res.reason}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = [
      `🎉 *Redeem Kode ${code.toUpperCase()} Berhasil!*`,
      `• +${res.rewardPoints} Points`,
      `• +${res.rewardLimit} Limit`,
      res.rewardPremiumDays ? `• +${res.rewardPremiumDays} Hari Premium ⭐` : '',
    ]
      .filter(Boolean)
      .join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'transfer') {
    const target = (args[0] || '').replace(/\D/g, '');
    const amount = Number.parseInt(args[1] || '0', 10);
    if (!target || !Number.isFinite(amount) || amount <= 0) {
      const msg = `Gunakan: *${prefix}transfer <nomor_wa> <jumlah>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const res = await store.transferPoints(user.phone, target, amount);
    const msg = res.ok
      ? `✅ Transfer *${amount} Points* ke *${target}* berhasil! Sisa Points: ${res.from?.points}.`
      : `❌ Transfer gagal: ${res.reason}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'leaderboard' || name === 'toplocal') {
    const all = (await store.listUsers()).filter((u) => !u.hideLeaderboard);
    const top = [...all]
      .sort((a, b) => b.points + b.bankBalance - (a.points + a.bankBalance))
      .slice(0, 10);
    const title = name === 'toplocal' ? 'TOP LOCAL AKTIF' : 'GLOBAL LEADERBOARD';
    const lines = [
      `╭───「 ${title} 」`,
      ...top.map(
        (u, idx) =>
          `│ ${idx + 1}. ${u.pushName} [${u.vipTier}] — ${(u.points + u.bankBalance).toLocaleString('id-ID')} pts (Lv.${u.level})`,
      ),
      `╰────────────────────`,
    ].join('\n');
    await adapter.sendText(senderPhone, lines);
    return `${title} dikirim`;
  }

  if (name === 'hidetop') {
    const flag = rawArgs.trim().toLowerCase();
    const next = flag === 'off' ? false : flag === 'on' ? true : !user.hideLeaderboard;
    await store.updateUser(user.phone, { hideLeaderboard: next });
    const msg = `🔒 Privasi Leaderboard: *${next ? 'TERSEMBUNYI' : 'TERLIHAT'}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'balance' || name === 'atm') {
    const { energy, maxEnergy } = computeRegeneratedEnergy(user);
    const msg = [
      `💳 *Dompet & ATM ${user.pushName} [${user.vipTier}]*`,
      `• Dompet: ${user.points.toLocaleString('id-ID')} Points`,
      `• Bank ATM: ${user.bankBalance.toLocaleString('id-ID')} Points`,
      `• Total Kekayaan: ${(user.points + user.bankBalance).toLocaleString('id-ID')} Points`,
      `• Energy RPG: ⚡ ${energy}/${maxEnergy}`,
    ].join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'deposit' || name === 'withdraw') {
    const isDep = name === 'deposit';
    const maxAmt = isDep ? user.points : user.bankBalance;
    const raw = (args[0] || '').toLowerCase();
    const amount = raw === 'all' ? maxAmt : Number.parseInt(raw, 10);
    if (!Number.isFinite(amount) || amount <= 0) {
      const msg = `❌ Jumlah tidak valid. Gunakan angka positif atau *all*.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const res = isDep
      ? await store.depositPoints(user.phone, amount)
      : await store.withdrawPoints(user.phone, amount);
    const msg = res.ok
      ? `🏦 ${isDep ? 'Setoran' : 'Penarikan'} *${amount.toLocaleString('id-ID')} Points* berhasil! Dompet: ${res.user?.points} | ATM: ${res.user?.bankBalance}.`
      : `❌ Gagal: ${res.reason}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'inventory') {
    const items = await store.getUserInventory(user.phone);
    const fallbackEntries =
      items.length > 0
        ? items.map((i) => `• ${i.itemCode} [${i.rarity}]: ${i.quantity}x`)
        : Object.entries(user.inventory)
            .filter(([, q]) => q > 0)
            .map(([k, v]) => `• ${k}: ${v}x`);
    const msg =
      fallbackEntries.length === 0
        ? `🎒 Tas kamu kosong. Kunjungi *${prefix}shop* untuk membeli perlengkapan!`
        : [`🎒 *Inventaris ${user.pushName}*`, ...fallbackEntries].join('\n');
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
        const msg = `❌ Ticker kripto "${ticker}" tidak didukung.`;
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
          ? `📈 Paper-buy *${qty} ${ticker}* berhasil (${tokenPrice * qty} Points)!`
          : `❌ ${res.reason}`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const res = await store.atomicSellItem(user.phone, itemCode, qty, tokenPrice * qty);
      const msg = res.ok
        ? `📉 Paper-sell *${qty} ${ticker}* berhasil (+${tokenPrice * qty} Points)!`
        : `❌ ${res.reason}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const ticker = (args[0] || '').toUpperCase();
    if (ticker && market[ticker]) {
      const c = market[ticker]!;
      const msg = `📈 *${c.name} (${ticker})*\n• Harga: $${c.price.toLocaleString('en-US')}\n• Perubahan 24h: ${c.change24h}\n_(Paper trade: *${prefix}crypto buy ${ticker} 1*)_`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = [
      `📊 *Pantauan Pasar Crypto (${live.ok ? 'CoinGecko Live' : 'SPY Index'})*`,
      ...Object.entries(market).map(
        ([k, v]) => `• ${k}: $${v.price.toLocaleString('en-US')} (${v.change24h})`,
      ),
    ].join('\n');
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
      const msg = '❌ Butuh 200 Points untuk memutar Gacha!';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = `🎰 *GACHA [${outcome.rarity}]!*\nTaruhan 200 Points → Menang *+${rewardPts} Points*, *+${expGain} EXP*, & item *${outcome.itemCode}*!`;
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
        const msg = `🐾 Jenis pet: ${PET_CATALOG.map((p) => `${p.type} (${p.cost} pts)`).join(', ')}`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const purchase = await store.atomicPurchase({ phone: user.phone, cost: spec.cost });
      if (!purchase.ok) {
        await adapter.sendText(senderPhone, `❌ ${purchase.reason}`);
        return purchase.reason ?? 'Saldo tidak cukup';
      }
      const petName = args.slice(2).join(' ') || spec.label;
      const saved = await store.upsertUserPet({
        userPhone: user.phone,
        petType: spec.type,
        name: petName,
        bonusType: spec.bonusType,
        expDelta: 0,
      });
      const msg = `🐾 Selamat! Kamu mengadopsi *${saved.name}* (${spec.label}) dengan pasif *${saved.bonusType}*!`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (sub === 'feed' || sub === 'train') {
      if (!existingPet) {
        const msg = `🐾 Kamu belum punya pet! Adopsi lewat *${prefix}pet buy cat <nama>*`;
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
      const msg = `🐾 *${updated.name}* ${sub === 'train' ? 'selesai berlatih' : 'diberi makan'}! Level *${updated.level}* (EXP: ${updated.exp}).`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const msg = existingPet
      ? `🐾 *Pet Kamu: ${existingPet.name}* (${existingPet.petType})\n• Level: ${existingPet.level} (EXP: ${existingPet.exp})\n• Pasif Bonus: ${existingPet.bonusType}\n_(Ketik *${prefix}pet feed* / *${prefix}pet train*)_`
      : `🐾 *Katalog Pet SPY*\n${PET_CATALOG.map((p) => `• ${p.type} — ${p.cost} Points (${p.bonusType})`).join('\n')}\nAdopsi: *${prefix}pet buy <tipe> <nama>*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'guild') {
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'create') {
      const [rawTag = '', rawName = ''] = rawArgs.replace(/^create\s*/i, '').split('|', 2);
      if (!rawTag.trim() || !rawName.trim()) {
        const msg = `Gunakan: *${prefix}guild create <TAG>|<Nama Guild>*`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const res = await store.createGuild(user.phone, rawName, rawTag);
      const msg = res.ok
        ? `🏰 Guild *[${res.guild?.tag}] ${res.guild?.name}* berhasil didirikan!`
        : `❌ ${res.reason}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'join') {
      const res = await store.joinGuild(user.phone, args.slice(1).join(' '));
      const msg = res.ok
        ? `🏰 Kamu bergabung ke Guild *[${res.guild?.tag}] ${res.guild?.name}*!`
        : `❌ ${res.reason}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'leave') {
      const res = await store.leaveGuild(user.phone);
      const msg = res.ok ? '🏰 Kamu keluar dari Guild.' : `❌ ${res.reason}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'deposit') {
      const amt = Number.parseInt(args[1] || '0', 10);
      const res = await store.depositGuildTreasury(user.phone, amt);
      const msg = res.ok
        ? `💰 Donasi *${amt} Points* ke kas Guild *[${res.guildTag}]* sukses! Total kas: ${res.treasury}.`
        : `❌ ${res.reason}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const guilds = await store.listGuilds();
    const myGuild = user.guildId ? await store.getGuildById(user.guildId) : null;
    const msg = myGuild
      ? `🏰 *Guild Kamu: [${myGuild.tag}] ${myGuild.name}*\n• Level: ${myGuild.level} | Kas: ${myGuild.treasury.toLocaleString('id-ID')} pts | Anggota: ${myGuild.memberCount}`
      : guilds.length === 0
        ? `🏰 Belum ada Guild. Buat sekarang: *${prefix}guild create SPY|Shadow Alliance*`
        : `🏰 *Daftar Guild (${guilds.length}):*\n${guilds.slice(0, 8).map((g) => `• [${g.tag}] ${g.name} — Lv.${g.level} (${g.memberCount} anggota)`).join('\n')}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'duel') {
    if (!ctx.duelService) {
      const msg = '⚠️ Layanan Duel PvP sedang tidak aktif di runner ini.';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'accept') {
      const challenge = await ctx.duelService.consumeChallengeForTarget(senderPhone);
      if (!challenge) {
        const msg = '⚔️ Tidak ada tantangan duel aktif untukmu (atau sudah expired 60 detik).';
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const challenger = await store.getOrCreateUser(challenge.challengerPhone);
      if (challenger.points < challenge.wager || user.points < challenge.wager) {
        const msg = '⚔️ Duel dibatalkan karena saldo salah satu pemain tidak cukup.';
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const challengerScore = challenger.level * 10 + Math.floor(Math.random() * 60);
      const targetScore = user.level * 10 + Math.floor(Math.random() * 60);
      const winnerPhone = challengerScore >= targetScore ? challenger.phone : user.phone;
      const loserPhone = winnerPhone === challenger.phone ? user.phone : challenger.phone;
      const xfer = await store.transferPoints(loserPhone, winnerPhone, challenge.wager);
      if (!xfer.ok) {
        await adapter.sendText(senderPhone, `⚔️ Duel gagal diselesaikan: ${xfer.reason}`);
        return xfer.reason ?? 'Duel gagal';
      }
      const resultMsg = `⚔️ *HASIL DUEL PvP!*\n• ${challenger.phone}: ${challengerScore} pts tempur\n• ${user.phone}: ${targetScore} pts tempur\n🏆 Pemenang: *${winnerPhone}* (+${challenge.wager} Points)!`;
      await adapter.sendText(senderPhone, resultMsg);
      await adapter.sendText(challenger.phone, resultMsg);
      return resultMsg;
    }

    if (sub === 'decline') {
      const challenge = await ctx.duelService.consumeChallengeForTarget(senderPhone);
      const msg = challenge
        ? `🏳️ Kamu menolak tantangan duel dari ${challenge.challengerPhone}.`
        : 'ℹ️ Tidak ada tantangan duel untuk ditolak.';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const target = (args[0] || '').replace(/\D/g, '');
    const wager = Math.max(50, Number.parseInt(args[1] || '100', 10) || 100);
    if (!target || target === senderPhone || user.points < wager) {
      const msg = `⚔️ Gunakan: *${prefix}duel <nomor_lawan> <taruhan>* (min 50 pts, saldo kamu: ${user.points})`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await ctx.duelService.createChallenge(senderPhone, target, wager);
    await adapter.sendText(
      target,
      `⚔️ *Tantangan Duel PvP!*\n*${user.pushName}* (${senderPhone}) menantangmu bertaruh *${wager} Points*!\nBalas *${prefix}duel accept* atau *${prefix}duel decline* (60 detik).`,
    );
    const msg = `⚔️ Tantangan duel (*${wager} Points*) dikirim ke *${target}*! Menunggu respon dalam 60 detik.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'autofarm') {
    if (!isOwner && user.vipTier !== 'ULTIMATE') {
      const msg = `👑 *${prefix}autofarm* hanya tersedia untuk tier *ULTIMATE*!`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (!ctx.setAutoFarm) {
      const msg = '⚠️ Scheduler AutoFarm belum aktif.';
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
    const msg = `⚡ Energy RPG tidak cukup (${regen.energy}/${regen.maxEnergy}). Tunggu regenerasi atau klaim *${prefix}daily*!`;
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
  await store.updateUser(user.phone, {
    energy: Math.max(0, regen.energy - energyCost),
    lastEnergyAt: regen.nowIso,
    ...(name === 'work' ? { lastWorkAt: regen.nowIso } : {}),
  });

  const multTag = multiplier > 1 ? ` [${user.vipTier} ${multiplier}x]` : '';
  const msg = `⚒️ Aksi *${prefix}${name}* selesai${multTag}! +*${totalEarned} Points*, +*${expGain} EXP*${dropItem ? ` (+1 ${dropItem.itemCode})` : ''} • ⚡ ${Math.max(0, regen.energy - energyCost)}/${regen.maxEnergy}`;
  await adapter.sendText(senderPhone, msg);
  return msg;
}
