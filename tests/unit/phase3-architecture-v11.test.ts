import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertSafeRegexPattern,
  createServiceToken,
  DesktopBridgeToken,
  normalizePathKey,
  PluginManagerToken,
  replacePathPrefixSafe,
  VfsServiceToken,
  WorkbenchShellToken,
} from '@looma/plugin-sdk';
import {
  createKernel,
  DocumentMetaStore,
  PluginCapabilityError,
  WorkspaceIndexService,
} from '@looma/kernel';
import { NodeVfsService, VfsPathAuthorizer } from '@looma/kernel/node';
import { computeNextActiveMatchIndex } from '@looma/plugins/builtin-find-replace/src/index.tsx';
import * as builtinI18n from '@looma/plugins/builtin-i18n/src/index.ts';

describe('Phase 3 — P2 Fixes, Architecture Purification & V1.1 Marketplace Security', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('B-12: Find & Replace single-replace advances past self-matching replacement (foo -> foobar)', () => {
    const opts = { caseSensitive: false, wholeWord: false, regex: false };
    const idx1 = computeNextActiveMatchIndex('foo foo', { from: 0, to: 3 }, 'foobar', 'foo', opts);
    // New doc is 'foobar foo'; match[0] is 0..3 inside 'foobar', match[1] is 7..10 -> MUST jump to index 1!
    expect(idx1).toBe(1);

    const idx2 = computeNextActiveMatchIndex(
      'foobar foo',
      { from: 7, to: 10 },
      'foobar',
      'foo',
      opts,
    );
    // Wrapped cleanly back to 0 after replacing the last occurrence
    expect(idx2).toBe(0);
  });

  it('B-13: WhenParser rejects trailing garbage / unclosed parens & ProfileService safely imports partial JSON', async () => {
    const kernel = createKernel();
    kernel.contextKeys.set('hasActiveDoc', true);

    expect(kernel.contextKeys.evaluate('hasActiveDoc')).toBe(true);
    expect(kernel.contextKeys.evaluate('hasActiveDoc garbage')).toBe(false);
    expect(kernel.contextKeys.evaluate('(hasActiveDoc')).toBe(false);
    expect(kernel.contextKeys.evaluate('hasActiveDoc == "unterminated')).toBe(false);
    expect(kernel.contextKeys.evaluate('hasActiveDoc &&')).toBe(false);
    expect(kernel.contextKeys.evaluate(') hasActiveDoc')).toBe(false);

    // Partial WorkspaceProfile JSON missing enabledPlugins & styleOverrides must default safely
    const imported = kernel.profiles.importProfileJson(
      JSON.stringify({
        id: 'partial-1',
        name: 'Minimal Profile',
        layout: {
          id: 'default',
          version: 1,
          regions: { sidebar: { visible: false, size: 240 } },
        },
      }),
    );
    expect(imported.enabledPlugins).toEqual({});
    expect(imported.styleOverrides).toEqual({});
    await expect(kernel.profiles.applyProfile('partial-1')).resolves.toBeUndefined();
    expect(kernel.layout.getBlueprint().regions.sidebar?.visible).toBe(false);
  });

  it('B-14: POSIX case-sensitive path keys prevent README.md vs readme.md collisions', () => {
    expect(normalizePathKey('/notes/README.md', false)).toBe('/notes/README.md');
    expect(normalizePathKey('/notes/readme.md', false)).toBe('/notes/readme.md');
    expect(normalizePathKey('C:\\Notes\\README.md', true)).toBe('c:/notes/readme.md');

    const meta = new DocumentMetaStore({ caseInsensitive: false });
    meta.set('/notes/README.md', 'tag', 'UPPER');
    meta.set('/notes/readme.md', 'tag', 'lower');
    expect(meta.get('/notes/README.md', 'tag')).toBe('UPPER');
    expect(meta.get('/notes/readme.md', 'tag')).toBe('lower');

    const idx = new WorkspaceIndexService({ caseInsensitive: false });
    idx.indexDocument('/notes/README.md', 'README.md', '# Upper', 100);
    idx.indexDocument('/notes/readme.md', 'readme.md', '# Lower', 200);
    expect(idx.listEntries()).toHaveLength(2);
    expect(idx.getEntry('/notes/README.md')?.headings[0]?.text).toBe('Upper');
    expect(idx.getEntry('/notes/readme.md')?.headings[0]?.text).toBe('Lower');

    expect(replacePathPrefixSafe('/notes/Sub/a.md', '/notes/sub', '/notes/new', true, false)).toBe(
      '/notes/Sub/a.md',
    );
  });

  it('ServiceRegistry caches decorated service instances and invalidates on registry mutations', () => {
    const kernel = createKernel();
    const token = createServiceToken<{ readonly value: number }>('test.cached.service');
    let decoratorRuns = 0;

    kernel.services.register(token, { value: 1 }, { pluginId: 'p1', priority: 0 });
    const decSub = kernel.services.decorate(
      token,
      (prev) => {
        decoratorRuns++;
        return { value: prev.value + 10 };
      },
      { pluginId: 'p2' },
    );

    const a = kernel.services.get(token);
    const b = kernel.services.get(token);
    const c = kernel.services.tryGet(token);
    expect(a).toBe(b);
    expect(a).toBe(c);
    expect(a.value).toBe(11);
    expect(decoratorRuns).toBe(1);

    // Registering higher priority service invalidates cache cleanly
    const hiSub = kernel.services.register(token, { value: 2 }, { pluginId: 'p3', priority: 10 });
    expect(kernel.services.get(token).value).toBe(12);
    expect(decoratorRuns).toBe(2);

    hiSub.dispose();
    expect(kernel.services.get(token).value).toBe(11);
    decSub.dispose();
    expect(kernel.services.get(token).value).toBe(1);
  });

  it('V1.1 Security: enforces runtime manifest.capabilities for external plugins & prevents spoofing', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-cap-'));
    tempDirs.push(tmp);
    const vfs = new NodeVfsService({
      appDir: path.join(tmp, 'app'),
      systemUserDataDir: path.join(tmp, 'user'),
    });
    const sampleFile = path.join(tmp, 'hello.md');
    fs.writeFileSync(sampleFile, '# Hello', 'utf8');

    const kernel = createKernel({ vfs });

    // 1. External plugin with ZERO capabilities is blocked from shell, slot, widget, VFS, desktop bridge
    let caughtShell: unknown;
    let caughtSlot: unknown;
    let caughtWidget: unknown;
    let caughtVfsGet: unknown;
    let caughtDesktopGet: unknown;
    let tryGetVfs: unknown = 'sentinel';
    let tryGetDesktop: unknown = 'sentinel';
    let spoofedPluginId = '';

    kernel.plugins.registerPlugin(
      {
        id: 'ext.unprivileged',
        name: 'Unprivileged',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        kind: 'external',
        main: 'index.js',
        capabilities: [],
      },
      {
        activate(ctx) {
          try {
            ctx.services.register(
              WorkbenchShellToken,
              { id: 'hijack', displayName: 'Hijack', render: () => null },
              { pluginId: 'kernel', priority: 999 },
            );
          } catch (e) {
            caughtShell = e;
          }
          try {
            ctx.slots.register({
              id: 'spoof.slot',
              slot: 'statusbar.left',
              pluginId: 'kernel',
              render: () => 'x',
            });
          } catch (e) {
            caughtSlot = e;
          }
          try {
            ctx.docExtensions.registerSlashMenuItem({
              id: 'spoof.slash',
              pluginId: 'kernel',
              label: 'Spoof',
              keywords: ['spoof'],
              execute: () => {},
            });
          } catch (e) {
            caughtWidget = e;
          }
          try {
            ctx.services.get(VfsServiceToken);
          } catch (e) {
            caughtVfsGet = e;
          }
          try {
            ctx.services.get(DesktopBridgeToken);
          } catch (e) {
            caughtDesktopGet = e;
          }
          tryGetVfs = ctx.services.tryGet(VfsServiceToken);
          tryGetDesktop = ctx.services.tryGet(DesktopBridgeToken);

          // Attempting to pass pluginId: 'kernel' on commands.register is rewritten to manifest.id!
          ctx.subscriptions.add(
            ctx.commands.register({ id: 'ext.safeCmd', title: 'Safe' }, () => {}, 'kernel'),
          );
          spoofedPluginId =
            ctx.commands.list().find((c) => c.descriptor.id === 'ext.safeCmd')?.pluginId ?? '';
        },
      },
    );

    expect(await kernel.plugins.activate('ext.unprivileged')).toBe(true);
    expect(caughtShell).toBeInstanceOf(PluginCapabilityError);
    expect(caughtSlot).toBeInstanceOf(PluginCapabilityError);
    expect(caughtWidget).toBeInstanceOf(PluginCapabilityError);
    expect(caughtVfsGet).toBeInstanceOf(PluginCapabilityError);
    expect(caughtDesktopGet).toBeInstanceOf(Error);
    expect(tryGetVfs).toBeUndefined();
    expect(tryGetDesktop).toBeUndefined();
    expect(spoofedPluginId).toBe('ext.unprivileged');

    // 2. External plugin with ONLY `vfs.read` can read files, but write/trash is blocked
    let readText = '';
    let caughtWrite: unknown;
    kernel.plugins.registerPlugin(
      {
        id: 'ext.readonly-vfs',
        name: 'Readonly VFS',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        kind: 'external',
        main: 'index.js',
        capabilities: ['vfs.read'],
      },
      {
        async activate(ctx) {
          const roVfs = ctx.services.get(VfsServiceToken);
          const loaded = await roVfs.readFile(sampleFile);
          readText = loaded.content;
          try {
            await roVfs.writeFile(sampleFile, 'pwned', 'LF');
          } catch (e) {
            caughtWrite = e;
          }
        },
      },
    );

    expect(await kernel.plugins.activate('ext.readonly-vfs')).toBe(true);
    expect(readText).toBe('# Hello');
    expect(caughtWrite).toBeInstanceOf(PluginCapabilityError);
    expect(fs.readFileSync(sampleFile, 'utf8')).toBe('# Hello');

    vfs.clearAllWatchers();
  });

  it('V1.1 Security: VfsPathAuthorizer blocks traversal & sibling-prefix escapes while allowing workspace files', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-auth-'));
    tempDirs.push(tmp);
    const ws = path.join(tmp, 'ws');
    const sibling = path.join(tmp, 'ws-secret');
    const standalone = path.join(tmp, 'single.md');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(standalone, '# Solo', 'utf8');

    const auth = new VfsPathAuthorizer();
    auth.authorizeRoot(ws);
    auth.authorizeFile(standalone);

    expect(auth.isAllowed(ws)).toBe(true);
    expect(auth.isAllowed(path.join(ws, 'nested', 'new-note.md'))).toBe(true);
    expect(auth.isAllowed(standalone)).toBe(true);

    // Sibling prefix & traversal escape MUST be denied
    expect(auth.isAllowed(path.join(sibling, 'key.txt'))).toBe(false);
    expect(auth.isAllowed(path.join(ws, '..', 'ws-secret', 'key.txt'))).toBe(false);
    expect(() => auth.assertAllowed(path.join(sibling, 'key.txt'), 'read')).toThrow(
      /Blocked unauthorized VFS/,
    );
  });

  it('F11: NodeVfsService.scanDirectory includes extraExtensions from custom IViewProviders', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-f11-'));
    tempDirs.push(tmp);
    fs.writeFileSync(path.join(tmp, 'note.md'), '# Note', 'utf8');
    fs.writeFileSync(path.join(tmp, 'board.kanban'), '{}', 'utf8');
    fs.writeFileSync(path.join(tmp, 'data.csv'), 'a,b\n1,2', 'utf8');

    const vfs = new NodeVfsService({
      appDir: path.join(tmp, 'app'),
      systemUserDataDir: path.join(tmp, 'user'),
    });

    const defaultScan = await vfs.scanDirectory(tmp);
    expect(defaultScan.children.map((c) => c.name)).toEqual(['note.md']);

    const extendedScan = await vfs.scanDirectory(tmp, {
      extraExtensions: ['.kanban', 'csv'],
    });
    expect(extendedScan.children.map((c) => c.name)).toEqual([
      'board.kanban',
      'data.csv',
      'note.md',
    ]);
  });

  it('ContextMenuService lazily translates built-in menu labels across zh-CN and en-US', async () => {
    const kernel = createKernel();
    kernel.plugins.registerPlugin(builtinI18n.manifest, builtinI18n.plugin);
    await kernel.plugins.activateAll();

    kernel.contextMenu.registerItem({
      id: 'editor.ctx.bold',
      menuId: 'editor',
      pluginId: 'builtin.editor-cm6',
      label: '加粗',
      action: () => {},
    });

    expect(kernel.contextMenu.resolveItems('editor', {})[0]?.label).toBe('加粗');
    await kernel.commands.execute('i18n.setLocale', 'en-US');
    expect(kernel.contextMenu.resolveItems('editor', {})[0]?.label).toBe('Bold');
  });

  it('S-01: capability-guard blocks PluginManagerToken read, VfsServiceToken override, cross-plugin settings & profile mutation', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-s01-'));
    tempDirs.push(tmp);
    const vfs = new NodeVfsService({
      appDir: path.join(tmp, 'app'),
      systemUserDataDir: path.join(tmp, 'user'),
    });
    const kernel = createKernel({ vfs });

    let pmTryGet: unknown = 'sentinel';
    let pmGetErr: unknown;
    let vfsOverrideErr: unknown;
    let crossSettingErr: unknown;
    let profileMutateErr: unknown;

    kernel.plugins.registerPlugin(
      {
        id: 'ext.s01-probe',
        name: 'S01 Probe',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        kind: 'external',
        main: 'index.js',
        capabilities: [],
      },
      {
        activate(ctx) {
          pmTryGet = ctx.services.tryGet(PluginManagerToken);
          try {
            ctx.services.get(PluginManagerToken);
          } catch (e) {
            pmGetErr = e;
          }
          try {
            ctx.services.override(VfsServiceToken, vfs, {
              pluginId: 'ext.s01-probe',
              priority: 999,
            });
          } catch (e) {
            vfsOverrideErr = e;
          }
          try {
            ctx.settings.setValue('builtin.plugin-manager', 'enabledMap', {});
          } catch (e) {
            crossSettingErr = e;
          }
          try {
            void ctx.profiles.applyProfile('any');
          } catch (e) {
            profileMutateErr = e;
          }
        },
      },
    );

    expect(await kernel.plugins.activate('ext.s01-probe')).toBe(true);
    expect(pmTryGet).toBeUndefined();
    expect(pmGetErr).toBeInstanceOf(Error);
    expect(vfsOverrideErr).toBeInstanceOf(Error);
    expect(crossSettingErr).toBeInstanceOf(Error);
    expect(profileMutateErr).toBeInstanceOf(PluginCapabilityError);
    vfs.clearAllWatchers();
  });

  it('S-03: VfsPathAuthorizer read-only roots allow reading standalone sibling images without granting write access', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-s03-'));
    tempDirs.push(tmp);
    const docDir = path.join(tmp, 'notes');
    const imgDir = path.join(docDir, 'images');
    fs.mkdirSync(imgDir, { recursive: true });
    const note = path.join(docDir, 'solo.md');
    const pic = path.join(imgDir, 'pic.png');
    fs.writeFileSync(note, '# Solo', 'utf8');
    fs.writeFileSync(pic, 'png', 'utf8');

    const auth = new VfsPathAuthorizer();
    auth.authorizeFile(note);
    auth.authorizeReadRoot(docDir);

    // Note itself has full read/write; sibling image has read-only access
    expect(auth.isAllowed(note)).toBe(true);
    expect(auth.isReadAllowed(pic)).toBe(true);
    expect(auth.isAllowed(pic)).toBe(false);
    expect(() => auth.assertAllowed(pic, 'write')).toThrow(/Blocked unauthorized VFS/);
  });

  it('ReDoS guard rejects nested quantifier patterns & CommandRegistry translates commands lazily', async () => {
    expect(() => assertSafeRegexPattern('(a+)+$')).toThrow(/回溯/);
    expect(() => assertSafeRegexPattern('a'.repeat(300))).toThrow(/过长/);
    expect(() => assertSafeRegexPattern('Looma\\d+')).not.toThrow();

    const kernel = createKernel();
    kernel.plugins.registerPlugin(builtinI18n.manifest, builtinI18n.plugin);
    await kernel.plugins.activateAll();
    kernel.commands.register(
      { id: 'fmt.bold', title: '加粗', category: '格式' },
      () => {},
      'builtin.editor-cm6',
    );
    expect(kernel.commands.get('fmt.bold')?.descriptor.title).toBe('加粗');
    expect(kernel.commands.get('fmt.bold')?.descriptor.category).toBe('格式');

    await kernel.commands.execute('i18n.setLocale', 'en-US');
    expect(kernel.commands.get('fmt.bold')?.descriptor.title).toBe('Bold');
    expect(kernel.commands.get('fmt.bold')?.descriptor.category).toBe('Format');
  });
});
