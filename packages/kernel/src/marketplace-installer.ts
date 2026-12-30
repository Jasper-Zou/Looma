import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  LOOMA_SDK_API_VERSION,
  type MarketplaceInstallResult,
  type MarketplacePluginEntry,
  type MarketplaceRegistryIndex,
  type PluginCapability,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { isApiVersionCompatible } from './plugin-manager.ts';

export const MARKETPLACE_MAX_ZIP_BYTES = 20 * 1024 * 1024; // 20 MB
export const MARKETPLACE_MAX_EXTRACTED_BYTES = 20 * 1024 * 1024; // 20 MB
export const MARKETPLACE_MAX_ZIP_ENTRIES = 500;

// Standard IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function computeCrc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function computeSha256Hex(buf: Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
}

export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === '127.0.0.1' || h === 'localhost' || h.endsWith('.localhost')) {
    return true;
  }
  return h.includes(':') && /^[0:]+:0*1$/.test(h);
}

/**
 * Returns true if `hostname` is loopback, unspecified (`0.0.0.0` / `::`), private IPv4 (RFC 1918 /
 * CGNAT / link-local), or non-global IPv6 (`fe80::/10`, `fc00::/7`, IPv4-mapped `::ffff:*`).
 * Strictly gates IPv6 prefix checks behind `h.includes(':')` so legitimate public domains like
 * `fdroid.org` or `fcdn.example.com` are never falsely blocked (NEW-1 & NEW-2).
 */
export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (isLoopbackHost(h) || h === '0.0.0.0') {
    return true;
  }
  if (h.includes(':')) {
    if (
      /^[0:]+$/.test(h) ||
      h.startsWith('::ffff:') ||
      /^0*(?::0*){4}:ffff:/.test(h) ||
      /^fe[89ab][0-9a-f]:/.test(h) ||
      /^f[cd][0-9a-f]{2}:/.test(h)
    ) {
      return true;
    }
    return false;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!ipv4) return false;
  const a = Number(ipv4[1]);
  const b = Number(ipv4[2]);
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

const VALID_PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/i;
const WIN_RESERVED_DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/**
 * Strictly validate and normalize a plugin directory name (M1-S3):
 * rejects `.staging`, dot-prefixed/suffixed IDs, `..`, invalid chars, and Windows reserved device names.
 */
export function sanitizePluginDirName(pluginId: string): string {
  const clean = typeof pluginId === 'string' ? pluginId.trim() : '';
  if (
    !clean ||
    !VALID_PLUGIN_ID_RE.test(clean) ||
    clean.includes('..') ||
    clean.toLowerCase() === '.staging' ||
    WIN_RESERVED_DEVICE_RE.test(clean)
  ) {
    throw new Error(`Invalid or unsafe plugin id: "${pluginId}"`);
  }
  return clean;
}

/**
 * Compare two SemVer 2.0.0 strings including prerelease identifiers (M1-E2):
 * e.g. `1.0.0 > 1.0.0-alpha.1`, `1.0.0-beta.2 > 1.0.0-beta.1`, `1.0.0-alpha.10 > 1.0.0-alpha.2`.
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemVer(a: string, b: string): number {
  const parse = (
    v: string,
  ): {
    readonly nums: [number, number, number];
    readonly pre: ReadonlyArray<string>;
  } => {
    const clean = v.trim().replace(/^v/i, '').split('+')[0] ?? '';
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(clean);
    if (!m) return { nums: [0, 0, 0], pre: [] };
    return {
      nums: [Number(m[1]), Number(m[2]), Number(m[3])],
      pre: m[4] ? m[4].split('.') : [],
    };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i]! !== pb.nums[i]!) return pa.nums[i]! > pb.nums[i]! ? 1 : -1;
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const maxLen = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < maxLen; i++) {
    const segA = pa.pre[i];
    const segB = pb.pre[i];
    if (segA === undefined) return -1;
    if (segB === undefined) return 1;
    if (segA === segB) continue;
    const numA = /^\d+$/.test(segA);
    const numB = /^\d+$/.test(segB);
    if (numA && numB) return Number(segA) > Number(segB) ? 1 : -1;
    if (numA !== numB) return numA ? -1 : 1;
    return segA > segB ? 1 : -1;
  }
  return 0;
}

export function isValidRegistryIndex(raw: unknown): raw is MarketplaceRegistryIndex {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<MarketplaceRegistryIndex>;
  if (obj.schemaVersion !== 1 || !Array.isArray(obj.plugins)) return false;
  const stamp = obj.updatedAt ?? obj.generatedAt;
  if (typeof stamp !== 'string' || Number.isNaN(Date.parse(stamp))) return false;
  return obj.plugins.every((item) => {
    if (!item || typeof item !== 'object') return false;
    const p = item as Partial<MarketplacePluginEntry>;
    if (typeof p.id !== 'string') return false;
    try {
      sanitizePluginDirName(p.id);
    } catch {
      return false;
    }
    return (
      typeof p.name === 'string' &&
      p.name.trim().length > 0 &&
      typeof p.latestVersion === 'string' &&
      typeof p.downloadUrl === 'string' &&
      typeof p.sha256 === 'string' &&
      /^[0-9a-fA-F]{64}$/.test(p.sha256) &&
      Array.isArray(p.capabilities)
    );
  });
}

/**
 * Build a standard ZIP archive buffer (STORE method 0) from an in-memory map of relative paths -> contents.
 * Useful for testing, offline plugin packaging, and release automation with zero third-party deps.
 */
