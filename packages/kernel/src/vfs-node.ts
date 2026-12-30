import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  applyLineEnding,
  assertSafeRegexPattern,
  detectLineEnding,
  isBinaryBuffer,
  normalizeLineEndings,
  replacePathPrefixSafe,
  stripBom,
  toDisposable,
  type Disposable,
  type IVfsService,
  type LineEnding,
  type PortableModeInfo,
  type VfsExternalChangeEvent,
  type VfsFilePayload,
  type VfsScanOptions,
  type VfsScanResult,
  type VfsSearchHit,
  type VfsTreeNode,
} from '@looma/plugin-sdk';

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const SELF_WRITE_WINDOW_MS = 1600;
const SELF_WRITE_PRUNE_MS = 60_000;
const WATCH_DEBOUNCE_MS = 220;
const MAX_SCAN_DEPTH = 6;
const MAX_SCAN_NODES = 2000;

const IGNORED_DIRS = new Set([
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  'dist',
  'build',
  'out',
  'release',
  '__pycache__',
  '.venv',
  'UserData',
]);

const TEXT_EXT_RE = /\.(md|markdown|mdown|mkd|mkdn|mdx|txt|draw\.svg)$/i;

interface WatchedEntry {
  readonly filePath: string;
  watcher: fs.FSWatcher;
  mtime: number;
  refCount: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface NodeVfsOptions {
  readonly appDir: string;
  readonly systemUserDataDir: string;
  /** Pre-detected portable mode info from host main process to avoid duplicate write probes (B-15). */
  readonly portableInfo?: PortableModeInfo;
  /** Platform trash handler (e.g. Electron `shell.trashItem`). Falls back to recursive remove if omitted in tests. */
  readonly trashHandler?: (targetPath: string) => Promise<void>;
  readonly selfWriteWindowMs?: number;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function safeRenameWithExdevFallback(src: string, dest: string): Promise<void> {
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EXDEV') {
      await fsp.cp(src, dest, { recursive: true, force: false, errorOnExist: true });
      await fsp.rm(src, { recursive: true, force: true });
      return;
    }
    throw err;
  }
}

/**
 * MarkPad Invariant #19:
 * Detect dual-mode Portable vs Installed paths at startup.
 * Portable mode activates if `portable` marker file OR `UserData/` folder exists next to the executable
 * AND the target UserData path is writable; otherwise falls back cleanly to system standard userData.
 */
