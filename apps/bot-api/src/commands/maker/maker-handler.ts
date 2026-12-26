import { spyCard } from '../../core/formatter.js';
import { renderMakerImagePng } from '../../services/media-renderer.js';
import type { CommandExecutionContext } from '../context.js';

export async function handleMakerSuiteCommand(ctx: CommandExecutionContext): Promise<string> {
  const { command, rawArgs, adapter, senderPhone, senderName, mediaBase64, makerQueue, config } =
    ctx;
  const prefix = ctx.prefix || config.prefix;
  const text = rawArgs.trim() || senderName;

  if (command.name === 'ascii') {
    const label = text.toUpperCase().slice(0, 12);
    const block = spyCard({
      title: 'ASCII STUDIO',
      badge: `${prefix}ascii`,
      sections: [
        {
          lines: [
            '```',
            '╔══════════════╗',
            `║ ${label.padEnd(12, ' ')} ║`,
            '╚══════════════╝',
            '```',
          ],
        },
      ],
      footer: `Ketik ${prefix}menu maker untuk variasi generator gambar lainnya.`,
    });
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

  const caption = spyCard({
    title: 'HASIL MAKER STUDIO',
    badge: `${prefix}${command.name}`,
    sections: [
      {
        lines: [
          `• Teks: "${text.slice(0, 48)}"`,
          `• Kreator: *${senderName}*`,
        ],
      },
    ],
    footer: `Buat ulang dengan ${prefix}${command.name} <teks_baru>.`,
  });
  await adapter.sendImageBuffer(senderPhone, png, 'image/png', caption);
  return `Maker PNG (${prefix}${command.name}) dikirim`;
}