export function createPluginZipBuffer(
  files: Readonly<Record<string, string | Uint8Array>>,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  let count = 0;

  for (const [rawName, rawData] of Object.entries(files)) {
    const name = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf =
      typeof rawData === 'string' ? Buffer.from(rawData, 'utf8') : Buffer.from(rawData);
    const crc = computeCrc32(dataBuf);

    // Local file header (30 bytes)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 flag
    lfh.writeUInt16LE(0, 8); // STORE
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localParts.push(lfh, nameBuf, dataBuf);

    // Central directory header (46 bytes)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(0, 10); // STORE
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);
    centralParts.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + dataBuf.length;
    count++;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

interface ParsedZipEntry {
  readonly rawName: string;
  readonly isDir: boolean;
  readonly data: Buffer;
}

function validateRelativeZipEntryPath(entryPath: string): string {
  if (!entryPath || entryPath.includes('\0')) {
    throw new Error('Blocked malformed ZIP entry containing NUL byte');
  }
  const normalized = entryPath.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Blocked absolute ZIP entry path (Zip-Slip): "${entryPath}"`);
  }
  const parts = normalized.split('/').filter((seg) => seg.length > 0);
  for (const seg of parts) {
    if (seg === '.' || seg === '..') {
      throw new Error(`Blocked path-traversal ZIP entry (Zip-Slip): "${entryPath}"`);
    }
  }
  return parts.join('/');
}

function isIgnoredArchiveNoise(relPath: string): boolean {
  const parts = relPath.split('/');
  if (parts[0] === '__MACOSX') return true;
  const base = parts[parts.length - 1] ?? '';
  return base === '.DS_Store' || base === 'Thumbs.db' || base.startsWith('._');
}

function parseZipEntriesSafely(
  zipBuf: Buffer,
  limits?: {
    readonly maxExtractedBytes?: number;
    readonly maxEntries?: number;
  },
): ReadonlyArray<{ readonly relPath: string; readonly data: Buffer }> {
  if (zipBuf.length < 22) {
    throw new Error('Invalid ZIP archive: file too small');
  }
  if (zipBuf.length > MARKETPLACE_MAX_ZIP_BYTES) {
    throw new Error(`ZIP archive exceeds maximum size of ${MARKETPLACE_MAX_ZIP_BYTES} bytes`);
  }

  const maxExtracted = limits?.maxExtractedBytes ?? MARKETPLACE_MAX_EXTRACTED_BYTES;
  const maxEntries = limits?.maxEntries ?? MARKETPLACE_MAX_ZIP_ENTRIES;

  // Locate End-of-Central-Directory record (0x06054b50) with strict comment-length verification (M1-E1)
  const minPos = Math.max(0, zipBuf.length - 65557);
  let eocdPos = -1;
  for (let i = zipBuf.length - 22; i >= minPos; i--) {
    if (
      zipBuf.readUInt32LE(i) === 0x06054b50 &&
      zipBuf.readUInt16LE(i + 20) === zipBuf.length - (i + 22)
    ) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error('Invalid ZIP archive: missing End-of-Central-Directory header');
  }

  const entryCount = zipBuf.readUInt16LE(eocdPos + 10);
  const cdSize = zipBuf.readUInt32LE(eocdPos + 12);
  const cdOffset = zipBuf.readUInt32LE(eocdPos + 16);

  if (entryCount === 0) {
    throw new Error('ZIP archive is empty');
  }
  if (entryCount > maxEntries) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${maxEntries})`);
  }
  if (cdOffset + cdSize > zipBuf.length) {
    throw new Error('Invalid ZIP archive: central directory out of bounds');
  }

  const parsedEntries: ParsedZipEntry[] = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > zipBuf.length || zipBuf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: corrupted central directory header');
    }
    const method = zipBuf.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuf.readUInt32LE(cursor + 16);
    const compSize = zipBuf.readUInt32LE(cursor + 20);
    const uncompSize = zipBuf.readUInt32LE(cursor + 24);
    const nameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const externalAttrs = zipBuf.readUInt32LE(cursor + 38);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);

    const rawName = zipBuf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    // Block POSIX symbolic links stored inside ZIP archives
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error(`Blocked symlink entry inside ZIP archive: "${rawName}"`);
    }

    const isDir = rawName.endsWith('/') || rawName.endsWith('\\');
    const cleanRel = validateRelativeZipEntryPath(rawName);
    if (!cleanRel || isIgnoredArchiveNoise(cleanRel)) continue;
    if (isDir) {
      parsedEntries.push({ rawName: cleanRel, isDir: true, data: Buffer.alloc(0) });
      continue;
    }

    if (totalUncompressed + uncompSize > maxExtracted) {
      throw new Error(`ZIP archive exceeds maximum uncompressed limit (${maxExtracted} bytes)`);
    }

    if (
      localHeaderOffset + 30 > zipBuf.length ||
      zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error(`Invalid ZIP archive: corrupted local file header for "${cleanRel}"`);
    }
    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zipBuf.length) {
      throw new Error(`Invalid ZIP archive: truncated entry "${cleanRel}"`);
    }

    const compressed = zipBuf.subarray(dataStart, dataEnd);
    const remaining = maxExtracted - totalUncompressed;
    let output: Buffer;
    if (method === 0) {
      output = Buffer.from(compressed);
    } else if (method === 8) {
      // M1-E1: Node zlib rejects maxOutputLength === 0; allow >= 1 then enforce output.length <= remaining
      output = zlib.inflateRawSync(compressed, { maxOutputLength: Math.max(1, remaining) });
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${cleanRel}"`);
    }

    if (output.length > remaining) {
      throw new Error(`ZIP archive exceeds maximum uncompressed limit (${maxExtracted} bytes)`);
    }
    const actualCrc = computeCrc32(output);
    if (actualCrc !== expectedCrc) {
      throw new Error(`CRC-32 mismatch for ZIP entry "${cleanRel}"`);
    }

    totalUncompressed += output.length;
    parsedEntries.push({ rawName: cleanRel, isDir: false, data: output });
  }

  // Auto-unwrap single top-level directory (M1-B2: __MACOSX noise already filtered)
  const fileEntries = parsedEntries.filter((e) => !e.isDir);
  let stripPrefix = '';
  if (fileEntries.length > 0 && !fileEntries.some((e) => e.rawName === 'manifest.json')) {
    const firstSeg = fileEntries[0]!.rawName.split('/')[0];
    if (
      firstSeg &&
      fileEntries.every((e) => e.rawName.startsWith(`${firstSeg}/`)) &&
      fileEntries.some((e) => e.rawName === `${firstSeg}/manifest.json`)
    ) {
      stripPrefix = `${firstSeg}/`;
    }
  }

  const normalized: Array<{ readonly relPath: string; readonly data: Buffer }> = [];
  for (const entry of fileEntries) {
    const rel = stripPrefix ? entry.rawName.slice(stripPrefix.length) : entry.rawName;
    if (!rel) continue;
    const safeRel = validateRelativeZipEntryPath(rel);
    if (isIgnoredArchiveNoise(safeRel)) continue;
    normalized.push({ relPath: safeRel, data: entry.data });
  }
  return normalized;
}

