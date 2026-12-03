import { executeDownloadJob } from '../../workers/downloader-worker.js';
import type { CommandExecutionContext } from '../context.js';

export async function handleDownloaderSuiteCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, config, user, isOwner, downloaderQueue } = ctx;
  const name = command.name;
  const query = rawArgs.trim();

  if ((name === 'ytmp4hd' || name === 'igcarousel') && !isOwner && !user.premium) {
    const msg = `⭐ Command *${config.prefix}${name}* khusus member Premium (*PRO / ULTIMATE*).`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  if (!query) {
    const msg = `Gunakan: *${config.prefix}${name} <url_atau_kata_kunci>*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  const jobInput = {
    platform: name,
    query,
    userPhone: senderPhone,
    isHd: name === 'ytmp4hd',
  };

  const result = downloaderQueue
    ? await downloaderQueue.processDownload(jobInput)
    : await executeDownloadJob(jobInput);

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
