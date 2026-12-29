import { describe, expect, it } from 'vitest';
import { WorkbenchShellToken, type IWorkbenchShell } from '@looma/plugin-sdk';
import { createKernel } from '@looma/kernel';
import { BUILTIN_THEME_PRESETS } from '@looma/ui-kit';

describe('Plane A (ShellHost & Layout) + State Preservation Across Shell Switches', () => {
  it('switches shells without losing open documents, cursor position, or undo stack, and falls back on crash', () => {
    const kernel = createKernel();
    const notifications: string[] = [];
    kernel.notifications.onDidNotify((m) => notifications.push(m.message));

    const defaultShell: IWorkbenchShell = {
      id: 'shell.default',
      displayName: 'Default Shell',
      render: () => 'DEFAULT_UI',
    };
    const zenShell: IWorkbenchShell = {
      id: 'shell.zen',
      displayName: 'Zen Shell',
      render: () => 'ZEN_UI',
    };

    kernel.services.register(WorkbenchShellToken, defaultShell, {
      pluginId: 'builtin.workbench-shell',
      priority: 0,
    });

    // Open document, edit via transaction, move cursor
    const doc = kernel.documents.openDocument({
      filePath: 'D:/notes/demo.md',
      name: 'demo.md',
      content: '# Hello\nWorld',
    });
    kernel.docExtensions.dispatchTransaction({
      docId: doc.id,
      changes: [{ from: 7, to: 7, insert: ' Looma' }],
      selection: { anchor: 13 },
      origin: 'test',
    });
    expect(kernel.documents.getActiveDocument()?.content).toBe('# Hello Looma\nWorld');
    expect(kernel.documents.getActiveDocument()?.cursorOffset).toBe(13);

    // Activate higher-priority Zen shell -> takes over Plane A cleanly
    kernel.services.override(WorkbenchShellToken, zenShell, {
      pluginId: 'example.shell-zen',
      priority: 100,
    });
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('shell.zen');
    expect(kernel.contextKeys.get('shellId')).toBe('shell.zen');

    // Document, dirty state, cursor offset, and undo history survive intact!
    const afterSwap = kernel.documents.getActiveDocument();
    expect(afterSwap?.content).toBe('# Hello Looma\nWorld');
    expect(afterSwap?.dirty).toBe(true);
    expect(afterSwap?.cursorOffset).toBe(13);
    expect(kernel.documents.canUndo(doc.id)).toBe(true);

    // Simulate custom shell crash -> circuit breaker automatically falls back to default shell
    const crash = kernel.shellHost.reportShellCrash(
      'example.shell-zen',
      new Error('Zen render boom'),
    );
    expect(crash.fallbackShell?.id).toBe('shell.default');
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('shell.default');
    expect(kernel.shellHost.getFaultHistory()).toHaveLength(1);
    expect(notifications.some((m) => m.includes('example.shell-zen'))).toBe(true);

    // Clearing fault restores Zen shell
    kernel.shellHost.clearShellFault('example.shell-zen');
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('shell.zen');

    // Layout Blueprint JSON roundtrip
    kernel.layout.updateRegion('sidebar', { size: 300, visible: false });
    const exported = kernel.layout.exportBlueprint();
    kernel.layout.updateRegion('sidebar', { size: 220, visible: true });
    kernel.layout.importBlueprint(exported);
    expect(kernel.layout.getBlueprint().regions.sidebar?.size).toBe(300);
    expect(kernel.layout.getBlueprint().regions.sidebar?.visible).toBe(false);
  });
});

