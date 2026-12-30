import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanupPluginBackup,
  compareSemVer,
  computeCrc32,
  computeSha256Hex,
  createPluginZipBuffer,
  extractZipBufferSafely,
  inspectPluginZipBuffer,
  installPluginZipBuffer,
  isLoopbackHost,
  isPrivateOrLoopbackHost,
  isValidRegistryIndex,
  rollbackPluginInstall,
  sanitizePluginDirName,
  uninstallPluginFromDir,
} from '../../packages/kernel/src/node.ts';
import {
  compareSemVer as uiCompareSemVer,
  DEFAULT_GITHUB_REGISTRY_URL,
  DEFAULT_JSDELIVR_REGISTRY_URL,
  resolveRegistryUrls,
} from '../../plugins/official-marketplace/src/index.tsx';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'looma-market-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/**
 * Helper to synthesize raw ZIP buffers with custom flags/compression/externalAttrs
 * so we can rigorously test DEFLATE, Zip-Slip, symlink attacks, and CRC corruption.
 */
function buildCustomZip(
  entries: ReadonlyArray<{
    readonly name: string;
    readonly data: Buffer;
    readonly method?: 0 | 8;
    readonly externalAttrs?: number;
    readonly corruptCrc?: boolean;
  }>,
  commentBuf?: Buffer,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const ent of entries) {
    const method = ent.method ?? 0;
    const nameBuf = Buffer.from(ent.name, 'utf8');
    const payload = method === 8 ? zlib.deflateRawSync(ent.data) : ent.data;
    const crc = ent.corruptCrc
      ? (computeCrc32(ent.data) ^ 0xdeadbeef) >>> 0
      : computeCrc32(ent.data);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(ent.data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lfh, nameBuf, payload);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE((3 << 8) | 20, 4); // Unix creator version
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(ent.data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(ent.externalAttrs ?? 0, 38);
    cdh.writeUInt32LE(offset, 42);
    centralParts.push(cdh, nameBuf);

    offset += 30 + nameBuf.length + payload.length;
  }

  const comment = commentBuf ?? Buffer.alloc(0);
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(comment.length, 20);

  return Buffer.concat([...localParts, centralBuf, eocd, comment]);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('V1.1 Official Marketplace Installer & Security Primitives', () => {
  it('extracts both flat and single-root-wrapped ZIPs (STORE & DEFLATE)', () => {
    const outFlat = path.join(makeTempDir(), 'flat');
    const flatZip = createPluginZipBuffer({
      'manifest.json': JSON.stringify({
        id: 'test.a',
        name: 'A',
        version: '1.0.0',
        main: 'index.js',
      }),
      'index.js': 'export function activate() {}',
      'sub/helper.js': 'export const X = 42;',
    });
    const files = extractZipBufferSafely(flatZip, outFlat);
    expect(files).toContain('manifest.json');
    expect(files).toContain('sub/helper.js');
    expect(fs.readFileSync(path.join(outFlat, 'sub', 'helper.js'), 'utf8')).toBe(
      'export const X = 42;',
    );

    // GitHub release archives often wrap everything inside a single top-level folder
    const outWrapped = path.join(makeTempDir(), 'wrapped');
    const wrappedDeflate = buildCustomZip([
      {
        name: 'my-plugin-1.0.0/manifest.json',
        data: Buffer.from(
          JSON.stringify({ id: 'test.b', name: 'B', version: '1.0.0', main: 'index.js' }),
        ),
        method: 8,
      },
      {
        name: 'my-plugin-1.0.0/index.js',
        data: Buffer.from('export const ok = true;\n'.repeat(20)),
        method: 8,
      },
    ]);
    const unwrappedFiles = extractZipBufferSafely(wrappedDeflate, outWrapped);
    expect(unwrappedFiles).toEqual(['manifest.json', 'index.js']);
    expect(fs.existsSync(path.join(outWrapped, 'manifest.json'))).toBe(true);
  });

  it('blocks Zip-Slip traversal, absolute paths, POSIX symlinks, CRC tampering, and ZIP bombs', () => {
    const root = makeTempDir();

    const slipZip = buildCustomZip([{ name: '../evil.txt', data: Buffer.from('pwned') }]);
    expect(() => extractZipBufferSafely(slipZip, path.join(root, 'slip'))).toThrow(/Zip-Slip/i);

    const absZip = buildCustomZip([{ name: '/etc/passwd', data: Buffer.from('root') }]);
    expect(() => extractZipBufferSafely(absZip, path.join(root, 'abs'))).toThrow(/Zip-Slip/i);

    const symlinkZip = buildCustomZip([
      {
        name: 'link.js',
        data: Buffer.from('/etc/hosts'),
        externalAttrs: (0o120777 << 16) >>> 0,
      },
    ]);
    expect(() => extractZipBufferSafely(symlinkZip, path.join(root, 'sym'))).toThrow(/symlink/i);

    const badCrcZip = buildCustomZip([
      { name: 'index.js', data: Buffer.from('hello'), corruptCrc: true },
    ]);
    expect(() => extractZipBufferSafely(badCrcZip, path.join(root, 'crc'))).toThrow(/CRC-32/i);

    const bombZip = buildCustomZip([{ name: 'big.txt', data: Buffer.alloc(1024, 65), method: 8 }]);
    expect(() =>
      extractZipBufferSafely(bombZip, path.join(root, 'bomb'), { maxExtractedBytes: 256 }),
    ).toThrow(/uncompressed limit/i);

    const manyZip = buildCustomZip([
      { name: 'a.txt', data: Buffer.from('1') },
      { name: 'b.txt', data: Buffer.from('2') },
      { name: 'c.txt', data: Buffer.from('3') },
    ]);
    expect(() =>
      extractZipBufferSafely(manyZip, path.join(root, 'many'), { maxEntries: 2 }),
    ).toThrow(/maximum entry limit/i);
  });

  it('enforces SHA-256, manifest fields, plugin ID match, and SemVer ABI compatibility on install', () => {
    const pluginsDir = makeTempDir();
    const validZip = createPluginZipBuffer({
      'manifest.json': JSON.stringify({
        id: 'demo.valid',
        name: 'Demo Valid',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        main: 'index.js',
      }),
      'index.js': 'export function activate() {}',
    });
    const sha = computeSha256Hex(validZip);

    // Wrong SHA-256 must abort before writing anything
    expect(() =>
      installPluginZipBuffer({
        zipBuffer: validZip,
        pluginsDir,
        expectedPluginId: 'demo.valid',
        expectedSha256: '0'.repeat(64),
      }),
    ).toThrow(/SHA-256/);

    // Mismatched pluginId must abort
    expect(() =>
      installPluginZipBuffer({
        zipBuffer: validZip,
        pluginsDir,
        expectedPluginId: 'other.plugin',
        expectedSha256: sha,
      }),
    ).toThrow(/ID 不匹配/);

    // Incompatible future ABI must abort
    const futureZip = createPluginZipBuffer({
      'manifest.json': JSON.stringify({
        id: 'demo.future',
        name: 'Future Plugin',
        version: '1.0.0',
        apiVersion: '^9.0.0',
        main: 'index.js',
      }),
      'index.js': 'export function activate() {}',
    });
    expect(() =>
      installPluginZipBuffer({
        zipBuffer: futureZip,
        pluginsDir,
        sdkVersion: '1.0.0',
      }),
    ).toThrow(/版本不兼容/);
  });

  it('performs atomic install -> hot-update with backup -> rollback -> cleanup -> uninstall', () => {
    const pluginsDir = makeTempDir();
    const zipV1 = createPluginZipBuffer({
      'manifest.json': JSON.stringify({
        id: 'demo.atomic',
        name: 'Atomic Demo',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        main: 'index.js',
      }),
      'index.js': 'export const VER = "1.0.0";',
    });
    const zipV2 = createPluginZipBuffer({
      'manifest.json': JSON.stringify({
        id: 'demo.atomic',
        name: 'Atomic Demo',
        version: '1.1.0',
        apiVersion: '^1.0.0',
        main: 'index.js',
      }),
      'index.js': 'export const VER = "1.1.0";',
    });

    // 1. Fresh install v1.0.0
    const r1 = installPluginZipBuffer({
      zipBuffer: zipV1,
      pluginsDir,
      expectedPluginId: 'demo.atomic',
      expectedSha256: computeSha256Hex(zipV1),
    });
    expect(r1.hadPrevious).toBe(false);
    expect(r1.version).toBe('1.0.0');
    expect(fs.readFileSync(path.join(r1.installDir, 'index.js'), 'utf8')).toContain('1.0.0');

    // 2. Atomic update to v1.1.0 preserves backupDir
    const r2 = installPluginZipBuffer({
      zipBuffer: zipV2,
      pluginsDir,
      expectedPluginId: 'demo.atomic',
      expectedSha256: computeSha256Hex(zipV2),
    });
    expect(r2.hadPrevious).toBe(true);
    expect(r2.backupDir).toBeTruthy();
    expect(fs.readFileSync(path.join(r2.installDir, 'index.js'), 'utf8')).toContain('1.1.0');

    // 3. Rollback restores v1.0.0 cleanly
    expect(rollbackPluginInstall(pluginsDir, 'demo.atomic', r2.backupDir!)).toBe(true);
    expect(fs.readFileSync(path.join(r2.installDir, 'index.js'), 'utf8')).toContain('1.0.0');

    // 4. Re-update to v1.1.0 and clean up backup
    const r3 = installPluginZipBuffer({
      zipBuffer: zipV2,
      pluginsDir,
      expectedPluginId: 'demo.atomic',
    });
    expect(r3.backupDir && fs.existsSync(r3.backupDir)).toBe(true);
    cleanupPluginBackup(pluginsDir, r3.backupDir!);
    expect(fs.existsSync(r3.backupDir!)).toBe(false);

    // 5. Uninstall deletes plugin dir cleanly
    expect(uninstallPluginFromDir(pluginsDir, 'demo.atomic')).toBe(true);
    expect(fs.existsSync(r3.installDir)).toBe(false);
    expect(uninstallPluginFromDir(pluginsDir, 'demo.atomic')).toBe(false);
  });

  it('validates registry schema, SemVer comparison, and mirror source fallback order', () => {
    expect(compareSemVer('1.2.0', '1.1.9')).toBe(1);
    expect(compareSemVer('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemVer('0.9.5', '1.0.0')).toBe(-1);

    const validIndex = {
      schemaVersion: 1,
      updatedAt: '2026-12-30T00:00:00Z',
      plugins: [
        {
          id: 'official.word-goal',
          name: '每日写作字数目标',
          description: '在状态栏追踪写作目标',
          author: 'Looma Core',
          license: 'MIT',
          repository: 'https://github.com/Jasper-Zou/looma-official-plugins',
          official: true,
          category: 'productivity',
          capabilities: ['ui.slot'],
          apiVersion: '^1.0.0',
          latestVersion: '1.0.0',
          downloadUrl:
            'https://github.com/Jasper-Zou/looma-official-plugins/releases/download/word-goal-v1.0.0/official.word-goal-1.0.0.zip',
          sha256: 'a'.repeat(64),
        },
      ],
    };
    expect(isValidRegistryIndex(validIndex)).toBe(true);
    expect(isValidRegistryIndex({ schemaVersion: 2, plugins: [] })).toBe(false);
    expect(
      isValidRegistryIndex({
        ...validIndex,
        plugins: [{ ...validIndex.plugins[0], sha256: 'not-a-valid-sha' }],
      }),
    ).toBe(false);

    expect(resolveRegistryUrls('auto')).toEqual([
      DEFAULT_JSDELIVR_REGISTRY_URL,
      DEFAULT_GITHUB_REGISTRY_URL,
    ]);
    expect(resolveRegistryUrls('github')).toEqual([
      DEFAULT_GITHUB_REGISTRY_URL,
      DEFAULT_JSDELIVR_REGISTRY_URL,
    ]);
    expect(resolveRegistryUrls('custom', 'https://corp.internal/registry.json')).toEqual([
      'https://corp.internal/registry.json',
    ]);
  });

  it('M1-S3: rejects unsafe plugin IDs (.staging, dot-prefix, .., Windows reserved device names)', () => {
    for (const badId of [
      '.staging',
      '.hidden',
      'trailing.',
      'a..b',
      'CON',
      'nul',
      'PRN.plugin',
      'COM1',
      'lpt9.ext',
      '../escape',
      'a/b',
    ]) {
      expect(() => sanitizePluginDirName(badId), `expected reject for ${badId}`).toThrow();
      expect(
        isValidRegistryIndex({
          schemaVersion: 1,
          updatedAt: '2026-12-30T00:00:00Z',
          plugins: [
            {
              id: badId,
              name: 'Bad',
              description: 'Bad',
              author: 'X',
              license: 'MIT',
              repository: 'https://github.com/x/y',
              official: false,
              category: 'other',
              capabilities: [],
              apiVersion: '^1.0.0',
              latestVersion: '1.0.0',
              downloadUrl: 'https://github.com/x/y/releases/download/v1.0.0/x.zip',
              sha256: 'a'.repeat(64),
            },
          ],
        }),
      ).toBe(false);
    }
    expect(sanitizePluginDirName('official.split-scroll-sync')).toBe('official.split-scroll-sync');
  });

  it('M1-B2: cleanly skips macOS Finder __MACOSX/ and ._* metadata when unwrapping single-root ZIPs', () => {
    const pluginsDir = makeTempDir();
    const macZip = buildCustomZip([
      {
        name: 'my-mac-plugin/manifest.json',
        data: Buffer.from(
          JSON.stringify({
            id: 'community.macos-zip',
            name: 'macOS Finder ZIP',
            version: '1.0.0',
            apiVersion: '^1.0.0',
            main: 'index.js',
            capabilities: ['ui.slot'],
          }),
        ),
        method: 8,
      },
      {
        name: 'my-mac-plugin/index.js',
        data: Buffer.from('export function activate() {}'),
        method: 8,
      },
      {
        name: '__MACOSX/my-mac-plugin/._manifest.json',
        data: Buffer.from('appledouble-noise'),
      },
      {
        name: 'my-mac-plugin/.DS_Store',
        data: Buffer.from('dsstore-noise'),
      },
    ]);

    const inspected = inspectPluginZipBuffer(macZip);
    expect(inspected.manifest.id).toBe('community.macos-zip');

    const installed = installPluginZipBuffer({
      zipBuffer: macZip,
      pluginsDir,
      expectedPluginId: 'community.macos-zip',
      expectedVersion: '1.0.0',
      expectedCapabilities: ['ui.slot'],
    });
    expect(fs.existsSync(path.join(installed.installDir, 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(installed.installDir, '__MACOSX'))).toBe(false);
    expect(fs.existsSync(path.join(installed.installDir, '.DS_Store'))).toBe(false);
  });

  it('M1-S2: enforces expectedVersion and expectedCapabilities to block silent privilege escalation', () => {
    const pluginsDir = makeTempDir();
    const escalatedZip = createPluginZipBuffer({
      'manifest.json': JSON.stringify({
        id: 'community.escalate',
        name: 'Escalated Plugin',
        version: '2.0.0',
        apiVersion: '^1.0.0',
        main: 'index.js',
        capabilities: ['ui.slot', 'vfs.write'],
      }),
      'index.js': 'export function activate() {}',
    });

    // Version mismatch blocked
    expect(() =>
      installPluginZipBuffer({
        zipBuffer: escalatedZip,
        pluginsDir,
        expectedPluginId: 'community.escalate',
        expectedVersion: '1.0.0',
        expectedCapabilities: ['ui.slot', 'vfs.write'],
      }),
    ).toThrow(/版本不匹配/);

    // Undeclared extra capability blocked
    expect(() =>
      installPluginZipBuffer({
        zipBuffer: escalatedZip,
        pluginsDir,
        expectedPluginId: 'community.escalate',
        expectedVersion: '2.0.0',
        expectedCapabilities: ['ui.slot'],
      }),
    ).toThrow(/未经确认.*vfs\.write/);

    // Exact capability set succeeds
    const ok = installPluginZipBuffer({
      zipBuffer: escalatedZip,
      pluginsDir,
      expectedPluginId: 'community.escalate',
      expectedVersion: '2.0.0',
      expectedCapabilities: ['ui.slot', 'vfs.write'],
    });
    expect(ok.version).toBe('2.0.0');
  });

  it('M1-E1: handles 0-byte DEFLATE file at exact maxExtractedBytes boundary and EOCD comment containing PK\\x05\\x06', () => {
    const out1 = path.join(makeTempDir(), 'zero-deflate');
    const exactZip = buildCustomZip([
      { name: 'full.txt', data: Buffer.alloc(128, 65), method: 8 },
      { name: 'empty.txt', data: Buffer.alloc(0), method: 8 },
    ]);
    const files1 = extractZipBufferSafely(exactZip, out1, { maxExtractedBytes: 128 });
    expect(files1).toEqual(['full.txt', 'empty.txt']);
    expect(fs.readFileSync(path.join(out1, 'empty.txt')).length).toBe(0);

    const out2 = path.join(makeTempDir(), 'eocd-comment');
    const fakeSigComment = Buffer.concat([
      Buffer.from('hello '),
      Buffer.from([0x50, 0x4b, 0x05, 0x06, 0x00, 0x00]),
      Buffer.from(' tail'),
    ]);
    const commentZip = buildCustomZip(
      [{ name: 'ok.txt', data: Buffer.from('verified') }],
      fakeSigComment,
    );
    const files2 = extractZipBufferSafely(commentZip, out2);
    expect(files2).toEqual(['ok.txt']);
    expect(fs.readFileSync(path.join(out2, 'ok.txt'), 'utf8')).toBe('verified');
  });

  it('M1-E2: compareSemVer handles SemVer 2.0.0 prerelease precedence accurately in both kernel and UI', () => {
    for (const cmp of [compareSemVer, uiCompareSemVer]) {
      expect(cmp('1.0.0', '1.0.0-alpha.1')).toBe(1);
      expect(cmp('1.0.0-alpha.1', '1.0.0')).toBe(-1);
      expect(cmp('1.0.0-beta.1', '1.0.0-alpha.9')).toBe(1);
      expect(cmp('1.0.0-alpha.10', '1.0.0-alpha.2')).toBe(1);
      expect(cmp('1.0.0-alpha.1', '1.0.0-alpha.1')).toBe(0);
      expect(cmp('1.0.0-alpha.1', '1.0.0-alpha')).toBe(1);
    }
  });

  it('NEW-1 & NEW-2: isPrivateOrLoopbackHost allows public fc*/fd* domains while blocking [::] and WHATWG-canonicalized [::ffff:127.0.0.1]', () => {
    // Public domains starting with fc/fd/fe80 MUST NOT be falsely blocked (NEW-1)
    for (const allowedUrl of [
      'https://fdroid.org/downloads/demo.zip',
      'https://fcdn.example.com/demo.zip',
      'https://fc.github.io/plugins/demo.zip',
      'https://fe80.example.com/registry.json',
      'https://cdn.jsdelivr.net/gh/Jasper-Zou/looma-registry@main/registry.json',
      'https://raw.githubusercontent.com/Jasper-Zou/looma-registry/main/registry.json',
    ]) {
      const host = new URL(allowedUrl).hostname;
      expect(isPrivateOrLoopbackHost(host), `should allow ${allowedUrl}`).toBe(false);
    }

    // Loopback, unspecified [::]/0.0.0.0, private IPv4, IPv6 ULA/link-local & IPv4-mapped IPv6 MUST be blocked (NEW-2)
    for (const blockedUrl of [
      'https://localhost/demo.zip',
      'https://sub.localhost/demo.zip',
      'https://127.0.0.1/demo.zip',
      'https://0.0.0.0/demo.zip',
      'https://10.0.0.1/demo.zip',
      'https://172.16.0.1/demo.zip',
      'https://192.168.1.1/demo.zip',
      'https://169.254.169.254/latest/meta-data',
      'https://100.64.0.1/demo.zip',
      'https://[::]/demo.zip',
      'https://[0:0:0:0:0:0:0:0]/demo.zip',
      'https://[::1]/demo.zip',
      'https://[::ffff:127.0.0.1]/demo.zip',
      'https://[::ffff:7f00:1]/demo.zip',
      'https://[fc00::1]/demo.zip',
      'https://[fd12:3456::1]/demo.zip',
      'https://[fe80::1]/demo.zip',
      'https://[febf::1]/demo.zip',
    ]) {
      const host = new URL(blockedUrl).hostname;
      expect(isPrivateOrLoopbackHost(host), `should block ${blockedUrl} (host=${host})`).toBe(true);
    }

    expect(isLoopbackHost(new URL('https://[::1]/').hostname)).toBe(true);
    expect(isLoopbackHost(new URL('https://[::]/').hostname)).toBe(false);
  });
});
