import { describe, expect, it } from 'vitest';
import { marked, type Token, type Tokens } from 'marked';
import {
  extractFootnotes,
  extractFrontmatter,
  PreviewPaneProviderToken,
  SplitScrollBridgeToken,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { createKernel } from '@looma/kernel';
import { computeMinimalDiff } from '../../plugins/builtin-editor-cm6/src/index.tsx';
import { annotateTokensWithSourceLines } from '../../plugins/builtin-editor-cm6/src/preview-pane.tsx';

type AnnotatedToken = Token & {
  loomaLine?: number;
  loomaLineEnd?: number;
  loomaTableLines?: { readonly header: number; readonly rows: ReadonlyArray<number> };
};

describe('V1.1-M2 Full Block Source-Line Mapping & Preview/Scroll Bridge Security', () => {
  it('stamps exact 1-based [loomaLine, loomaLineEnd] on headings, paragraphs, lists, tables, code fences, blockquotes, and hr', () => {
    const md = [
      '# Title Line 1', // 1
      '', // 2
      'Paragraph line 3', // 3
      'Paragraph line 4', // 4
      '', // 5
      '- Item one', // 6
      '- Item two', // 7
      '', // 8
      '| Col A | Col B |', // 9
      '| --- | :---: |', // 10
      '| r1a | r1b |', // 11
      '| r2a | r2b |', // 12
      '', // 13
      '```ts', // 14
      'const x = 1;', // 15
      '```', // 16
      '', // 17
      '> Quoted paragraph line 18', // 18
      '', // 19
      '---', // 20
    ].join('\n');

    const tokens = marked.lexer(md);
    annotateTokensWithSourceLines(tokens, md, 1);

    const nonSpace = tokens.filter((t) => t.type !== 'space') as AnnotatedToken[];
    const heading = nonSpace.find((t) => t.type === 'heading')!;
    expect(heading.loomaLine).toBe(1);
    expect(heading.loomaLineEnd).toBe(1);

    const para = nonSpace.find((t) => t.type === 'paragraph')!;
    expect(para.loomaLine).toBe(3);
    expect(para.loomaLineEnd).toBe(4);

    const list = nonSpace.find((t) => t.type === 'list') as Tokens.List & AnnotatedToken;
    expect(list.loomaLine).toBe(6);
    expect(list.loomaLineEnd).toBe(7);
    expect((list.items[0] as AnnotatedToken).loomaLine).toBe(6);
    expect((list.items[1] as AnnotatedToken).loomaLine).toBe(7);

    const table = nonSpace.find((t) => t.type === 'table') as Tokens.Table & AnnotatedToken;
    expect(table.loomaLine).toBe(9);
    expect(table.loomaLineEnd).toBe(12);
    expect(table.loomaTableLines).toEqual({ header: 9, rows: [11, 12] });

    const code = nonSpace.find((t) => t.type === 'code')!;
    expect(code.loomaLine).toBe(14);
    expect(code.loomaLineEnd).toBe(16);

    const bq = nonSpace.find((t) => t.type === 'blockquote') as Tokens.Blockquote & AnnotatedToken;
    expect(bq.loomaLine).toBe(18);
    expect(bq.loomaLineEnd).toBe(18);
    expect((bq.tokens[0] as AnnotatedToken).loomaLine).toBe(18);

    const hr = nonSpace.find((t) => t.type === 'hr')!;
    expect(hr.loomaLine).toBe(20);
    expect(hr.loomaLineEnd).toBe(20);
  });

  it('respects non-zero baseLine offset (e.g. after YAML Frontmatter)', () => {
    const bodyAfterFm = '# Heading after FM\n\nBody text\n';
    const tokens = marked.lexer(bodyAfterFm);
    annotateTokensWithSourceLines(tokens, bodyAfterFm, 6); // 5-line frontmatter precedes body
    const nonSpace = tokens.filter((t) => t.type !== 'space') as AnnotatedToken[];
    expect(nonSpace[0]?.loomaLine).toBe(6);
    expect(nonSpace[1]?.loomaLine).toBe(8);
  });

  it('guards PreviewPaneProviderToken & SplitScrollBridgeToken registration under view.provider capability while allowing external plugins to read SplitScrollBridgeToken', async () => {
    const kernel = createKernel();

    // Register a mock bridge as a builtin plugin
    const mockBridge = {
      getSnapshot: () => null,
      getActiveEditingPane: () => null,
      reportEditingPane: () => {},
      getEditorLineMetrics: () => null,
      getEditorTopPosition: () => null,
      getPreviewBlockAnchors: () => [],
      scrollEditorToY: () => {},
      scrollEditorToLine: () => {},
      scrollPreviewToY: () => {},
      scrollPreviewToLine: () => {},
      setBuiltinSyncSuppressed: () => ({ dispose: () => {} }),
      onEditorScroll: () => ({ dispose: () => {} }),
      onPreviewScroll: () => ({ dispose: () => {} }),
      onEditorClick: () => ({ dispose: () => {} }),
      onPreviewClick: () => ({ dispose: () => {} }),
      onNavigateToLine: () => ({ dispose: () => {} }),
      onDidChange: () => ({ dispose: () => {} }),
    };
    kernel.services.register(SplitScrollBridgeToken, mockBridge, {
      pluginId: 'builtin.editor-cm6',
    });

    // External plugin with ONLY ui.slot can READ SplitScrollBridgeToken, but CANNOT register PreviewPaneProviderToken
    let canReadBridge = false;
    let registerPreviewBlocked = false;
    let registerBridgeBlocked = false;

    const readerManifest: PluginManifest = {
      id: 'ext.scroll.reader',
      name: 'Scroll Reader',
      version: '1.0.0',
      apiVersion: '^1.0.0',
      kind: 'external',
      main: 'index.js',
      capabilities: ['ui.slot'],
    };
    const readerPlugin: IPlugin = {
      activate(ctx: PluginContext) {
        canReadBridge = ctx.services.tryGet(SplitScrollBridgeToken) === mockBridge;
        try {
          ctx.services.register(
            PreviewPaneProviderToken,
            {
              id: 'evil.preview',
              pluginId: ctx.manifest.id,
              displayName: 'Evil',
              mount: () => ({ dispose: () => {} }),
            },
            { pluginId: ctx.manifest.id },
          );
        } catch {
          registerPreviewBlocked = true;
        }
        try {
          ctx.services.register(SplitScrollBridgeToken, mockBridge, {
            pluginId: ctx.manifest.id,
          });
        } catch {
          registerBridgeBlocked = true;
        }
      },
    };
    kernel.plugins.registerPlugin(readerManifest, readerPlugin);
    await kernel.plugins.activate('ext.scroll.reader');

    expect(canReadBridge).toBe(true);
    expect(registerPreviewBlocked).toBe(true);
    expect(registerBridgeBlocked).toBe(true);

    // External plugin WITH view.provider CAN register a custom IPreviewPaneProvider (future WYSIWYG editor!)
    let wysiwygRegistered = false;
    const wysiwygManifest: PluginManifest = {
      id: 'ext.wysiwyg.preview',
      name: 'WYSIWYG Preview',
      version: '1.0.0',
      apiVersion: '^1.0.0',
      kind: 'external',
      main: 'index.js',
      capabilities: ['view.provider'],
    };
    kernel.plugins.registerPlugin(wysiwygManifest, {
      activate(ctx) {
        ctx.subscriptions.add(
          ctx.services.register(
            PreviewPaneProviderToken,
            {
              id: 'ext.wysiwyg.preview.pane',
              pluginId: ctx.manifest.id,
              displayName: 'WYSIWYG',
              supportsLiveEditing: true,
              mount: () => ({ dispose: () => {} }),
            },
            { pluginId: ctx.manifest.id, priority: 50 },
          ),
        );
        wysiwygRegistered =
          ctx.services.tryGet(PreviewPaneProviderToken)?.id === 'ext.wysiwyg.preview.pane';
      },
    });
    await kernel.plugins.activate('ext.wysiwyg.preview');
    expect(wysiwygRegistered).toBe(true);
  });

  it('M2-B1: stamps exact 1-based lines on multi-level nested lists, code blocks inside lists, and footnotes', () => {
    const nestedMd = [
      '# List Nesting Test', // 1
      '- Parent item line 2', // 2
      '  - Nested child A line 3', // 3
      '  - Nested child B line 4', // 4
      '    - Deep grandchild line 5', // 5
      '- Parent with code line 6', // 6
      '  ```ts', // 7
      '  const x = 1;', // 8
      '  ```', // 9
    ].join('\n');

    const tokens = marked.lexer(nestedMd);
    annotateTokensWithSourceLines(tokens, nestedMd, 1);

    const topList = tokens.find((t) => t.type === 'list') as Tokens.List & AnnotatedToken;
    expect(topList.items.length).toBe(2);

    const item0 = topList.items[0] as Tokens.ListItem & AnnotatedToken;
    expect(item0.loomaLine).toBe(2);
    expect(item0.loomaLineEnd).toBe(5);

    const subList = item0.tokens.find((t) => t.type === 'list') as Tokens.List & AnnotatedToken;
    expect(subList).toBeTruthy();
    const childA = subList.items[0] as Tokens.ListItem & AnnotatedToken;
    const childB = subList.items[1] as Tokens.ListItem & AnnotatedToken;
    expect(childA.loomaLine).toBe(3);
    expect(childA.loomaLineEnd).toBe(3);
    expect(childB.loomaLine).toBe(4);
    expect(childB.loomaLineEnd).toBe(5);

    const deepList = childB.tokens.find((t) => t.type === 'list') as Tokens.List & AnnotatedToken;
    const grandChild = deepList.items[0] as Tokens.ListItem & AnnotatedToken;
    expect(grandChild.loomaLine).toBe(5);
    expect(grandChild.loomaLineEnd).toBe(5);

    const item1 = topList.items[1] as Tokens.ListItem & AnnotatedToken;
    const innerCode = item1.tokens.find((t) => t.type === 'code') as AnnotatedToken;
    expect(innerCode.loomaLine).toBe(7);
    expect(innerCode.loomaLineEnd).toBe(9);

    // Footnote 1-based line numbers with and without frontmatter (using preview-pane's fmLineOffset + 1 convention)
    const noFmDoc = '[^a]: First line footnote\n\nBody[^a] and[^b]\n\n[^b]: Fifth line footnote\n';
    const noFmRes = extractFootnotes(noFmDoc, 1);
    expect(noFmRes.defs.get('a')?.line).toBe(1);
    expect(noFmRes.defs.get('b')?.line).toBe(5);

    const withFmDoc = [
      '---', // 1
      'title: Demo', // 2
      'author: Looma', // 3
      'tags: test', // 4
      '---', // 5
      'Body[^f1]', // 6
      '', // 7
      '[^f1]: Eighth line footnote', // 8
    ].join('\n');
    const fm = extractFrontmatter(withFmDoc)!;
    const withFmRes = extractFootnotes(fm.rest, fm.lineCount + 1);
    expect(withFmRes.defs.get('f1')?.line).toBe(8);
  });

  it('M2-E2: computeMinimalDiff preserves UTF-16 surrogate pairs when diffing Emoji and astral Unicode', () => {
    const d1 = computeMinimalDiff('Hello 😀 world', 'Hello 😁 world');
    expect(d1).toEqual({ from: 6, to: 8, insert: '😁' });
    expect('Hello 😀 world'.slice(0, d1!.from) + d1!.insert + 'Hello 😀 world'.slice(d1!.to)).toBe(
      'Hello 😁 world',
    );

    // Shared low-surrogate suffix case
    const a = 'X\uD83D\uDE00Y';
    const b = 'X\uD83E\uDE00Y';
    const d2 = computeMinimalDiff(a, b);
    expect(d2).toEqual({ from: 1, to: 3, insert: '\uD83E\uDE00' });
    expect(a.slice(0, d2!.from) + d2!.insert + a.slice(d2!.to)).toBe(b);
  });
});
