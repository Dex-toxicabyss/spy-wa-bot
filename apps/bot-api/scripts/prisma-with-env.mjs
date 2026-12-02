import { spawnSync } from 'node:child_process';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });
dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') });

const args = process.argv.slice(2);
const prismaBin = path.resolve(
  import.meta.dirname,
  '../node_modules/.bin',
  process.platform === 'win32' ? 'prisma.cmd' : 'prisma',
);

const res = spawnSync(prismaBin, args, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: process.env,
});

process.exit(res.status ?? 1);
