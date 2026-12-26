import { spyPaywall, spyUsageError } from '../../core/formatter.js';
import { executeDownloadJob } from '../../workers/downloader-worker.js';
import type { CommandExecutionContext } from '../context.js';

export async function handleDownloaderSuiteCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, config, user, isOwner, downloaderQueue } = ctx;
  const name = command.name;
  const prefix = ctx.prefix || config.prefix;
  const query = rawArgs.trim();

  if ((name === 'ytmp4hd' || name === 'igcarousel') && !isOwner && !user.premium) {
    const msg = spyPaywall({
      command: name,
      prefix,
      requiredTier: 'PRO',
      creditCost: 5000,
      currentCredits: user.points,
      perkHighlight:
        name === 'ytmp4hd'
          ? 'Unduh video YouTube hingga resolusi HD & batas dokumen hingga 95 MB.'
          : 'Tarik seluruh slide foto/video Instagram Carousel dalam satu perintah.',
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (!query) {
    const isSearch = name === 'ytsearch' || name === 'play' || name === 'pinterest';
    const msg = spyUsageError({
      command: name,
      prefix,
      reason: isSearch
        ? 'Kata kunci pencarian atau URL belum dimasukkan.'
        : 'Tautan media tujuan belum dimasukkan.',
      usage: `${prefix}${name} ${isSearch ? '<kata_kunci_atau_url>' : '<url_media>'}`,
      examples: [
        isSearch
          ? `${prefix}${name} lofi chill coding`
          : `${prefix}${name} https://youtube.com/watch?v=dQw4w9WgXcQ`,
        `${prefix}menu downloader`,
      ],
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const jobInput = {
    platform: name,
    query,
    userPhone: senderPhone,
    isHd: name === 'ytmp4hd',
    prefix,
  };

  const result = downloaderQueue
    ? await downloaderQueue.processDownload(jobInput)
    : await executeDownloadJob(jobInput);
  if (!result.ok || !result.buffer) ctx.limitChargeable = false;

  if (result.buffer && result.mimeType) {
    if (result.asDocument || result.mimeType.startsWith('audio/')) {
      await adapter.sendDocumentBuffer(
        senderPhone,
        result.buffer,
        result.mimeType,
        result.filename ?? `${name}.bin`,
        result.caption ?? result.message,
      );
    } else {
      await adapter.sendImageBuffer(
        senderPhone,
        result.buffer,
        result.mimeType,
        result.caption ?? result.message,
        result.filename,
      );
    }
    return result.message;
  }

  await adapter.sendText(senderPhone, result.message);
  return result.message;
}