export function detectPortableMode(appDir: string, systemUserDataDir: string): PortableModeInfo {
  const absAppDir = path.resolve(appDir);
  const markerPath = path.join(absAppDir, 'portable');
  const portableDataDir = path.join(absAppDir, 'UserData');

  const hasMarker = fs.existsSync(markerPath);
  const hasUserDataDir =
    fs.existsSync(portableDataDir) && fs.statSync(portableDataDir).isDirectory();

  if (!hasMarker && !hasUserDataDir) {
    return {
      isPortable: false,
      appDir: absAppDir,
      userDataDir: path.resolve(systemUserDataDir),
      reason: 'system-default',
    };
  }

  try {
    fs.mkdirSync(portableDataDir, { recursive: true });
    // Real write probe is reliable under Windows ACLs where fs.accessSync(W_OK) can false-positive
    const probeFile = path.join(portableDataDir, `.looma-write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probeFile, 'ok', 'utf8');
    fs.unlinkSync(probeFile);
    return {
      isPortable: true,
      appDir: absAppDir,
      userDataDir: portableDataDir,
      reason: hasMarker ? 'marker-file' : 'userdata-dir',
    };
  } catch {
    return {
      isPortable: false,
      appDir: absAppDir,
      userDataDir: path.resolve(systemUserDataDir),
      reason: 'readonly-fallback',
    };
  }
}

/**
 * Cross-Platform Node VFS Service implementing MarkPad Invariants #3, #14–#19:
 * - Fully non-blocking async `fs.promises` I/O across read/write/scan/search/rename/move
 * - Preserves original CRLF / LF line endings & strips UTF-8 BOM
 * - Blocks files > 32 MB and binary NUL-byte files
 * - Releases all subtree `fs.watch` handles BEFORE rename / move / trash (eliminates Windows EBUSY)
 * - Reference-counted watchers + bounded self-write suppression window (1.6s)
 * - Prevents moving folders into themselves or descendants, with EXDEV cross-device fallback
 */
export class NodeVfsService implements IVfsService {
  private readonly watched = new Map<string, WatchedEntry>();
  private readonly selfWriteTimes = new Map<string, number>();
  private readonly externalListeners = new Set<(event: VfsExternalChangeEvent) => void>();
  private readonly portableInfo: PortableModeInfo;
  private readonly selfWriteWindowMs: number;
  private readonly trashHandler: (targetPath: string) => Promise<void>;

  constructor(options: NodeVfsOptions) {
    this.portableInfo =
      options.portableInfo ?? detectPortableMode(options.appDir, options.systemUserDataDir);
    this.selfWriteWindowMs = options.selfWriteWindowMs ?? SELF_WRITE_WINDOW_MS;
    this.trashHandler =
      options.trashHandler ??
      (async (targetPath: string) => {
        await fsp.rm(targetPath, { recursive: true, force: true });
      });
  }

  getPortableInfo(): PortableModeInfo {
    return this.portableInfo;
  }

  async readFile(filePath: string): Promise<VfsFilePayload> {
    const abs = path.resolve(filePath);
    const stat = await fsp.stat(abs);
    if (!stat.isFile()) {
      throw new Error(`Not a file: ${abs}`);
    }
    if (stat.size > MAX_FILE_BYTES) {
      throw new Error('文件超过 32 MB，暂不支持以文本打开');
    }
    const buf = await fsp.readFile(abs);
    if (isBinaryBuffer(buf)) {
      throw new Error('检测到二进制文件，暂不支持以文本打开');
    }
    const raw = stripBom(buf.toString('utf8'));
    const eol = detectLineEnding(raw);
    return {
      path: abs,
      content: normalizeLineEndings(raw),
      eol,
      mtime: stat.mtimeMs,
      dir: path.dirname(abs),
    };
  }

  async writeFile(
    filePath: string,
    content: string,
    eol: LineEnding,
  ): Promise<{ path: string; mtime: number }> {
    const abs = path.resolve(filePath);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    this.markSelfWrite(abs);
    await fsp.writeFile(abs, applyLineEnding(content, eol), 'utf8');
    const stat = await fsp.stat(abs);
    const mtime = stat.mtimeMs;
    const rec = this.watched.get(this.normKey(abs));
    if (rec) rec.mtime = mtime;
    return { path: abs, mtime };
  }

  async createFileInDir(
    dir: string,
    name?: string,
    content = '',
    eol: LineEnding = 'LF',
  ): Promise<VfsFilePayload & { name: string }> {
    const absDir = path.resolve(dir);
    let dirStat: fs.Stats;
    try {
      dirStat = await fsp.stat(absDir);
    } catch {
      throw new Error('目标文件夹不存在');
    }
    if (!dirStat.isDirectory()) {
      throw new Error('目标文件夹不存在');
    }

    let targetPath: string;
    const trimmed = (name ?? '').trim();
    if (trimmed) {
      let clean = trimmed.replace(/[\\/:*?"<>|]/g, '_');
      if (!path.extname(clean)) clean += '.md';
      targetPath = path.join(absDir, clean);
      if (await pathExists(targetPath)) {
        throw new Error(`文件「${clean}」已存在`);
      }
    } else {
      let cand = path.join(absDir, '未命名.md');
      let idx = 2;
      while (await pathExists(cand)) {
        cand = path.join(absDir, `未命名 ${idx++}.md`);
      }
      targetPath = cand;
    }

    this.markSelfWrite(targetPath);
    await fsp.writeFile(targetPath, applyLineEnding(content, eol), 'utf8');
    const stat = await fsp.stat(targetPath);
    return {
      path: targetPath,
      name: path.basename(targetPath),
      dir: absDir,
      content: normalizeLineEndings(content),
      eol,
      mtime: stat.mtimeMs,
    };
  }

  async createFolder(
    dir: string,
    name?: string,
  ): Promise<{ path: string; name: string; dir: string }> {
    const absDir = path.resolve(dir);
    let dirStat: fs.Stats;
    try {
      dirStat = await fsp.stat(absDir);
    } catch {
      throw new Error('父文件夹不存在');
    }
    if (!dirStat.isDirectory()) {
      throw new Error('父文件夹不存在');
    }

    let targetPath: string;
    const trimmed = (name ?? '').trim();
    if (trimmed) {
      const clean = trimmed.replace(/[\\/:*?"<>|]/g, '_');
      if (!clean || clean === '.' || clean === '..') {
        throw new Error('文件夹名称无效');
      }
      targetPath = path.join(absDir, clean);
      if (await pathExists(targetPath)) {
        throw new Error(`「${clean}」已存在`);
      }
    } else {
      let cand = path.join(absDir, '新建文件夹');
      let idx = 2;
      while (await pathExists(cand)) {
        cand = path.join(absDir, `新建文件夹 ${idx++}`);
      }
      targetPath = cand;
    }

    await fsp.mkdir(targetPath, { recursive: false });
    return { path: targetPath, name: path.basename(targetPath), dir: absDir };
  }

  async rename(
    oldPath: string,
    newName: string,
  ): Promise<{
    isDir: boolean;
    oldPath: string;
    newPath: string;
    name: string;
    unchanged?: boolean;
  }> {
    const absOld = path.resolve(oldPath);
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(absOld);
    } catch {
      throw new Error('原路径不存在');
    }
    const isDir = stat.isDirectory();

    let clean = newName.trim().replace(/[\\/:*?"<>|]/g, '_');
    if (!clean || clean === '.' || clean === '..') throw new Error('名称无效');
    if (!isDir && !path.extname(clean)) clean += path.extname(absOld) || '.md';

    const dir = path.dirname(absOld);
    const absNew = path.join(dir, clean);
    const sameKey = this.normKey(absOld) === this.normKey(absNew);
    if (sameKey && path.basename(absOld) === clean) {
      return {
        isDir,
        oldPath: absOld,
        newPath: absOld,
        name: path.basename(absOld),
        unchanged: true,
      };
    }
    if (!sameKey && (await pathExists(absNew))) {
      throw new Error(`「${clean}」已存在`);
    }

    // MarkPad Invariant #14: release all subtree watchers BEFORE rename
    const released = this.releaseWatchersUnder(absOld);
    this.markSelfWrite(absOld);
    this.markSelfWrite(absNew);
    await safeRenameWithExdevFallback(absOld, absNew);

    for (const watchedPath of released) {
      const nextPath = replacePathPrefixSafe(watchedPath, absOld, absNew, isDir);
      this.markSelfWrite(nextPath);
      this.watchFile(nextPath);
    }

    return {
      isDir,
      oldPath: absOld,
      newPath: absNew,
      name: path.basename(absNew),
    };
  }

  async move(
    srcPath: string,
    destDir: string,
  ): Promise<{
    isDir: boolean;
    oldPath: string;
    newPath: string;
    name: string;
    unchanged?: boolean;
  }> {
    const absSrc = path.resolve(srcPath);
    const absDest = path.resolve(destDir);
    let srcStat: fs.Stats;
    try {
      srcStat = await fsp.stat(absSrc);
    } catch {
      throw new Error('源项目不存在');
    }
    let destStat: fs.Stats;
    try {
      destStat = await fsp.stat(absDest);
    } catch {
      throw new Error('目标文件夹不存在');
    }
    if (!destStat.isDirectory()) {
      throw new Error('目标文件夹不存在');
    }

    const isDir = srcStat.isDirectory();
    const name = path.basename(absSrc);
    const absNew = path.join(absDest, name);

    if (this.normKey(path.dirname(absSrc)) === this.normKey(absDest)) {
      return { isDir, oldPath: absSrc, newPath: absSrc, name, unchanged: true };
    }

    if (isDir) {
      const srcKey = this.normKey(absSrc);
      const destKey = this.normKey(absDest);
      if (destKey === srcKey || destKey.startsWith(srcKey + path.sep)) {
        throw new Error('不能将文件夹移动到自身或其子文件夹中');
      }
    }

    if (await pathExists(absNew)) {
      throw new Error(`目标文件夹中已存在「${name}」`);
    }

    // MarkPad Invariant #14: release all subtree watchers BEFORE move
    const released = this.releaseWatchersUnder(absSrc);
    this.markSelfWrite(absSrc);
    this.markSelfWrite(absNew);
    await safeRenameWithExdevFallback(absSrc, absNew);

    for (const watchedPath of released) {
      const nextPath = replacePathPrefixSafe(watchedPath, absSrc, absNew, isDir);
      this.markSelfWrite(nextPath);
      this.watchFile(nextPath);
    }

    return { isDir, oldPath: absSrc, newPath: absNew, name };
  }

  async trash(targetPath: string): Promise<{ isDir: boolean; path: string }> {
    const abs = path.resolve(targetPath);
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(abs);
    } catch {
      throw new Error('目标不存在');
    }
    const isDir = stat.isDirectory();
    this.releaseWatchersUnder(abs);
    this.markSelfWrite(abs);
    await this.trashHandler(abs);
    return { isDir, path: abs };
  }

  async scanDirectory(dir: string, options?: VfsScanOptions): Promise<VfsScanResult> {
    const absDir = path.resolve(dir);
    let dirStat: fs.Stats;
    try {
      dirStat = await fsp.stat(absDir);
    } catch {
      throw new Error('文件夹不存在');
    }
    if (!dirStat.isDirectory()) {
      throw new Error('文件夹不存在');
    }

    const extraExts = (options?.extraExtensions ?? [])
      .map((ext) => ext.trim().toLowerCase())
      .filter((ext) => ext.length > 0 && ext !== '*')
      .map((ext) => (ext.startsWith('.') ? ext : `.${ext}`));

    const matchesAllowedFile = (fileName: string): boolean => {
      if (TEXT_EXT_RE.test(fileName)) return true;
      if (extraExts.length === 0) return false;
      const lower = fileName.toLowerCase();
      return extraExts.some((ext) => lower.endsWith(ext));
    };

    const counter = { n: 0 };
    const cmp = (a: VfsTreeNode, b: VfsTreeNode): number => {
      const stemA = a.type === 'file' ? path.basename(a.name, path.extname(a.name)) : a.name;
      const stemB = b.type === 'file' ? path.basename(b.name, path.extname(b.name)) : b.name;
      const stemDiff = stemA.localeCompare(stemB, 'zh-CN', {
        numeric: true,
        sensitivity: 'base',
      });
      return stemDiff !== 0
        ? stemDiff
        : a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
    };

    const scan = async (cur: string, depth: number): Promise<VfsTreeNode[]> => {
      if (depth > MAX_SCAN_DEPTH || counter.n > MAX_SCAN_NODES) return [];
      let entries: fs.Dirent[];
      try {
        entries = await fsp.readdir(cur, { withFileTypes: true });
      } catch {
        return [];
      }

      const dirs: VfsTreeNode[] = [];
      const files: VfsTreeNode[] = [];

      for (const ent of entries) {
        if (counter.n > MAX_SCAN_NODES) break;
        if (ent.name.startsWith('.') && ent.name !== '.github') continue;
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) {
          if (IGNORED_DIRS.has(ent.name)) continue;
          counter.n++;
          dirs.push({
            type: 'dir',
            name: ent.name,
            path: full,
            children: await scan(full, depth + 1),
          });
        } else if (ent.isFile() && matchesAllowedFile(ent.name)) {
          counter.n++;
          let mtime: number | undefined;
          try {
            mtime = (await fsp.stat(full)).mtimeMs;
          } catch {
            mtime = undefined;
          }
          files.push({ type: 'file', name: ent.name, path: full, mtime });
        }
      }

      dirs.sort(cmp);
      files.sort(cmp);
      return [...dirs, ...files];
    };

    const children = await scan(absDir, 0);
    return {
      dir: absDir,
      name: path.basename(absDir) || absDir,
      children,
      truncated: counter.n > MAX_SCAN_NODES,
    };
  }

  async searchInDirectory(
    dir: string,
    query: string,
    options?: { caseSensitive?: boolean; regex?: boolean; maxHits?: number },
  ): Promise<ReadonlyArray<VfsSearchHit>> {
    const absDir = path.resolve(dir);
    if (!query || !(await pathExists(absDir))) return [];

    const flags = options?.caseSensitive ? 'g' : 'gi';
    if (options?.regex) assertSafeRegexPattern(query);
    const re = options?.regex
      ? new RegExp(query, flags)
      : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    const maxHits = options?.maxHits ?? 300;
    const deadline = Date.now() + 2500;
    const hits: VfsSearchHit[] = [];

    const walk = async (cur: string, depth: number): Promise<void> => {
      if (depth > MAX_SCAN_DEPTH || hits.length >= maxHits || Date.now() > deadline) return;
      let entries: fs.Dirent[];
      try {
        entries = await fsp.readdir(cur, { withFileTypes: true });
      } catch {
        return;
      }

      for (const ent of entries) {
        if (hits.length >= maxHits) break;
        if (ent.name.startsWith('.') && ent.name !== '.github') continue;
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) {
          if (!IGNORED_DIRS.has(ent.name)) await walk(full, depth + 1);
        } else if (ent.isFile() && TEXT_EXT_RE.test(ent.name)) {
          try {
            const stat = await fsp.stat(full);
            if (stat.size > 4 * 1024 * 1024) continue;
            const buf = await fsp.readFile(full);
            if (isBinaryBuffer(buf)) continue;
            const lines = normalizeLineEndings(stripBom(buf.toString('utf8'))).split('\n');
            for (let i = 0; i < lines.length && hits.length < maxHits; i++) {
              const line = lines[i] ?? '';
              re.lastIndex = 0;
              let m: RegExpExecArray | null;
              while ((m = re.exec(line)) !== null && hits.length < maxHits) {
                if (m[0].length === 0) {
                  re.lastIndex++;
                  continue;
                }
                hits.push({
                  path: full,
                  name: ent.name,
                  line: i + 1,
                  column: m.index + 1,
                  preview: line.trim().slice(0, 160),
                });
              }
            }
          } catch {
            // Skip unreadable files
          }
        }
      }
    };

    await walk(absDir, 0);
    return hits;
  }

  watchFile(filePath: string): Disposable {
    const abs = path.resolve(filePath);
    const key = this.normKey(abs);
    const existing = this.watched.get(key);
    if (existing) {
      existing.refCount++;
    } else {
      let mtime = 0;
      try {
        mtime = fs.statSync(abs).mtimeMs;
      } catch {
        return toDisposable(() => {});
      }

      try {
        const watcher = fs.watch(abs, { persistent: false }, () => {
          const rec = this.watched.get(key);
          if (!rec) return;
          if (rec.timer) clearTimeout(rec.timer);
          rec.timer = setTimeout(() => {
            void (async () => {
              const lastSelf = this.selfWriteTimes.get(key) ?? 0;
              if (Date.now() - lastSelf < this.selfWriteWindowMs) {
                try {
                  rec.mtime = (await fsp.stat(abs)).mtimeMs;
                } catch {
                  // ignore
                }
                return;
              }
              try {
                const st = await fsp.stat(abs);
                if (Math.abs(st.mtimeMs - rec.mtime) < 2) return;
                rec.mtime = st.mtimeMs;
                this.emitExternal({ path: abs, kind: 'changed', mtime: st.mtimeMs });
              } catch (err) {
                if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
                  this.emitExternal({ path: abs, kind: 'deleted' });
                }
              }
            })();
          }, WATCH_DEBOUNCE_MS);
        });

        watcher.on('error', () => this.forceCloseWatcher(key));
        this.watched.set(key, { filePath: abs, watcher, mtime, refCount: 1, timer: null });
      } catch {
        // Ignore watch errors on unsupported filesystems
      }
    }

    let disposed = false;
    return toDisposable(() => {
      if (disposed) return;
      disposed = true;
      this.unwatchFile(abs);
    });
  }

  unwatchFile(filePath: string): void {
    const key = this.normKey(path.resolve(filePath));
    const rec = this.watched.get(key);
    if (!rec) return;
    rec.refCount--;
    if (rec.refCount > 0) return;
    this.forceCloseWatcher(key);
  }

  releaseWatchersUnder(targetPath: string): ReadonlyArray<string> {
    const abs = path.resolve(targetPath);
    const key = this.normKey(abs);
    const prefix = key.endsWith(path.sep) ? key : key + path.sep;
    const released: string[] = [];

    for (const [k, rec] of Array.from(this.watched.entries())) {
      if (k === key || k.startsWith(prefix)) {
        released.push(rec.filePath);
        this.forceCloseWatcher(k);
      }
    }
    return released;
  }

  clearAllWatchers(): void {
    for (const key of Array.from(this.watched.keys())) {
      this.forceCloseWatcher(key);
    }
  }

  onExternalChange(listener: (event: VfsExternalChangeEvent) => void): Disposable {
    this.externalListeners.add(listener);
    return toDisposable(() => this.externalListeners.delete(listener));
  }

  private forceCloseWatcher(key: string): void {
    const rec = this.watched.get(key);
    if (!rec) return;
    if (rec.timer) clearTimeout(rec.timer);
    try {
      rec.watcher.close();
    } catch {
      // ignore
    }
    this.watched.delete(key);
  }

  private markSelfWrite(filePath: string): void {
    const now = Date.now();
    this.selfWriteTimes.set(this.normKey(path.resolve(filePath)), now);
    // Periodically prune stale entries so selfWriteTimes never grows unbounded
    if (this.selfWriteTimes.size > 128) {
      for (const [k, ts] of this.selfWriteTimes.entries()) {
        if (now - ts > SELF_WRITE_PRUNE_MS) this.selfWriteTimes.delete(k);
      }
    }
  }

  private normKey(p: string): string {
    return process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p;
  }

  private emitExternal(event: VfsExternalChangeEvent): void {
    for (const fn of [...this.externalListeners]) fn(event);
  }
}
