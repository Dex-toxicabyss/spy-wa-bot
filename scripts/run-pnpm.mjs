import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const execPath = process.env.npm_execpath;

let cmd;
let cmdArgs;
let useShell = false;

if (execPath && (execPath.endsWith('.js') || execPath.endsWith('.cjs') || execPath.endsWith('.mjs'))) {
  cmd = process.execPath;
  cmdArgs = [execPath, ...args];
} else {
  cmd = 'corepack';
  cmdArgs = ['pnpm', ...args];
  useShell = process.platform === 'win32';
}

const child = spawn(cmd, cmdArgs, {
  stdio: 'inherit',
  shell: useShell,
});

child.on('exit', (code) => {
  process.exit(code ?? 1);
});

child.on('error', (err) => {
  console.error('Failed to invoke pnpm runner:', err);
  process.exit(1);
});
