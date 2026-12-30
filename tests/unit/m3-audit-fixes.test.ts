import { describe, expect, it } from 'vitest';
import { createKernel } from '@looma/kernel';
import { extractFootnotes, extractHeadings, parseFenceTransition } from '@looma/plugin-sdk';
import { buildInlineCodeWrap } from '../../plugins/builtin-editor-cm6/src/index.tsx';
import {
  highlightCodeHtml,
  replaceFootnotesOutsideCode,
} from '../../plugins/builtin-editor-cm6/src/preview-pane.tsx';
import {
  computeMatches,
  computeReplacementText,
} from '../../plugins/builtin-find-replace/src/index.tsx';
import {
  matchActionsBlocks,
  matchInlineStatusAndButtons,
} from '../../plugins/example-inline-actions/src/index.ts';
import {
  createEmptySketch,
  matchDrawSvgBlocks,
  parseSketchFromSvg,
  serializeSketchToSvg,
} from '../../plugins/example-inline-sketch/src/index.ts';

describe('Audit Regression Suite — Kernel, Markdown Rules, Living Widgets & Search', () => {
  it('SlotRegistry reacts dynamically to contextKeys.onDidChange', () => {
    const kernel = createKernel();
    let notifications = 0;
    kernel.slots.onDidChange(() => {
      notifications++;
    });
    kernel.slots.register({
      id: 'cond.slot',
      slot: 'statusbar.right',
      pluginId: 'test.plugin',
      when: 'customFlag',
      render: () => 'visible',
    });
    expect(kernel.slots.getItems('statusbar.right')).toHaveLength(0);

    const before = notifications;
    kernel.contextKeys.set('customFlag', true);
    expect(notifications).toBeGreaterThan(before);
    expect(kernel.slots.getItems('statusbar.right')).toHaveLength(1);
  });

  it('PluginManager.reportPluginFault disposes plugin RAII subscriptions cleanly', async () => {
    const kernel = createKernel();
    kernel.plugins.registerPlugin(
      {
        id: 'test.faulty',
        name: 'Faulty Plugin',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        kind: 'external',
        main: 'index.js',
        capabilities: ['ui.slot'],
      },
      {
        activate(ctx) {
          ctx.subscriptions.add(
            ctx.commands.register({ id: 'faulty.cmd', title: 'Faulty' }, () => {}, 'test.faulty'),
          );
          ctx.subscriptions.add(
            ctx.slots.register({
              id: 'faulty.slot',
              slot: 'statusbar.left',
              pluginId: 'test.faulty',
              render: () => 'leak',
            }),
          );
        },
      },
    );
    await kernel.plugins.activate('test.faulty');
    expect(kernel.commands.has('faulty.cmd')).toBe(true);
    expect(kernel.slots.getItems('statusbar.left')).toHaveLength(1);

    kernel.plugins.reportPluginFault('test.faulty', new Error('runtime boom'));
    expect(kernel.plugins.getPluginInfo('test.faulty')?.status).toBe('faulted');
    expect(kernel.commands.has('faulty.cmd')).toBe(false);
    expect(kernel.slots.getItems('statusbar.left')).toHaveLength(0);
  });

  it('DocumentService clamps cursor/selection offsets when document shrinks', () => {
    const kernel = createKernel();
    const doc = kernel.documents.createUntitled('clamp.md', '1234567890');
    kernel.documents.updateViewState(doc.id, {
      cursorOffset: 9,
      selectionAnchor: 8,
      selectionHead: 10,
    });
    const next = kernel.documents.applyTransaction({
      docId: doc.id,
      changes: [{ from: 2, to: 10, insert: '' }],
      origin: 'test',
    });
    expect(next.content).toBe('12');
    expect(next.cursorOffset).toBe(2);
    expect(next.selectionAnchor).toBe(2);
    expect(next.selectionHead).toBe(2);
  });

  it('CommonMark fence transition handles nested 4-backtick fences, triple-backtick inline code, and Setext headings (M1, M2, M9)', () => {
    // M2: ```inline code``` at start of line MUST NOT open a fence
    expect(parseFenceTransition('```inline code```', null)).toBe('unchanged');

    const md = [
      '````markdown',
      '```js',
      '# Fake Heading Inside Nested Fence',
      '```',
      '````',
      '',
      '```inline code```',
      '',
      '# Real ATX Heading',
      '',
      'Setext Title',
      '===',
      '',
      'Setext Sub',
      '---',
    ].join('\n');

    const headings = extractHeadings(md);
    expect(headings.map((h) => [h.level, h.text])).toEqual([
      [1, 'Real ATX Heading'],
      [1, 'Setext Title'],
      [2, 'Setext Sub'],
    ]);

    // L3-3: Consecutive horizontal rules `---\n---` MUST NOT parse as Setext H2
    expect(extractHeadings('---\n---\n\n# Real')).toEqual([{ level: 1, text: 'Real', line: 4 }]);

    const fnDoc = ['```inline```', 'Body[^1]', '[^1]: Note text'].join('\n');
    const extracted = extractFootnotes(fnDoc);
    expect(extracted.defs.get('1')?.text).toBe('Note text');
  });

  it('Living widgets ignore code fences, multi-backtick code spans, and standard Markdown links; CDATA round-trips ]]> (M6, M12)', () => {
    const md = [
      '```markdown',
      ':::actions',
      '- Fake | cmd:x',
      ':::',
      '![Fake](assets/fake.draw.svg)',
      '```',
      '',
      ':::actions',
      '- Real | cmd:view.toggleSidebar',
      ':::',
      '',
      '![Real](./assets/real.draw.svg)',
    ].join('\n');

    expect(matchActionsBlocks(md)).toHaveLength(1);
    expect(matchActionsBlocks(md)[0]?.rawText).toContain('Real');
    expect(matchDrawSvgBlocks(md)).toHaveLength(1);
    expect((matchDrawSvgBlocks(md)[0]?.data as { alt: string }).alt).toBe('Real');

    const trickyLine =
      'Skip `` `[status:DONE]` `` and [status:TODO](https://example.com) but match [status:TODO]';
    const inlineMatches = matchInlineStatusAndButtons(trickyLine, 0);
    expect(inlineMatches).toHaveLength(1);
    expect(inlineMatches[0]?.from).toBe(trickyLine.lastIndexOf('[status:TODO]'));

    // M12: `]]>` inside sketch text must round-trip losslessly
    const sketch = {
      ...createEmptySketch(),
      elements: [
        {
          id: 't1',
          type: 'text' as const,
          color: '#1E293B',
          strokeWidth: 2,
          x1: 20,
          y1: 40,
          text: 'a ]]> b',
        },
      ],
    };
    const svg = serializeSketchToSvg(sketch);
    const parsed = parseSketchFromSvg(svg);
    expect(parsed.elements[0]?.text).toBe('a ]]> b');
  });

  it('Find/Replace supports CJK continuous-sentence whole-word, ASCII strict whole-word, and regex capture groups (M11, P2-2, L4-3)', () => {
    const cjkContinuous = computeMatches('这是测试文档内容', '文档', {
      caseSensitive: false,
      wholeWord: true,
      regex: false,
    });
    expect(cjkContinuous.matches).toHaveLength(1);

    const asciiStrict = computeMatches('foobar foo barfoo', 'foo', {
      caseSensitive: false,
      wholeWord: true,
      regex: false,
    });
    expect(asciiStrict.matches).toHaveLength(1);

    const replaced = computeReplacementText('foo123', '([a-z]+)(\\d+)', '[$2:$1]', {
      caseSensitive: false,
      wholeWord: false,
      regex: true,
    });
    expect(replaced).toBe('[123:foo]');

    const wrapped = buildInlineCodeWrap('a ` b');
    expect(wrapped.insert).toBe('``a ` b``');
  });

  it('R2, R3 & L4-4: Code highlighting preserves quotes/C++ directives, footnotes skip code, and hot-reload refreshes manifest', async () => {
    // R2: Single quotes must NOT break into `&#39;` comments, double quotes highlight cleanly
    const jsHtml = highlightCodeHtml(
      `const msg = 'hello world';\nconst other = "const return 123";`,
      'js',
    );
    expect(jsHtml).not.toContain('looma-tok-comment');
    expect(jsHtml).toContain(`<span class="looma-tok-string">&#39;hello world&#39;</span>`);
    expect(jsHtml).toContain(`<span class="looma-tok-string">&quot;const return 123&quot;</span>`);

    // R2: C++ preprocessor `#include` must NOT be colored as a `#` comment
    const cppHtml = highlightCodeHtml(`#include <iostream>\n// real comment`, 'cpp');
    expect(cppHtml).not.toContain('<span class="looma-tok-comment">#include');
    expect(cppHtml).toContain('<span class="looma-tok-comment">// real comment</span>');

    // R3: Footnotes skip inline code & fenced code, and produce unique IDs for duplicate citations
    const defs = new Map([['1', { id: '1', line: 10, text: 'Real note' }]]);
    const fnRes = replaceFootnotesOutsideCode(
      ['Inline `[^1]` stays raw.', '```md', 'Code[^1]', '```', 'First[^1] and second[^1].'].join(
        '\n',
      ),
      defs,
    );
    expect(fnRes.text).toContain('Inline `[^1]` stays raw.');
    expect(fnRes.text).toContain('Code[^1]');
    expect(fnRes.text).toContain('id="fnref-1"');
    expect(fnRes.text).toContain('id="fnref-1-2"');

    // L4-4: External hot-reload updates manifest metadata in PluginManager
    const kernel = createKernel();
    let ver = '1.0.0';
    const baseManifest = {
      id: 'ext.manifest-refresh',
      name: 'Old Name',
      version: '1.0.0',
      apiVersion: '^1.0.0',
      kind: 'external' as const,
      main: 'index.js',
    };
    kernel.plugins.registerPlugin(
      baseManifest,
      { activate() {} },
      {
        sourceDir: '/fake',
        loader: async () => ({
          plugin: { activate() {} },
          manifest: { ...baseManifest, name: 'New Name', version: ver },
        }),
      },
    );
    await kernel.plugins.activate(baseManifest.id);
    ver = '1.2.0';
    const ok = await kernel.plugins.reloadExternalPlugin(baseManifest.id);
    expect(ok).toBe(true);
    expect(kernel.plugins.getPluginInfo(baseManifest.id)?.manifest.version).toBe('1.2.0');
    expect(kernel.plugins.getPluginInfo(baseManifest.id)?.manifest.name).toBe('New Name');
  });
});
