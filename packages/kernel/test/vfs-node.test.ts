import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectPortableMode, NodeVfsService } from '@looma/kernel/node';

describe('NodeVfsService (MarkPad Invariants #3, #14–#19)', () => {
  let tmpRoot: string;
  let vfs: NodeVfsService;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-vfs-test-'));
    vfs = new NodeVfsService({
      appDir: path.join(tmpRoot, 'app'),
      systemUserDataDir: path.join(tmpRoot, 'sys-userdata'),
      selfWriteWindowMs: 400,
    });
  });

  afterEach(() => {
    vfs.clearAllWatchers();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('Invariant #3 & #17: preserves CRLF/LF roundtrip, strips BOM, and rejects binary files', async () => {
    const crlfPath = path.join(tmpRoot, 'win.md');
    fs.writeFileSync(crlfPath, '\ufeff# Title\r\nLine 2\r\n', 'utf8');

    const loaded = await vfs.readFile(crlfPath);
    expect(loaded.eol).toBe('CRLF');
    expect(loaded.content).toBe('# Title\nLine 2\n');

    await vfs.writeFile(crlfPath, '# Title\nUpdated\n', loaded.eol);
    expect(fs.readFileSync(crlfPath, 'utf8')).toBe('# Title\r\nUpdated\r\n');

    const binPath = path.join(tmpRoot, 'binary.dat');
    fs.writeFileSync(binPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    await expect(vfs.readFile(binPath)).rejects.toThrow(/二进制/);
  });

  it('Invariants #14, #15 & #18: releases subtree watchers before rename/move (no Windows EBUSY) and guards illegal moves', async () => {
    const ws = path.join(tmpRoot, 'workspace');
    fs.mkdirSync(ws, { recursive: true });

    const sub = await vfs.createFolder(ws, 'old-sub');
    const sibling = await vfs.createFolder(ws, 'old-sub2');
    const target = await vfs.createFolder(ws, 'archive');

    const noteA = await vfs.createFileInDir(sub.path, 'note-a', '# A');
    const noteSibling = await vfs.createFileInDir(sibling.path, 'note-b', '# B');

    // Attach active OS file watchers inside the directory we are about to rename and move
    vfs.watchFile(noteA.path);
    vfs.watchFile(noteSibling.path);

    // Rename parent folder while file inside is actively watched -> must NOT throw EBUSY!
    const renamed = await vfs.rename(sub.path, 'new-sub');
    expect(renamed.isDir).toBe(true);
    expect(fs.existsSync(path.join(renamed.newPath, 'note-a.md'))).toBe(true);
    expect(fs.existsSync(noteSibling.path)).toBe(true);

    // Moving folder into itself or child must be rejected
    await expect(vfs.move(renamed.newPath, renamed.newPath)).rejects.toThrow(/自身或其子文件夹/);

    // Moving watched folder into archive succeeds without EBUSY
    const moved = await vfs.move(renamed.newPath, target.path);
    expect(fs.existsSync(path.join(moved.newPath, 'note-a.md'))).toBe(true);

    // Trash releases watchers cleanly
    const trashed = await vfs.trash(moved.newPath);
    expect(trashed.isDir).toBe(true);
    expect(fs.existsSync(moved.newPath)).toBe(false);
  });

  it('Invariant #18: creates unique filenames without overwriting, scans ignoring noise dirs, and searches text', async () => {
    const ws = path.join(tmpRoot, 'ws-scan');
    fs.mkdirSync(path.join(ws, '.git'), { recursive: true });
    fs.mkdirSync(path.join(ws, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.git', 'HEAD.md'), '# ignored', 'utf8');
    fs.writeFileSync(path.join(ws, 'node_modules', 'pkg.md'), '# ignored', 'utf8');

    const f1 = await vfs.createFileInDir(ws);
    const f2 = await vfs.createFileInDir(ws);
    expect(f1.name).toBe('未命名.md');
    expect(f2.name).toBe('未命名 2.md');
    await expect(vfs.createFileInDir(ws, '未命名.md')).rejects.toThrow(/已存在/);

    await vfs.writeFile(f1.path, '# Looma Engine\nAll is Plugin architecture', 'LF');

    const tree = await vfs.scanDirectory(ws);
    expect(tree.children.map((n) => n.name)).toEqual(['未命名.md', '未命名 2.md']);

    const hits = await vfs.searchInDirectory(ws, 'Plugin');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(2);
    expect(hits[0]?.name).toBe('未命名.md');
  });

  it('Invariant #19: detects dual-mode Portable vs Installed correctly', () => {
    const appDir = path.join(tmpRoot, 'portable-check');
    const sysDir = path.join(tmpRoot, 'sys-default');
    fs.mkdirSync(appDir, { recursive: true });

    // 1. Neither marker nor UserData/ -> system default
    const defMode = detectPortableMode(appDir, sysDir);
    expect(defMode.isPortable).toBe(false);
    expect(defMode.reason).toBe('system-default');
    expect(defMode.userDataDir).toBe(path.resolve(sysDir));

    // 2. `portable` marker file -> portable mode (auto-creates UserData/)
    fs.writeFileSync(path.join(appDir, 'portable'), '', 'utf8');
    const markerMode = detectPortableMode(appDir, sysDir);
    expect(markerMode.isPortable).toBe(true);
    expect(markerMode.reason).toBe('marker-file');
    expect(markerMode.userDataDir).toBe(path.join(path.resolve(appDir), 'UserData'));

    // 3. `UserData/` folder alone (no marker file) -> portable mode
    fs.unlinkSync(path.join(appDir, 'portable'));
    const dirMode = detectPortableMode(appDir, sysDir);
    expect(dirMode.isPortable).toBe(true);
    expect(dirMode.reason).toBe('userdata-dir');
  });
});