describe('F1 Five-Layer StyleTokenService + 18 Built-In Color Palettes', () => {
  it('loads all 18 presets and cascades defaults < theme < style-pack < user-override < scoped-css', () => {
    const kernel = createKernel();
    for (const preset of BUILTIN_THEME_PRESETS) {
      kernel.styles.registerThemePreset(preset, 'builtin.theme-system');
    }
    expect(kernel.styles.getThemePresets()).toHaveLength(18);

    // Switch to Nordic Teal Dark
    expect(kernel.styles.setActiveTheme('nordic-teal.dark')).toBe(true);
    expect(kernel.styles.getToken('--looma-bg-canvas')).toBe('#0D1314');
    expect(kernel.styles.getToken('--looma-accent')).toBe('#2DD4BF');

    // Layer 2 partial style-pack overrides typography & sidebar width without replacing theme colors
    const packSub = kernel.styles.registerTokenLayer(
      'pack.academic',
      'style-pack',
      {
        '--looma-font-size-editor': '17px',
        '--looma-sidebar-width': '290px',
      },
      'ext.academic-pack',
    );
    expect(kernel.styles.getToken('--looma-font-size-editor')).toBe('17px');
    expect(kernel.styles.getToken('--looma-sidebar-width')).toBe('290px');
    expect(kernel.styles.getToken('--looma-bg-canvas')).toBe('#0D1314');

    // Layer 3 user visual override beats style-pack & theme
    kernel.styles.setUserOverride('--looma-font-size-editor', '19px');
    expect(kernel.styles.getToken('--looma-font-size-editor')).toBe('19px');

    // Layer 4 scoped CSS auto-unloads when plugin disposes
    const cssSub = kernel.styles.registerScopedCss(
      'custom-border',
      '.looma-panel { border-radius: 14px; }',
      'ext.glass',
    );
    expect(kernel.styles.exportCssText()).toContain('--looma-font-size-editor: 19px;');
    expect(kernel.styles.exportCssText()).toContain('.looma-panel { border-radius: 14px; }');

    cssSub.dispose();
    expect(kernel.styles.getScopedStylesheets()).toHaveLength(0);

    // Disposing style-pack + resetting user overrides cleanly restores defaults
    packSub.dispose();
    kernel.styles.resetUserOverrides();
    expect(kernel.styles.getToken('--looma-font-size-editor')).toBe('16px');
    expect(kernel.styles.getToken('--looma-sidebar-width')).toBe('272px');
  });
});

