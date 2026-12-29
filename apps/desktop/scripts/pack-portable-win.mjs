#!/usr/bin/env node
/**
 * Build true zero-extraction Windows Green Portable ZIP from `apps/desktop/release/win-unpacked/`.
 * Places a `portable` marker file right beside `Looma.exe` so Looma automatically enters
 * zero-registry portable mode (`UserData/` stored beside the executable).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(scriptDir, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';

const releaseDir = path.join(desktopDir, 'release');
const unpackedDir = path.join(releaseDir, 'win-unpacked');
if (!fs.existsSync(unpackedDir)) {
  console.error(`[looma:portable] Missing ${unpackedDir}. Run electron-builder for win first.`);
  process.exit(1);
}

const bundleName = `Looma-${version}-win-x64-portable`;
const stageDir = path.join(releaseDir, bundleName);
const outZip = path.join(releaseDir, `${bundleName}.zip`);

fs.rmSync(stageDir, { recursive: true, force: true });
fs.rmSync(outZip, { force: true });
fs.cpSync(unpackedDir, stageDir, { recursive: true });

// Drop `portable` marker file so detectPortableMode() activates zero-registry Portable Mode
fs.writeFileSync(
  path.join(stageDir, 'portable'),
  'Looma Portable Mode Marker — delete this file to switch back to system standard UserData.\n',
  'utf8',
);
fs.writeFileSync(
  path.join(stageDir, 'PORTABLE_README.txt'),
  [
    'Looma Green Portable Edition (Windows x64)',
    '==========================================',
    '',
    '1. Unzip this folder anywhere writable (e.g. D:\\Tools\\Looma or a USB drive).',
    '2. Run Looma.exe directly — no installation, zero registry writes.',
    '3. All settings, themes, drafts, and external plugins are saved locally in ./UserData/.',
    '   Drop external plugins into ./UserData/plugins/<plugin-id>/ to auto-load.',
    '',
  ].join('\r\n'),
  'utf8',
);

if (process.platform === 'win32') {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path '${stageDir.replace(/'/g, "''")}' -DestinationPath '${outZip.replace(/'/g, "''")}' -Force`,
    ],
    { stdio: 'inherit' },
  );
} else {
  execFileSync('zip', ['-rq', outZip, bundleName], { cwd: releaseDir, stdio: 'inherit' });
}

fs.rmSync(stageDir, { recursive: true, force: true });
const sizeMb = (fs.statSync(outZip).size / (1024 * 1024)).toFixed(1);
console.log(`[looma:portable] Created ${outZip} (${sizeMb} MB)`);