/**
 * Pure zero-dependency ZIP parser & extractor with strict Zip-Slip, symlink, CRC-32,
 * entry-count, uncompressed-byte bomb protection, and macOS `__MACOSX` filtering.
 */
export function extractZipBufferSafely(
  zipBuf: Buffer,
  destDir: string,
  limits?: {
    readonly maxExtractedBytes?: number;
    readonly maxEntries?: number;
  },
): ReadonlyArray<string> {
  const entries = parseZipEntriesSafely(zipBuf, limits);
  fs.mkdirSync(destDir, { recursive: true });
  const realDest = fs.realpathSync(destDir);
  const writtenFiles: string[] = [];

  for (const entry of entries) {
    const outPath = path.resolve(realDest, entry.relPath);
    const checkRel = path.relative(realDest, outPath);
    if (!checkRel || checkRel.startsWith('..') || path.isAbsolute(checkRel)) {
      throw new Error(`Blocked ZIP output escape: "${entry.relPath}"`);
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, entry.data);
    writtenFiles.push(entry.relPath);
  }

  return writtenFiles;
}

/**
 * Inspect a plugin `.zip` entirely in memory (zero disk writes) so the UI can present authentic
 * manifest metadata & capabilities for user consent BEFORE extraction (M1-S2).
 */
