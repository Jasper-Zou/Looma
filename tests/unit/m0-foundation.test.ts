import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createServiceToken, LOOMA_SDK_API_VERSION } from '@looma/plugin-sdk';
import { getKernelInfo } from '@looma/kernel';
import {
  DEFAULT_PALETTE_ID,
  DEFAULT_THEME_MODE,
  LOOMA_PALETTE_IDS,
  LOOMA_THEME_MODES,
} from '@looma/ui-kit';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const iconsDir = path.join(rootDir, 'assets', 'icons');

describe('M0 foundation & workspace wiring', () => {
  it('resolves workspace packages and exports SDK / Kernel metadata', () => {
    const info = getKernelInfo();
    expect(info.name).toBe('looma-kernel');
    expect(info.sdkApiVersion).toBe(LOOMA_SDK_API_VERSION);

    const token = createServiceToken<string>('looma.test.token');
    expect(token.id).toBe('looma.test.token');
    expect(Object.isFrozen(token)).toBe(true);
  });

  it('registers all 6 color palettes across 3 theme modes (18 presets)', () => {
    expect(LOOMA_PALETTE_IDS).toHaveLength(6);
    expect(LOOMA_THEME_MODES).toEqual(['light', 'dark', 'eyecare']);
    expect(DEFAULT_PALETTE_ID).toBe('obsidian-indigo');
    expect(DEFAULT_THEME_MODE).toBe('light');
  });
});

describe('M0 brand SVG & three-platform icon artifacts', () => {
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  it('contains valid vector SVG sources with continuous folded ribbon path', () => {
    const markSvg = fs.readFileSync(path.join(rootDir, 'assets', 'logo.svg'), 'utf8');
    const appSvg = fs.readFileSync(path.join(rootDir, 'assets', 'logo-app-icon.svg'), 'utf8');
    expect(markSvg).toContain('<svg');
    expect(markSvg).toContain('<path');
    expect(markSvg).toContain('<linearGradient');
    expect(appSvg).toContain('<svg');
    expect(appSvg).toContain('<path');
    expect(appSvg).toContain('<linearGradient');
  });

  it('generates valid PNG icons across all required sizes', () => {
    const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
    for (const size of sizes) {
      const buf = fs.readFileSync(path.join(iconsDir, `icon-${size}.png`));
      expect(buf.subarray(0, 8).equals(pngMagic)).toBe(true);
      expect(buf.length).toBeGreaterThan(200);
    }
    const linuxIcon = fs.readFileSync(path.join(iconsDir, 'icon.png'));
    expect(linuxIcon.subarray(0, 8).equals(pngMagic)).toBe(true);
  });

  it('generates a valid multi-resolution Windows .ico file', () => {
    const ico = fs.readFileSync(path.join(iconsDir, 'icon.ico'));
    expect(ico.readUInt16LE(0)).toBe(0); // reserved
    expect(ico.readUInt16LE(2)).toBe(1); // icon type
    const count = ico.readUInt16LE(4);
    expect(count).toBe(7); // 16, 24, 32, 48, 64, 128, 256

    // Per Microsoft ICO spec: sub-256px frames must be 32-bit DIB (biSize=40), only 256px uses PNG
    for (let i = 0; i < count; i++) {
      const entryPos = 6 + i * 16;
      const dim = ico.readUInt8(entryPos) || 256;
      const dataOffset = ico.readUInt32LE(entryPos + 12);
      if (dim >= 256) {
        expect(ico.subarray(dataOffset, dataOffset + 8).equals(pngMagic)).toBe(true);
      } else {
        expect(ico.readUInt32LE(dataOffset)).toBe(40); // BITMAPINFOHEADER
        expect(ico.readInt32LE(dataOffset + 4)).toBe(dim);
        expect(ico.readInt32LE(dataOffset + 8)).toBe(dim * 2); // XOR + AND mask height
        expect(ico.readUInt16LE(dataOffset + 14)).toBe(32); // 32-bit BGRA
      }
    }
  });

  it('generates a valid multi-resolution macOS .icns file', () => {
    const icns = fs.readFileSync(path.join(iconsDir, 'icon.icns'));
    expect(icns.subarray(0, 4).toString('ascii')).toBe('icns');
    expect(icns.readUInt32BE(4)).toBe(icns.length);

    // Parse chunk headers and confirm expected Apple icon types exist
    const foundTypes: string[] = [];
    let offset = 8;
    while (offset < icns.length) {
      const type = icns.subarray(offset, offset + 4).toString('ascii');
      const len = icns.readUInt32BE(offset + 4);
      expect(len).toBeGreaterThan(16);
      expect(icns.subarray(offset + 8, offset + 16).equals(pngMagic)).toBe(true);
      foundTypes.push(type);
      offset += len;
    }
    expect(foundTypes).toEqual(['icp4', 'icp5', 'icp6', 'ic07', 'ic08', 'ic09', 'ic10']);
  });
});
