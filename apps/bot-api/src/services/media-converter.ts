import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { MAX_MEDIA_FILE_BYTES, runWithTempDir } from './media-renderer.js';

const execFileAsync = promisify(execFile);

export async function convertMedia(
  input: Buffer,
  target: 'voice-note' | 'short-video',
  mimeType: string,
): Promise<Buffer> {
  if (!input.length || input.length > MAX_MEDIA_FILE_BYTES) {
    throw new Error('Lampiran kosong atau melebihi batas 16 MB.');
  }
  return runWithTempDir(async (dir) => {
    const normalizedMime = mimeType.split(';')[0]?.toLowerCase() ?? '';
    const extension = ({
      'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
      'video/mp4': 'mp4', 'video/webm': 'webm',
      'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
      'audio/webm': 'webm', 'audio/wav': 'wav',
    } as Record<string, string>)[normalizedMime] ?? 'bin';
    const isImage = normalizedMime.startsWith('image/');
    const source = path.join(dir, `input.${extension}`);
    const destination = path.join(dir, target === 'voice-note' ? 'output.ogg' : 'output.mp4');
    await fs.writeFile(source, input);
    const args = target === 'voice-note'
      ? ['-y', '-i', source, '-vn', '-c:a', 'libopus', '-b:a', '48k', '-ar', '48000', '-ac', '1', '-f', 'ogg', destination]
      : [
          '-y', ...(isImage ? ['-loop', '1'] : []), '-i', source,
          '-t', '3', '-an', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', destination,
        ];
    await execFileAsync('ffmpeg', args, { timeout: 45_000, maxBuffer: 1024 * 1024 });
    const output = await fs.readFile(destination);
    if (!output.length || output.length > MAX_MEDIA_FILE_BYTES) {
      throw new Error('Hasil konversi kosong atau melebihi batas 16 MB.');
    }
    return output;
  });
}

export async function animateSticker(stickerWebp: Buffer): Promise<Buffer> {
  return runWithTempDir(async (dir) => {
    const input = path.join(dir, 'frame.png');
    const output = path.join(dir, 'animated.webp');
    await fs.writeFile(input, await sharp(stickerWebp).png().toBuffer());
    await execFileAsync('ffmpeg', [
      '-y', '-loop', '1', '-framerate', '8', '-i', input,
      '-t', '2', '-vf', 'scale=512:512,format=rgba,fade=t=in:st=0:d=0.35:alpha=1,fade=t=out:st=1.5:d=0.35:alpha=1',
      '-an', '-c:v', 'libwebp_anim', '-loop', '0', '-q:v', '65', output,
    ], { timeout: 30_000, maxBuffer: 1024 * 1024 });
    const result = await fs.readFile(output);
    if (!result.length || result.length > MAX_MEDIA_FILE_BYTES) throw new Error('Stiker animasi melebihi batas 16 MB.');
    return result;
  });
}