export function inspectPluginZipBuffer(
  zipBuffer: Buffer,
  sdkVersion: string = LOOMA_SDK_API_VERSION,
): { readonly manifest: PluginManifest; readonly sha256: string; readonly sizeBytes: number } {
  const entries = parseZipEntriesSafely(zipBuffer);
  const fileMap = new Map(entries.map((e) => [e.relPath, e.data]));
  const manifestBuf = fileMap.get('manifest.json');
  if (!manifestBuf) {
    throw new Error('插件包根目录缺少 manifest.json');
  }
  const rawManifest = JSON.parse(manifestBuf.toString('utf8')) as Partial<PluginManifest>;
  if (!rawManifest.id || !rawManifest.name || !rawManifest.version || !rawManifest.main) {
    throw new Error('插件 manifest.json 缺少必填字段 (id / name / version / main)');
  }
  sanitizePluginDirName(rawManifest.id);

  const normMain = validateRelativeZipEntryPath(rawManifest.main);
  if (!fileMap.has(normMain)) {
    throw new Error(`插件入口文件无效或不存在：${rawManifest.main}`);
  }
  if (rawManifest.styles) {
    const normStyle = validateRelativeZipEntryPath(rawManifest.styles);
    if (!fileMap.has(normStyle)) {
      throw new Error(`插件样式文件无效或不存在：${rawManifest.styles}`);
    }
  }
  const apiVersion = rawManifest.engines?.looma ?? rawManifest.apiVersion ?? '^1.0.0';
  if (!isApiVersionCompatible(apiVersion, sdkVersion)) {
    throw new Error(
      `插件版本不兼容当前 Looma SDK (${sdkVersion})，需要 apiVersion "${apiVersion}"`,
    );
  }

  const normalizedManifest: PluginManifest = {
    ...(rawManifest as PluginManifest),
    apiVersion,
    kind: 'external',
    capabilities: Array.isArray(rawManifest.capabilities) ? rawManifest.capabilities : [],
  };
  return {
    manifest: normalizedManifest,
    sha256: computeSha256Hex(zipBuffer),
    sizeBytes: zipBuffer.length,
  };
}