describe('Plane C (DocExtensionBridge + F3 Overlap Arbitration + F5 MarkdownPipeline) & F7/F9/F10/F11', () => {
  it('arbitrates overlapping BlockWidgets & InlineWidgets deterministically by priority and supports undoable transactions', () => {
    const kernel = createKernel();

    kernel.docExtensions.registerBlockWidget({
      id: 'low-priority',
      pluginId: 'p.low',
      priority: 10,
      match: () => [{ from: 0, to: 20, rawText: ':::actions\n:::', data: {} }],
      render: () => null,
    });
    kernel.docExtensions.registerBlockWidget({
      id: 'high-priority',
      pluginId: 'p.high',
      priority: 50,
      match: () => [{ from: 0, to: 20, rawText: ':::actions\n:::', data: {} }],
      render: () => null,
    });

    const resolved = kernel.docExtensions.resolveBlockWidgets(':::actions\n:::', null);
    expect(resolved.widgets.map((w) => w.provider.id)).toEqual(['high-priority']);
    expect(resolved.conflicts).toHaveLength(1);
    expect(resolved.conflicts[0]?.droppedProviderId).toBe('low-priority');

    // Inline widget transaction -> undo -> redo
    const doc = kernel.documents.createUntitled('live.md', 'Status: [badge:TODO]');
    kernel.docExtensions.dispatchTransaction({
      docId: doc.id,
      changes: [{ from: 8, to: 20, insert: '[badge:DONE]' }],
      origin: 'plugin:example.inline-actions',
    });
    expect(kernel.documents.getDocument(doc.id)?.content).toBe('Status: [badge:DONE]');
    kernel.documents.undo(doc.id);
    expect(kernel.documents.getDocument(doc.id)?.content).toBe('Status: [badge:TODO]');
    kernel.documents.redo(doc.id);
    expect(kernel.documents.getDocument(doc.id)?.content).toBe('Status: [badge:DONE]');

    // F5 MarkdownPipeline stages run in descending priority & isolate crashing hooks
    kernel.markdownPipeline.registerHook({
      id: 'bad-hook',
      pluginId: 'p.bad',
      stage: 'pre-parse',
      priority: 20,
      transform: () => {
        throw new Error('hook failed');
      },
    });
    kernel.markdownPipeline.registerHook({
      id: 'trim-marker',
      pluginId: 'p.good',
      stage: 'pre-parse',
      priority: 10,
      transform: (s) => s.replace('@@', 'OK'),
    });
    expect(kernel.markdownPipeline.runStage('pre-parse', 'value=@@')).toBe('value=OK');
  });

  it('supports F7 Sidecar DocMeta, F10 WorkspaceIndex with extractors, and F11 Multi-View & DeepLink allowlist', async () => {
    const kernel = createKernel();

    // F7: Non-polluting sidecar metadata
    kernel.docMeta.set('D:\\notes\\a.md', 'reader', { scrollY: 420 });
    expect(kernel.docMeta.get<{ scrollY: number }>('d:/notes/a.md', 'reader')).toEqual({
      scrollY: 420,
    });

    // F10: Shared incremental workspace index + pluggable tag extractor
    kernel.workspaceIndex.indexDocument(
      'D:/ws/guide.md',
      'guide.md',
      '# Intro\nHello #looma #plugin',
      100,
    );
    const extSub = kernel.workspaceIndex.registerExtractor({
      id: 'ext.tags',
      pluginId: 'p.tags',
      namespace: 'tags',
      extract: (content) => Array.from(content.matchAll(/#([a-z0-9_-]+)/gi), (m) => m[1]),
    });
    expect(kernel.workspaceIndex.getEntry('D:/ws/guide.md')?.headings).toEqual([
      { level: 1, text: 'Intro', line: 1 },
    ]);
    expect(kernel.workspaceIndex.queryByNamespace<string[]>('tags')).toEqual([
      { path: 'D:/ws/guide.md', data: ['looma', 'plugin'] },
    ]);
    extSub.dispose();
    expect(kernel.workspaceIndex.queryByNamespace('tags')).toHaveLength(0);

    // F11: Multi-file-type ViewRegistry
    kernel.views.register({
      id: 'view.cm6',
      pluginId: 'builtin.editor-cm6',
      displayName: 'Markdown Editor',
      supportedExtensions: ['.md'],
      priority: 10,
      mount: () => ({ dispose: () => {} }),
    });
    kernel.views.register({
      id: 'view.mindmap',
      pluginId: 'ext.mindmap',
      displayName: 'Mindmap',
      supportedExtensions: ['.md'],
      priority: 5,
      mount: () => ({ dispose: () => {} }),
    });
    kernel.views.register({
      id: 'view.sketch',
      pluginId: 'example.inline-sketch',
      displayName: 'SVG Sketch',
      supportedExtensions: ['.draw.svg'],
      priority: 20,
      mount: () => ({ dispose: () => {} }),
    });
    expect(kernel.views.getProvidersForFile('notes.md').map((v) => v.id)).toEqual([
      'view.cm6',
      'view.mindmap',
    ]);
    expect(kernel.views.getDefaultProvider('diagram.draw.svg')?.id).toBe('view.sketch');

    // F11: DeepLink strict allowlist security check
    kernel.commands.register(
      { id: 'danger.deleteAll', title: 'Danger', allowExternalDeepLink: false },
      () => 'deleted',
      'core',
    );
    kernel.commands.register(
      { id: 'note.quickCapture', title: 'Quick Capture', allowExternalDeepLink: true },
      (params) => ({ captured: params }),
      'core',
    );

    const denied = await kernel.deepLinks.handleUrl('looma://cmd/danger.deleteAll');
    expect(denied.ok).toBe(false);
    expect(denied.error).toContain('not allowlisted');

    const allowed = await kernel.deepLinks.handleUrl('looma://cmd/note.quickCapture?title=Idea');
    expect(allowed.ok).toBe(true);
    expect(allowed.result).toEqual({ captured: { title: 'Idea' } });

    // looma://open?path=... routes to file.openFromDeepLink
    kernel.commands.register(
      { id: 'file.openFromDeepLink', title: 'Open From Deep Link' },
      (p) => ({ opened: p }),
      'core',
    );
    const openRes = await kernel.deepLinks.handleUrl('looma://open?path=D:/notes/spec.md');
    expect(openRes.ok).toBe(true);
    expect(openRes.result).toEqual({ opened: 'D:/notes/spec.md' });
  });

  it('covers SlashMenu/Bubble/Gutter isolation, InlineWidget arbitration, I18n fallback, and ConfigStore isolation', () => {
    const kernel = createKernel();

    // InlineWidget overlap arbitration
    kernel.docExtensions.registerInlineWidget({
      id: 'inline.low',
      pluginId: 'p1',
      priority: 1,
      matchLine: (_l, from) => [{ from: from + 2, to: from + 10, rawText: '[btn:A]', data: {} }],
      render: () => null,
    });
    kernel.docExtensions.registerInlineWidget({
      id: 'inline.high',
      pluginId: 'p2',
      priority: 10,
      matchLine: (_l, from) => [{ from: from + 2, to: from + 10, rawText: '[btn:A]', data: {} }],
      render: () => null,
    });
    const inlineRes = kernel.docExtensions.resolveInlineWidgets('hi[btn:A]!', 100);
    expect(inlineRes.widgets.map((w) => w.provider.id)).toEqual(['inline.high']);
    expect(inlineRes.conflicts).toHaveLength(1);

    // Slash menu search + when filter
    kernel.contextKeys.set('editorFocus', true);
    kernel.docExtensions.registerSlashMenuItem({
      id: 'slash.sketch',
      pluginId: 'example.inline-sketch',
      label: '插入手绘板',
      keywords: ['draw', 'svg', 'sketch'],
      when: 'editorFocus',
      order: 10,
      execute: () => {},
    });
    expect(kernel.docExtensions.getSlashMenuItems('svg')).toHaveLength(1);
    kernel.contextKeys.set('editorFocus', false);
    expect(kernel.docExtensions.getSlashMenuItems('svg')).toHaveLength(0);

    // Gutter fault isolation
    kernel.docExtensions.registerGutterActionProvider({
      id: 'gutter.bad',
      pluginId: 'p.bad',
      getLineActions: () => {
        throw new Error('gutter crash');
      },
    });
    kernel.docExtensions.registerGutterActionProvider({
      id: 'gutter.good',
      pluginId: 'p.good',
      getLineActions: (line) => [{ id: `g-${line}`, label: 'Run', onClick: () => {} }],
    });
    expect(kernel.docExtensions.getGutterActions(3, '# hi', 'doc-1')).toHaveLength(1);

    // Document path prefix update on folder rename (Invariant #15)
    const d1 = kernel.documents.openDocument({
      filePath: 'D:\\ws\\old-sub\\a.md',
      name: 'a.md',
      content: 'A',
    });
    const d2 = kernel.documents.openDocument({
      filePath: 'D:\\ws\\old-sub2\\b.md',
      name: 'b.md',
      content: 'B',
    });
    kernel.documents.updatePathPrefix('D:\\ws\\old-sub', 'D:\\ws\\renamed-sub', true);
    expect(kernel.documents.getDocument(d1.id)?.filePath).toBe('D:\\ws\\renamed-sub\\a.md');
    expect(kernel.documents.getDocument(d2.id)?.filePath).toBe('D:\\ws\\old-sub2\\b.md');

    // I18n registration, interpolation & fallback
    kernel.i18n.registerLocale(
      {
        locale: 'en-US',
        displayName: 'English',
        messages: { greet: 'Hello {name}', onlyEn: 'EN' },
      },
      'builtin.i18n',
    );
    kernel.i18n.registerLocale(
      { locale: 'zh-CN', displayName: '简体中文', messages: { greet: '你好 {name}' } },
      'builtin.i18n',
    );
    kernel.i18n.setLocale('zh-CN');
    expect(kernel.i18n.t('greet', { name: 'Looma' })).toBe('你好 Looma');
    expect(kernel.i18n.t('onlyEn')).toBe('EN');

    // Plugin-namespaced ConfigStore isolation
    const cfgA = kernel.configStore.forPlugin('plugin.a');
    const cfgB = kernel.configStore.forPlugin('plugin.b');
    cfgA.set('theme', 'dark');
    expect(cfgB.get('theme')).toBeUndefined();
    expect(cfgA.get('theme')).toBe('dark');
  });

  it('F9 ProfileService captures, exports, imports, and restores complete workspace profiles', async () => {
    const kernel = createKernel();
    for (const preset of BUILTIN_THEME_PRESETS) {
      kernel.styles.registerThemePreset(preset, 'builtin.theme-system');
    }

    kernel.plugins.registerPlugin(
      {
        id: 'example.shell-zen',
        name: 'Zen Shell',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        kind: 'builtin',
        main: 'index.ts',
        defaultEnabled: false,
      },
      {
        activate(ctx) {
          ctx.subscriptions.add(
            ctx.services.override(
              WorkbenchShellToken,
              { id: 'shell.zen', displayName: 'Zen', render: () => 'ZEN' },
              { pluginId: ctx.manifest.id, priority: 100 },
            ),
          );
        },
      },
    );

    await kernel.plugins.activate('example.shell-zen');
    kernel.styles.setActiveTheme('atelier-copper.eyecare');
    kernel.styles.setUserOverride('--looma-font-size-editor', '18px');
    kernel.layout.updateRegion('sidebar', { visible: false });
    kernel.services.pin(WorkbenchShellToken, 'example.shell-zen');

    const snap = kernel.profiles.captureCurrent({ id: 'writing-zen', name: '沉浸写作配方' });
    kernel.profiles.saveProfile(snap);
    const exportedJson = kernel.profiles.exportProfileJson('writing-zen');

    // Mutate everything away
    await kernel.plugins.deactivate('example.shell-zen');
    kernel.styles.setActiveTheme('obsidian-indigo.light');
    kernel.styles.resetUserOverrides();
    kernel.layout.updateRegion('sidebar', { visible: true });
    kernel.services.pin(WorkbenchShellToken, null);
    kernel.profiles.deleteProfile('writing-zen');

    // Re-import & apply profile -> everything restores cleanly
    kernel.profiles.importProfileJson(exportedJson);
    await kernel.profiles.applyProfile('writing-zen');

    expect(kernel.plugins.getPluginInfo('example.shell-zen')?.status).toBe('active');
    expect(kernel.styles.getActiveThemeId()).toBe('atelier-copper.eyecare');
    expect(kernel.styles.getToken('--looma-font-size-editor')).toBe('18px');
    expect(kernel.layout.getBlueprint().regions.sidebar?.visible).toBe(false);
    expect(kernel.services.getPinned(WorkbenchShellToken)).toBe('example.shell-zen');
  });
});
