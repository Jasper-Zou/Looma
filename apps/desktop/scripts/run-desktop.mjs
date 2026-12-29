/**
 * Clean Electron launcher obeying MarkPad Invariant #22:
 * strips ELECTRON_RUN_AS_NODE and NODE_OPTIONS so Electron always boots
 * as a real desktop GUI app even when launched from IDE terminals or CI.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(scriptDir, '..');
const mode = process.argv[2] || 'dev';
const extraArgs = process.argv.slice(3);

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;

const isWin = process.platform === 'win32';
const cmd = isWin ? 'pnpm.cmd' : 'pnpm';

const child = spawn(cmd, [mode, ...extraArgs], {
  cwd: desktopDir,
  env,
  stdio: 'inherit',
  shell: isWin,
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