function isRealPathInsideDir(parentDir: string, childPath: string): boolean {
  try {
    const realParent = fs.realpathSync(parentDir);
    const realChild = fs.realpathSync(childPath);
    const rel = path.relative(realParent, realChild);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

export interface InstallPluginZipOptions {
  readonly zipBuffer: Buffer;
  readonly pluginsDir: string;
  readonly expectedPluginId?: string;
  readonly expectedSha256?: string;
  readonly expectedVersion?: string;
  readonly expectedCapabilities?: ReadonlyArray<PluginCapability>;
  readonly sdkVersion?: string;
}

/**
 * Verify SHA-256, extract safely into staging, validate manifest, version, capabilities, & SemVer ABI,
 * and atomically swap into `<pluginsDir>/<pluginId>/` (keeping a backup for rollback on update).
 */
export function installPluginZipBuffer(options: InstallPluginZipOptions): MarketplaceInstallResult {
  const {
    zipBuffer,
    pluginsDir,
    expectedPluginId,
    expectedSha256,
    expectedVersion,
    expectedCapabilities,
  } = options;
  const sdkVersion = options.sdkVersion ?? LOOMA_SDK_API_VERSION;

  if (expectedSha256) {
    const actualSha = computeSha256Hex(zipBuffer);
    if (actualSha !== expectedSha256.trim().toLowerCase()) {
      throw new Error(
        `SHA-256 校验失败：期望 ${expectedSha256.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…`,
      );
    }
  }

  fs.mkdirSync(pluginsDir, { recursive: true });
  const stagingRoot = path.join(pluginsDir, '.staging');
  fs.mkdirSync(stagingRoot, { recursive: true });
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const stageDir = path.join(stagingRoot, `extract-${stamp}`);

  try {
    extractZipBufferSafely(zipBuffer, stageDir);

    const manifestPath = path.join(stageDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error('插件包根目录缺少 manifest.json');
    }
    const rawManifest = JSON.parse(
      fs.readFileSync(manifestPath, 'utf8'),
    ) as Partial<PluginManifest>;
    if (!rawManifest.id || !rawManifest.name || !rawManifest.version || !rawManifest.main) {
      throw new Error('插件 manifest.json 缺少必填字段 (id / name / version / main)');
    }
    const safeDirName = sanitizePluginDirName(rawManifest.id);
    if (expectedPluginId && rawManifest.id !== expectedPluginId) {
      throw new Error(
        `插件 ID 不匹配：索引声称 "${expectedPluginId}"，压缩包内为 "${rawManifest.id}"`,
      );
    }
    if (expectedVersion && rawManifest.version !== expectedVersion) {
      throw new Error(
        `插件版本不匹配：预期 "${expectedVersion}"，压缩包内为 "${rawManifest.version}"`,
      );
    }
    const declaredCaps = Array.isArray(rawManifest.capabilities) ? rawManifest.capabilities : [];
    if (expectedCapabilities) {
      const allowedCaps = new Set<string>(expectedCapabilities);
      for (const cap of declaredCaps) {
        if (!allowedCaps.has(cap)) {
          throw new Error(
            `插件权限超出确认范围：压缩包内 manifest.json 声明了未经确认的权限 "${cap}"`,
          );
        }
      }
    }

    const entryPath = path.resolve(stageDir, rawManifest.main);
    if (!isRealPathInsideDir(stageDir, entryPath) || !fs.statSync(entryPath).isFile()) {
      throw new Error(`插件入口文件无效或不存在：${rawManifest.main}`);
    }
    if (rawManifest.styles) {
      const stylePath = path.resolve(stageDir, rawManifest.styles);
      if (!isRealPathInsideDir(stageDir, stylePath) || !fs.statSync(stylePath).isFile()) {
        throw new Error(`插件样式文件无效或不存在：${rawManifest.styles}`);
      }
    }

    const apiVersion = rawManifest.engines?.looma ?? rawManifest.apiVersion ?? '^1.0.0';
    if (!isApiVersionCompatible(apiVersion, sdkVersion)) {
      throw new Error(
        `插件版本不兼容当前 Looma SDK (${sdkVersion})，需要 apiVersion "${apiVersion}"`,
      );
    }

    const normalizedManifest: PluginManifest = {
      ...(rawManifest as PluginManifest),
      apiVersion,
      kind: 'external',
      capabilities: declaredCaps,
    };

    const finalDir = path.join(pluginsDir, safeDirName);
    let backupDir: string | undefined;
    let hadPrevious = false;

    if (fs.existsSync(finalDir)) {
      hadPrevious = true;
      backupDir = path.join(stagingRoot, `backup-${safeDirName}-${stamp}`);
      fs.renameSync(finalDir, backupDir);
    }

    try {
      fs.renameSync(stageDir, finalDir);
    } catch (swapErr) {
      if (backupDir && fs.existsSync(backupDir) && !fs.existsSync(finalDir)) {
        fs.renameSync(backupDir, finalDir);
      }
      throw swapErr;
    }

    return {
      pluginId: normalizedManifest.id,
      version: normalizedManifest.version,
      installDir: fs.realpathSync(finalDir),
      manifest: normalizedManifest,
      hadPrevious,
      backupDir,
    };
  } catch (err) {
    fs.rmSync(stageDir, { recursive: true, force: true });
    throw err;
  }
}

export function rollbackPluginInstall(
  pluginsDir: string,
  pluginId: string,
  backupDir: string,
): boolean {
  const stagingRoot = path.join(pluginsDir, '.staging');
  if (!isRealPathInsideDir(stagingRoot, backupDir)) {
    throw new Error('Blocked rollback from path outside plugins .staging directory');
  }
  const safeDirName = sanitizePluginDirName(pluginId);
  const finalDir = path.join(pluginsDir, safeDirName);
  fs.rmSync(finalDir, { recursive: true, force: true });
  fs.renameSync(backupDir, finalDir);
  return true;
}

export function cleanupPluginBackup(pluginsDir: string, backupDir: string): void {
  const stagingRoot = path.join(pluginsDir, '.staging');
  if (!isRealPathInsideDir(stagingRoot, backupDir)) return;
  fs.rmSync(backupDir, { recursive: true, force: true });
}

export function uninstallPluginFromDir(pluginsDir: string, pluginId: string): boolean {
  const safeDirName = sanitizePluginDirName(pluginId);
  const targetDir = path.join(pluginsDir, safeDirName);
  if (!fs.existsSync(targetDir)) return false;
  if (!isRealPathInsideDir(pluginsDir, targetDir)) {
    throw new Error('Blocked uninstall outside managed plugins directory');
  }
  fs.rmSync(targetDir, { recursive: true, force: true });
  return true;
}
