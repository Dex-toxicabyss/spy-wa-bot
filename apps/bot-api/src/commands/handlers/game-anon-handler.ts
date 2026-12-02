import type { CommandExecutionContext } from '../context.js';

export async function handleGameCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, args, rawArgs, adapter, senderPhone, gameEngine, store, user, config } = ctx;
  const name = command.name;
  const prefix = config.prefix;

  if (name === 'gamemode') {
    const msg = [
      `🎮 *Mode Game SPY Bot (Redis State Engine)*`,
      `• Jawab langsung tanpa prefix *${prefix}* saat sesi aktif!`,
      `• Fuzzy matching otomatis menerima typo ringan.`,
      `• Ketik *${prefix}hint* untuk petunjuk (60% tersamar) atau *${prefix}nyerah* untuk menyerah.`,
    ].join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'hint') {
    const session = await gameEngine.getSession(senderPhone);
    if (!session) {
      const msg = `ℹ️ Tidak ada sesi game aktif. Mulai dengan *${prefix}tebakkata* atau *${prefix}family100*.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = `💡 *Petunjuk (${session.gameType}):* \`${session.clue}\``;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'nyerah') {
    const session = await gameEngine.getSession(senderPhone);
    if (!session) {
      const msg = 'ℹ️ Kamu tidak sedang berada di sesi game mana pun.';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await gameEngine.clearSession(senderPhone);
    const ans =
      session.gameType === 'family100'
        ? session.answersPool.join(', ')
        : session.answer;
    const msg = `🏳️ Sesi *${session.gameType}* diakhiri. Jawaban benar: *${ans}*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'coinflip') {
    const pick = (args[0] || 'head').toLowerCase();
    const flip = Math.random() < 0.5 ? 'head' : 'tail';
    const won = pick === flip;
    if (won) {
      await store.updateUser(user.phone, { pointsDelta: 80, exp: user.exp + 20 });
    }
    const msg = `🪙 Hasil lemparan: *${flip.toUpperCase()}*! ${won ? 'Menang +80 Points!' : 'Coba lagi!'}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const session = await gameEngine.startGame(senderPhone, name, rawArgs.trim());
  const extra =
    session.gameType === 'family100'
      ? `\nTotal jawaban tersembunyi: *${session.answersPool.length}*`
      : '';
  const msg = [
    `╭───「 GAME: ${session.gameType.toUpperCase()} 」`,
    `│ ${session.question}${extra}`,
    `│ Hadiah: +${session.rewardPoints} Points | Batas: 75s`,
    `╰────────────────────`,
    `Balas langsung dengan jawabanmu tanpa tanda *${prefix}*!`,
  ].join('\n');
  await adapter.sendText(senderPhone, msg);
  return msg;
}

export async function handleAnonymousCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, args, rawArgs, adapter, senderPhone, anonService, store, user, config } = ctx;
  const name = command.name;
  const prefix = config.prefix;

  if (name === 'anonymous') {
    const active = await anonService.getActiveSession(senderPhone);
    const msg = [
      `🎭 *Anonymous Chat SPY (Redis Matchmaker)*`,
      `• Status kamu: *${active ? active.status : 'TIDAK TERHUBUNG'}*`,
      `• Perintah: *${prefix}start*, *${prefix}next*, *${prefix}stop*, *${prefix}sendprofile*, *${prefix}setgender*`,
    ].join('\n');
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'start') {
    const match = await anonService.startMatch(senderPhone);
    if (match.status === 'CHATTING' && match.partnerPhone) {
      await adapter.sendText(
        senderPhone,
        `🎭 *Partner ditemukan!* Kamu sekarang terhubung secara anonim. Kirim pesan apa saja tanpa prefix, atau ketik *${prefix}stop*.`,
      );
      await adapter.sendText(
        match.partnerPhone,
        `🎭 *Partner ditemukan!* Kamu terhubung dengan pengguna acak. Ketik pesan untuk menyapa!`,
      );
      return `Dipasangkan dengan ${match.partnerPhone}`;
    }
    const msg = `⏳ Kamu masuk ke antrean *anon:queue*. Menunggu partner berikutnya mengetik *${prefix}start*...`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'stop') {
    const stopped = await anonService.stopMatch(senderPhone);
    if (!stopped.ended) {
      const msg = `ℹ️ Kamu tidak sedang dalam sesi Anonymous Chat.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (stopped.partnerPhone) {
      await adapter.sendText(
        stopped.partnerPhone,
        `👋 Partner mengakhiri sesi Anonymous Chat. Ketik *${prefix}start* untuk mencari partner baru.`,
      );
    }
    const msg = '✅ Sesi Anonymous Chat dihentikan.';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'next') {
    const stopped = await anonService.stopMatch(senderPhone);
    if (stopped.partnerPhone) {
      await adapter.sendText(
        stopped.partnerPhone,
        `🔄 Partner berpindah ke obrolan lain. Ketik *${prefix}start* untuk mencari partner baru.`,
      );
    }
    const nextMatch = await anonService.startMatch(senderPhone);
    const msg =
      nextMatch.status === 'CHATTING'
        ? '🔄 Terhubung dengan partner baru! Sapa sekarang.'
        : '⏳ Mencari partner baru di antrean...';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'setgender') {
    const g = (args[0] || '').toLowerCase();
    if (g !== 'male' && g !== 'female' && g !== 'any') {
      const msg = `Gunakan: *${prefix}setgender <male|female|any>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await store.updateUser(user.phone, { gender: g });
    const msg = `✅ Preferensi gender Anonymous Chat diatur ke *${g}*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'sendprofile' || name === 'setuju') {
    const res = await anonService.agreeProfileShare(senderPhone);
    if (!res.partnerPhone) {
      const msg = 'ℹ️ Kamu harus berada di sesi CHATTING aktif untuk membagikan profil.';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (res.agreedBoth) {
      const partner = await store.getUserByPhone(res.partnerPhone);
      await adapter.sendText(
        senderPhone,
        `🤝 *Profil Dibuka!* Partner: ${partner?.pushName ?? res.partnerPhone} (${res.partnerPhone})`,
      );
      await adapter.sendText(
        res.partnerPhone,
        `🤝 *Profil Dibuka!* Partner: ${user.pushName} (${user.phone})`,
      );
      return 'Profil saling dibagikan';
    }
    await adapter.sendText(
      res.partnerPhone,
      `🤝 Partner ingin bertukar profil! Ketik *${prefix}setuju* jika kamu bersedia.`,
    );
    const msg = `📩 Permintaan tukar profil dikirim. Menunggu partner mengetik *${prefix}setuju*.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'reportpartner') {
    const stopped = await anonService.stopMatch(senderPhone);
    const reason = rawArgs.trim() || 'Perilaku tidak pantas';
    const msg = `🚨 Laporan terhadap partner (${stopped.partnerPhone ?? 'sesi terakhir'}) dengan alasan "${reason}" dicatat dan sesi dihentikan.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'resetanonymous') {
    const cleared = await anonService.resetAll();
    const msg = `🧹 Seluruh antrean dan ${cleared} sesi Anonymous Chat telah direset.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'menfess' || name === 'confess') {
    const [rawPhone = '', body = ''] = rawArgs.split('|', 2);
    const target = rawPhone.replace(/\D/g, '');
    if (!target || !body.trim()) {
      const msg = `Gunakan: *${prefix}${name} <nomor_wa>|<pesan rahasia>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    await adapter.sendText(
      target,
      `💌 *Pesan ${name === 'confess' ? 'Confess' : 'Menfess'} Rahasia:*\n"${body.trim()}"\n\n_(Balas dengan *${prefix}balas <pesan>*)_`,
    );
    const msg = `✅ Pesan rahasia terkirim ke *${target}*!`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'balas') {
    const msg = rawArgs.trim()
      ? `✅ Balasan menfess kamu ("${rawArgs.trim()}") telah dicatat!`
      : `Gunakan: *${prefix}balas <isi_balasan>*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  return 'Anonymous selesai';
}
