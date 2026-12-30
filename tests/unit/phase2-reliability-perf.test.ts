import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createKernel } from '@looma/kernel';
import { NodeVfsService } from '@looma/kernel/node';
import { WorkbenchShellToken } from '@looma/plugin-sdk';
import * as builtinThemeSystem from '../../plugins/builtin-theme-system/src/index.tsx';
import * as builtinSessionGuard from '../../plugins/builtin-session-guard/src/index.tsx';

describe('Phase 2 Performance, Async VFS & P1 Reliability Verification', () => {
  it('B-05: Direct PluginManager.activate() detects circular dependencies without stack overflow', async () => {
    const kernel = createKernel();
    kernel.plugins.registerPlugin(
      {
        id: 'cycle.a',
        name: 'Cycle A',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        kind: 'external',
        main: 'index.js',
        dependencies: ['cycle.b'],
      },
      { activate() {} },
    );
    kernel.plugins.registerPlugin(
      {
        id: 'cycle.b',
        name: 'Cycle B',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        kind: 'external',
        main: 'index.js',
        dependencies: ['cycle.a'],
      },
      { activate() {} },
    );

    const ok = await kernel.plugins.activate('cycle.a');
    expect(ok).toBe(false);
    expect(kernel.plugins.getPluginInfo('cycle.a')?.status).toBe('faulted');
    expect(kernel.plugins.getPluginInfo('cycle.b')?.status).toBe('faulted');
  });

  it('B-10: EventBus isolates throwing onBefore listeners so subsequent listeners & app:before-close still run', async () => {
    const kernel = createKernel();
    let secondBeforeRan = false;
    let afterRan = false;

    kernel.events.onBefore(
      'app:before-close',
      () => {
        throw new Error('Faulty plugin before-close boom');
      },
      { pluginId: 'bad.plugin', priority: 10 },
    );
    kernel.events.onBefore(
      'app:before-close',
      () => {
        secondBeforeRan = true;
      },
      { pluginId: 'good.plugin', priority: 0 },
    );
    kernel.events.onAfter('app:before-close', () => {
      afterRan = true;
    });

    const result = await kernel.events.emit('app:before-close', {});
    expect(result.canceled).toBe(false);
    expect(secondBeforeRan).toBe(true);
    expect(afterRan).toBe(true);
    expect(result.afterErrors.length).toBe(1);
    expect(result.afterErrors[0]?.pluginId).toBe('bad.plugin');
  });

  it('B-08: Re-activating a previously crashed shell plugin automatically clears its ShellHost fault', async () => {
    const kernel = createKernel();
    kernel.services.register(
      WorkbenchShellToken,
      { id: 'default', displayName: 'Default', render: () => null },
      { pluginId: 'builtin.workbench-shell', priority: 0 },
    );
    kernel.plugins.registerPlugin(
      {
        id: 'ext.custom-shell',
        name: 'Custom Shell',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        kind: 'external',
        main: 'index.js',
        capabilities: ['ui.shell'],
      },
      {
        activate(ctx) {
          ctx.subscriptions.add(
            ctx.services.register(
              WorkbenchShellToken,
              { id: 'custom', displayName: 'Custom', render: () => null },
              { pluginId: ctx.manifest.id, priority: 100 },
            ),
          );
        },
      },
    );

    await kernel.plugins.activate('ext.custom-shell');
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('custom');

    kernel.shellHost.reportShellCrash('ext.custom-shell', new Error('Simulated crash'));
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('default');

    // Simulate reload / re-activation after fixing the shell plugin
    await kernel.plugins.deactivate('ext.custom-shell');
    await kernel.plugins.activate('ext.custom-shell');
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('custom');
  });

  it('B-04: builtin-theme-system preserves saved external activeThemeId and auto-applies when external plugin registers later', async () => {
    const persistedConfig: Record<string, Record<string, unknown>> = {
      'builtin.theme-system': { activeThemeId: 'community.forest.dark' },
    };
    const kernel = createKernel({
      configAdapter: {
        load: () => persistedConfig,
        save: (next) => {
          Object.assign(persistedConfig, next);
        },
      },
    });
    kernel.plugins.registerPlugin(builtinThemeSystem.manifest, builtinThemeSystem.plugin);
    await kernel.plugins.activateAll();

    // Temporarily falls back visually, but MUST NOT clobber persisted external theme choice!
    expect(kernel.styles.getActiveThemeId()).toBe('obsidian-indigo.light');
    expect(kernel.configStore.forPlugin('builtin.theme-system').get('activeThemeId')).toBe(
      'community.forest.dark',
    );

    // Later, external theme plugin loads and registers `community.forest.dark`
    kernel.styles.registerThemePreset(
      {
        id: 'community.forest.dark',
        paletteId: 'forest',
        mode: 'dark',
        name: 'Forest Dark',
        tokens: { '--looma-bg-canvas': '#111815' },
      },
      'community.forest',
    );
    expect(kernel.styles.getActiveThemeId()).toBe('community.forest.dark');
  });

  it('B-07 & Perf: SessionGuard skips redundant lastSession writes during repeated edits to the same doc', async () => {
    let configSaveCount = 0;
    const kernel = createKernel({
      configAdapter: {
        load: () => ({}),
        save: () => {
          configSaveCount++;
        },
      },
    });
    kernel.plugins.registerPlugin(builtinSessionGuard.manifest, builtinSessionGuard.plugin);
    await kernel.plugins.activateAll();

    const doc = kernel.documents.openDocument({
      filePath: '/notes/a.md',
      name: 'a.md',
      content: 'hello',
      activate: true,
    });
    const savesAfterOpen = configSaveCount;

    // Simulate 10 keystrokes in the same document
    for (let i = 0; i < 10; i++) {
      kernel.documents.applyTransaction({
        docId: doc.id,
        changes: [{ from: doc.content.length + i, to: doc.content.length + i, insert: 'x' }],
        origin: 'input',
      });
    }
    expect(configSaveCount).toBe(savesAfterOpen);
  });

  it('Perf: DocumentService caps undoStack to 100 entries to prevent unbounded memory growth', () => {
    const kernel = createKernel();
    const doc = kernel.documents.createUntitled('big.md', '');
    for (let i = 0; i < 130; i++) {
      kernel.documents.applyTransaction({
        docId: doc.id,
        changes: [{ from: i, to: i, insert: 'a' }],
        origin: 'test',
      });
    }
    let undoSteps = 0;
    while (kernel.documents.undo(doc.id)) {
      undoSteps++;
    }
    expect(undoSteps).toBe(100);
  });

  it('Async VFS: scanDirectory populates file mtime and watchFile uses reference counting', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-vfs-p2-'));
    try {
      const vfs = new NodeVfsService({ appDir: tmp, systemUserDataDir: tmp });
      const created = await vfs.createFileInDir(tmp, 'note.md', '# Hello\n');
      const scan = await vfs.scanDirectory(tmp);
      const node = scan.children.find((c) => c.name === 'note.md');
      expect(node?.mtime).toBeTypeOf('number');
      expect(Math.abs((node?.mtime ?? 0) - created.mtime)).toBeLessThan(100);

      // Reference counting: disposing 1 of 2 watchers keeps watcher active until 2nd disposes
      const sub1 = vfs.watchFile(created.path);
      const sub2 = vfs.watchFile(created.path);
      sub1.dispose();
      const stillWatched = vfs.releaseWatchersUnder(tmp);
      expect(stillWatched).toContain(created.path);
      sub2.dispose();
      vfs.clearAllWatchers();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
