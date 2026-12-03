import type { CommandExecutionContext } from '../context.js';

export async function handleConfessCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, store, user, config, isOwner } = ctx;
  const name = command.name;
  const prefix = config.prefix;

  if (name === 'confessmedia' && !isOwner && !user.premium) {
    const msg = `⭐ *${prefix}confessmedia* (lampiran foto/VN anonim) khusus member Premium (*PRO / ULTIMATE*).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (name === 'balas') {
    const replyBody = rawArgs.trim();
    if (!replyBody) {
      const msg = `Gunakan: *${prefix}balas <isi_balasan>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const latestTicket = await store.findLatestConfessForTarget(senderPhone);
    if (!latestTicket) {
      const msg = `ℹ️ Belum ada pesan Menfess/Confess masuk yang bisa dibalas.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    await adapter.sendText(
      latestTicket.senderPhone,
      `💌 *Balasan Anonim untuk Menfess-mu:*\n"${replyBody}"`,
    );
    const ack = `✅ Balasan anonim berhasil diteruskan ke pengirim menfess!`;
    await adapter.sendText(senderPhone, ack);
    return `Balas ticket ${latestTicket.id} ke ${latestTicket.senderPhone}`;
  }

  const trimmed = rawArgs.trim().toLowerCase();
  if (trimmed === 'block' || trimmed === 'stop') {
    await store.updateUser(user.phone, { confessBlocked: true });
    const msg = '🛡️ Fitur Menfess/Confess masuk telah diblokir untuk nomor kamu.';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }
  if (trimmed === 'unblock') {
    await store.updateUser(user.phone, { confessBlocked: false });
    const msg = '✅ Penerimaan pesan Menfess/Confess diaktifkan kembali.';
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const [rawPhone = '', body = ''] = rawArgs.split('|', 2);
  const target = rawPhone.replace(/\D/g, '');
  if (!target || !body.trim()) {
    const msg = `Gunakan: *${prefix}${name} <nomor_wa>|<pesan rahasia>*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const targetUser = await store.getUserByPhone(target);
  if (targetUser?.confessBlocked) {
    const msg = `🛡️ Nomor *${target}* sedang menonaktifkan / memblokir pesan Confess/Menfess.`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const mediaTag = name === 'confessmedia' ? 'media:attached' : null;
  const ticket = await store.createConfessTicket({
    senderPhone,
    targetPhone: target,
    message: body.trim(),
    mediaPath: mediaTag,
  });

  if (name === 'confessmedia' && ctx.mediaBase64) {
    const clean = ctx.mediaBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    await adapter.sendImageBuffer(
      target,
      Buffer.from(clean, 'base64'),
      'image/png',
      `💌 *Confess Media Rahasia:*\n"${body.trim()}"\n\n_(Balas dengan *${prefix}balas <pesan>* atau ketik *${prefix}confess block* untuk menolak)_`,
    );
  } else {
    await adapter.sendText(
      target,
      `💌 *Pesan ${name === 'confess' ? 'Confess' : 'Menfess'} Rahasia:*\n"${body.trim()}"\n\n_(Balas dengan *${prefix}balas <pesan>* atau ketik *${prefix}confess block*)_`,
    );
  }

  const confirm = `✅ Pesan rahasia (#${ticket.id.slice(0, 6)}) terkirim ke *${target}*!`;
  await adapter.sendText(senderPhone, confirm);
  return confirm;
}
