import { renderMakerImagePng } from '../../services/media-renderer.js';
import type { CommandExecutionContext } from '../context.js';

export async function handleMakerSuiteCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, senderName, mediaBase64, makerQueue } = ctx;
  const text = rawArgs.trim() || senderName;

  if (command.name === 'ascii') {
    const label = text.toUpperCase().slice(0, 12);
    const block = [
      '```',
      '╔══════════════╗',
      `║ ${label.padEnd(12, ' ')} ║`,
      '╚══════════════╝',
      '```',
    ].join('\n');
    await adapter.sendText(senderPhone, block);
    return 'ASCII art dikirim';
  }

  const png = makerQueue
    ? await makerQueue.renderPng({
        kind: command.name,
        text,
        author: senderName,
        mediaBase64,
      })
    : await renderMakerImagePng(command.name, text, senderName, mediaBase64);

  await adapter.sendImageBuffer(senderPhone, png, 'image/png', `🎨 Hasil *!${command.name}*`);
  return `Maker PNG (${command.name}) dikirim`;
}
