import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createKernel } from '@looma/kernel';
import { WorkbenchShellToken, type PluginManifest } from '@looma/plugin-sdk';
import * as builtinWorkbenchShell from '../../plugins/builtin-workbench-shell/src/index.tsx';
import * as builtinEditorCm6 from '../../plugins/builtin-editor-cm6/src/index.tsx';
import * as exampleShellZen from '../../plugins/example-shell-zen/src/index.tsx';
import * as exampleInlineActions from '../../plugins/example-inline-actions/src/index.ts';
import * as exampleInlineSketch from '../../plugins/example-inline-sketch/src/index.ts';

describe('M3 Flexibility-Proof Example Plugins & External Package Spec', () => {
  it('Plane A: example.shell-zen takes over IWorkbenchShell at priority 100 and exits without losing doc/cursor', async () => {
    const kernel = createKernel();
    kernel.plugins.registerPlugin(builtinWorkbenchShell.manifest, builtinWorkbenchShell.plugin);
    kernel.plugins.registerPlugin(exampleShellZen.manifest, exampleShellZen.plugin);

    await kernel.plugins.activateAll();
    expect(kernel.plugins.getPluginInfo('example.shell-zen')?.status).toBe('disabled');
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('builtin.workbench-shell');

    // Open a document and position cursor before switching shells
    const doc = kernel.documents.openDocument({
      filePath: null,
      name: 'focus.md',
      content: '# Zen Studio\n\nPreserve my cursor here.',
      activate: true,
    });
    kernel.documents.updateViewState(doc.id, {
      cursorOffset: 22,
      selectionAnchor: 22,
      selectionHead: 22,
    });

    // Enable Zen shell live
    const activated = await kernel.plugins.activate('example.shell-zen');
    expect(activated).toBe(true);
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('zen');
    expect(kernel.documents.getActiveDocument()?.id).toBe(doc.id);
    expect(kernel.documents.getActiveDocument()?.cursorOffset).toBe(22);

    // F3 Pinning still overrides priority 100 cleanly
    kernel.services.pin(WorkbenchShellToken, 'builtin.workbench-shell');
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('builtin.workbench-shell');
    kernel.services.pin(WorkbenchShellToken, null);
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('zen');

    // Exiting via zen.exit command restores default shell & preserves document state
    await kernel.commands.execute('zen.exit');
    expect(kernel.plugins.getPluginInfo('example.shell-zen')?.status).toBe('disabled');
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('builtin.workbench-shell');
    expect(kernel.documents.getActiveDocument()?.content).toContain('Preserve my cursor here.');
    expect(kernel.documents.getActiveDocument()?.cursorOffset).toBe(22);
  });

  it('Plane C: example.inline-actions matches block toolbars & inline pills while ignoring code spans, with atomic undo', async () => {
    const kernel = createKernel();
    kernel.plugins.registerPlugin(exampleInlineActions.manifest, exampleInlineActions.plugin);
    await kernel.plugins.activateAll();

    const sample = [
      '# 迭代任务',
      '',
      '当前进度：[status:TODO]，忽略代码块中的 `[status:DONE]` 和 `[btn:忽略|cmd:x]`。',
      '快捷入口：[btn:切换侧栏|cmd:view.toggleSidebar]',
      '',
      ':::actions',
      '- 切换左侧栏 | cmd:view.toggleSidebar',
      '- 插入时间 | insert:timestamp',
      ':::',
    ].join('\n');

    const blockResolved = kernel.docExtensions.resolveBlockWidgets(sample, null);
    expect(blockResolved.widgets).toHaveLength(1);
    expect(blockResolved.widgets[0]?.provider.id).toBe('example.inline-actions.block');

    const lines = sample.split('\n');
    const statusLine = lines[2]!;
    const inlineOnStatusLine = kernel.docExtensions.resolveInlineWidgets(statusLine, 0);
    // Must only match the real [status:TODO], never the inline-code `[status:DONE]`!
    expect(inlineOnStatusLine.widgets).toHaveLength(1);
    expect(inlineOnStatusLine.widgets[0]?.match.rawText).toBe('[status:TODO]');

    const btnLine = lines[3]!;
    const inlineOnBtnLine = kernel.docExtensions.resolveInlineWidgets(btnLine, 0);
    expect(inlineOnBtnLine.widgets).toHaveLength(1);
    expect(inlineOnBtnLine.widgets[0]?.match.rawText).toBe('[btn:切换侧栏|cmd:view.toggleSidebar]');

    // Slash menu items registered
    expect(kernel.docExtensions.getSlashMenuItems('actions').length).toBeGreaterThan(0);
    expect(kernel.docExtensions.getSlashMenuItems('status').length).toBeGreaterThan(0);

    // Status cycle helper & unified undo transaction
    expect(exampleInlineActions.nextStatus('TODO')).toBe('DOING');
    expect(exampleInlineActions.nextStatus('DOING')).toBe('DONE');
    expect(exampleInlineActions.nextStatus('DONE')).toBe('BLOCKED');
    expect(exampleInlineActions.nextStatus('BLOCKED')).toBe('TODO');

    const doc = kernel.documents.openDocument({
      filePath: null,
      name: 'actions.md',
      content: '状态：[status:TODO]',
      activate: true,
    });
    const idx = doc.content.indexOf('[status:TODO]');
    kernel.docExtensions.dispatchTransaction({
      docId: doc.id,
      changes: [{ from: idx, to: idx + '[status:TODO]'.length, insert: '[status:DOING]' }],
      origin: 'plugin:example.inline-actions',
      addToHistory: true,
    });
    expect(kernel.documents.getDocument(doc.id)?.content).toBe('状态：[status:DOING]');
    expect(kernel.documents.getDocument(doc.id)?.dirty).toBe(true);

    // Ctrl+Z atomic undo reverts cleanly
    kernel.documents.undo(doc.id);
    expect(kernel.documents.getDocument(doc.id)?.content).toBe('状态：[status:TODO]');
  });

  it('Plane C + D: example.inline-sketch losslessly round-trips .draw.svg and registers BlockWidget + ViewProvider', async () => {
    const kernel = createKernel();
    kernel.plugins.registerPlugin(builtinEditorCm6.manifest, builtinEditorCm6.plugin);
    kernel.plugins.registerPlugin(exampleInlineSketch.manifest, exampleInlineSketch.plugin);
    await kernel.plugins.activateAll();

    // Lossless SVG codec round-trip (all element kinds + XML escaping)
    const sketch = {
      ...exampleInlineSketch.createEmptySketch(640, 320),
      elements: [
        {
          id: 'p1',
          type: 'pen' as const,
          color: '#5E6AD2',
          strokeWidth: 3,
          points: [
            [10, 20],
            [40, 50],
            [80, 30],
          ] as ReadonlyArray<readonly [number, number]>,
        },
        {
          id: 'r1',
          type: 'rect' as const,
          color: '#10B981',
          strokeWidth: 2,
          x1: 100,
          y1: 40,
          x2: 260,
          y2: 140,
        },
        {
          id: 'a1',
          type: 'arrow' as const,
          color: '#EF4444',
          strokeWidth: 3,
          x1: 260,
          y1: 90,
          x2: 380,
          y2: 90,
        },
        {
          id: 't1',
          type: 'text' as const,
          color: '#1E293B',
          strokeWidth: 2,
          x1: 120,
          y1: 95,
          text: 'Looma <Kernel> & "SDK"',
        },
      ],
    };

    const svg = exampleInlineSketch.serializeSketchToSvg(sketch);
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('<metadata id="looma-sketch-data"');
    expect(svg).toContain('Looma &lt;Kernel&gt; &amp; &quot;SDK&quot;');

    const restored = exampleInlineSketch.parseSketchFromSvg(svg);
    expect(restored.width).toBe(640);
    expect(restored.height).toBe(320);
    expect(restored.elements).toHaveLength(4);
    expect(restored.elements[3]?.text).toBe('Looma <Kernel> & "SDK"');

    // Standard Markdown matching ignores ordinary PNGs and captures `.draw.svg`
    const md = '# 架构图\n\n![普通图](./a.png)\n\n![架构草图](./assets/arch.draw.svg)\n';
    const resolved = kernel.docExtensions.resolveBlockWidgets(md, '/docs/design.md');
    expect(resolved.widgets).toHaveLength(1);
    expect(resolved.widgets[0]?.provider.id).toBe('example.inline-sketch.block');
    expect(
      exampleInlineSketch.resolveLocalSketchPath('./assets/arch.draw.svg', '/docs/design.md'),
    ).toBe('/docs/assets/arch.draw.svg');
    expect(exampleInlineSketch.resolveLocalSketchPath('file:///D:/notes/s.draw.svg', null)).toBe(
      'D:/notes/s.draw.svg',
    );

    // Plane D: `.draw.svg` opens via dedicated ViewProvider
    const svgView = kernel.views.getDefaultProvider('/docs/assets/arch.draw.svg');
    expect(svgView?.id).toBe('example.inline-sketch.view');

    // Slash menu & sketch.insert command
    expect(kernel.docExtensions.getSlashMenuItems('sketch').length).toBeGreaterThan(0);
    const doc = kernel.documents.createUntitled('draft.md', '# 画图测试\n');
    await kernel.commands.execute('sketch.insert');
    expect(kernel.documents.getDocument(doc.id)?.content).toMatch(/!\[手绘草图\]\(.*\.draw\.svg\)/);
  });

  it('Marketplace-ready external plugin manifest & engines.looma ABI gating work cleanly', () => {
    const starterDir = path.resolve(process.cwd(), 'templates', 'plugin-starter');
    const manifestRaw = JSON.parse(
      fs.readFileSync(path.join(starterDir, 'manifest.json'), 'utf8'),
    ) as PluginManifest;

    expect(manifestRaw.id).toBe('community.starter-reading-time');
    expect(manifestRaw.engines?.looma).toBe('^1.0.0');
    expect(manifestRaw.styles).toBe('styles.css');
    expect(manifestRaw.repository).toMatch(/^https:\/\/github\.com\//);
    expect(fs.existsSync(path.join(starterDir, manifestRaw.main))).toBe(true);
    expect(fs.existsSync(path.join(starterDir, manifestRaw.styles!))).toBe(true);

    // Incompatible future engine requirement is cleanly gated as incompatible
    const kernel = createKernel();
    kernel.plugins.registerPlugin(
      {
        ...manifestRaw,
        id: 'community.future-v2-plugin',
        apiVersion: '^1.0.0',
        engines: { looma: '^2.0.0' },
      },
      { activate() {} },
    );
    expect(kernel.plugins.getPluginInfo('community.future-v2-plugin')?.status).toBe('incompatible');
  });

  it('Plane B: IContextMenuService resolves plugin-contributed menu items with RAII cleanup on deactivate', async () => {
    const kernel = createKernel();
    kernel.plugins.registerPlugin(builtinEditorCm6.manifest, builtinEditorCm6.plugin);
    kernel.plugins.registerPlugin(exampleInlineActions.manifest, exampleInlineActions.plugin);
    kernel.plugins.registerPlugin(exampleInlineSketch.manifest, exampleInlineSketch.plugin);
    await kernel.plugins.activateAll();

    // Editor menu aggregates core items + plugin-contributed living-doc items
    const itemsBefore = kernel.contextMenu.resolveItems('editor', { hasSelection: true });
    expect(itemsBefore.some((i) => i.id === 'editor.ctx.copy' && !i.disabled)).toBe(true);
    expect(itemsBefore.some((i) => i.id === 'example.actions.ctxInsertToolbar')).toBe(true);
    expect(itemsBefore.some((i) => i.id === 'example.sketch.ctxInsert')).toBe(true);

    // Preview menu conditionally reveals "复制整个代码块" only inside a code block
    const previewPlain = kernel.contextMenu.resolveItems('preview', {
      hasSelection: false,
      inCodeBlock: false,
    });
    expect(previewPlain.some((i) => i.id === 'preview.ctx.copyCodeBlock')).toBe(false);

    const previewCode = kernel.contextMenu.resolveItems('preview', {
      hasSelection: false,
      inCodeBlock: true,
      codeText: 'const x = 1;',
    });
    expect(previewCode.some((i) => i.id === 'preview.ctx.copyCodeBlock')).toBe(true);

    // Deactivating example.inline-actions automatically strips its right-click menu items (RAII)
    await kernel.plugins.deactivate('example.inline-actions');
    const itemsAfter = kernel.contextMenu.resolveItems('editor', { hasSelection: false });
    expect(itemsAfter.some((i) => i.id === 'example.actions.ctxInsertToolbar')).toBe(false);
    expect(itemsAfter.some((i) => i.id === 'example.sketch.ctxInsert')).toBe(true);
  });
});
