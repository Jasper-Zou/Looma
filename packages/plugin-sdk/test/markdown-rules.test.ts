import { describe, expect, it } from 'vitest';
import {
  applyLineEnding,
  buildLinkInsertion,
  computeFenceMarker,
  detectLineEnding,
  DisposableStore,
  escapeInlineMarkdown,
  extractFootnotes,
  extractFrontmatter,
  extractHeadings,
  isBinaryBuffer,
  isContentModified,
  replacePathPrefixSafe,
  stripBom,
  toDisposable,
} from '@looma/plugin-sdk';

describe('@looma/plugin-sdk — MarkPad boundary invariants & RAII helpers', () => {
  it('Invariant #1 & #2: preserves hard-break trailing spaces and ignores only trailing blank lines', () => {
    // Hard break (two trailing spaces) MUST be detected as a real change
    expect(isContentModified('line1  \nline2', 'line1\nline2')).toBe(true);
    // CRLF vs LF normalization must not falsely mark newly opened doc as dirty
    expect(isContentModified('a\nb\nc', 'a\r\nb\r\nc')).toBe(false);
    // Trailing blank lines alone are ignored
    expect(isContentModified('hello\n\n', 'hello')).toBe(false);
    // Trailing spaces on the last line are NOT ignored
    expect(isContentModified('hello  ', 'hello')).toBe(true);
  });

  it('Invariant #3: strips UTF-8 BOM and restores original CRLF / LF cleanly', () => {
    const withBom = '\ufeffline1\r\nline2\r\n';
    const stripped = stripBom(withBom);
    expect(stripped.startsWith('line1')).toBe(true);
    expect(detectLineEnding(stripped)).toBe('CRLF');
    expect(applyLineEnding('a\nb\nc', 'CRLF')).toBe('a\r\nb\r\nc');
    expect(applyLineEnding('a\r\nb\r\nc', 'LF')).toBe('a\nb\nc');
  });

  it('Invariant #4: conservatively escapes inline Markdown without mangling paths, LaTeX, or snake_case', () => {
    expect(escapeInlineMarkdown('x_1 和 snake_case')).toBe('x_1 和 snake_case');
    expect(escapeInlineMarkdown('C:\\Users\\demo 和 \\alpha')).toBe('C:\\Users\\demo 和 \\alpha');
    expect(escapeInlineMarkdown('参考文献 [1] 与 2 * 3')).toBe('参考文献 [1] 与 2 * 3');
    expect(escapeInlineMarkdown('a *b* c')).toBe('a \\*b\\* c');
    expect(escapeInlineMarkdown('转义 \\* 号')).toBe('转义 \\\\* 号');
  });

  it('Invariant #5: dynamically sizes code fences beyond longest nested backtick run', () => {
    expect(computeFenceMarker('const x = 1;')).toBe('```');
    expect(computeFenceMarker('```md\nhello\n```')).toBe('````');
    expect(computeFenceMarker('````text\n```\n````')).toBe('`````');
  });

  it('Invariant #6: extracts YAML frontmatter, footnotes, and headings with exact line offsets', () => {
    const fmDoc = '---\ntitle: Looma 架构\ntags:\n  - markdown\n  - plugin\n---\n# 标题一\n正文';
    const fm = extractFrontmatter(fmDoc);
    expect(fm).not.toBeNull();
    expect(fm?.lineCount).toBe(6);
    expect(fm?.entries).toEqual([
      { key: 'title', value: 'Looma 架构' },
      { key: 'tags', value: 'markdown, plugin' },
    ]);
    expect(fm?.rest).toBe('# 标题一\n正文');
    // Plain horizontal rules must not be misread as frontmatter
    expect(extractFrontmatter('---\n\n---\n正文')).toBeNull();

    const fnDoc = [
      '正文[^1] 与代码',
      '```md',
      '[^fake]: 不应提取',
      '```',
      '',
      '[^1]: 第一条脚注',
      '  续行内容',
    ].join('\n');
    const fnRes = extractFootnotes(fnDoc, 0);
    expect(fnRes.defs.size).toBe(1);
    expect(fnRes.defs.get('1')).toEqual({
      id: '1',
      line: 5,
      text: '第一条脚注\n续行内容',
    });
    expect(fnRes.text.split('\n').length).toBe(fnDoc.split('\n').length);
    expect(fnRes.text).toContain('[^fake]: 不应提取');

    const headings = extractHeadings(
      [
        '---',
        'title: Doc',
        '---',
        '# 第一章',
        '```md',
        '# 代码里的假标题',
        '```',
        '## 第二节',
      ].join('\n'),
    );
    expect(headings).toEqual([
      { level: 1, text: '第一章', line: 4 },
      { level: 2, text: '第二节', line: 8 },
    ]);
  });

  it('Invariant #8: builds link insertion with exact selection offsets', () => {
    const withSel = buildLinkInsertion('点击这里');
    expect(withSel.insert).toBe('[点击这里](https://)');
    expect(withSel.insert.slice(withSel.selectionStartOffset, withSel.selectionEndOffset)).toBe(
      'https://',
    );

    const emptySel = buildLinkInsertion('');
    expect(emptySel.insert).toBe('[链接文字](https://)');
    expect(emptySel.insert.slice(emptySel.selectionStartOffset, emptySel.selectionEndOffset)).toBe(
      '链接文字',
    );
  });

  it('Invariant #15: replaces directory prefix safely without touching similarly named siblings', () => {
    const oldDir = 'D:\\notes\\old-sub';
    const newDir = 'D:\\notes\\new-sub';
    expect(replacePathPrefixSafe('D:\\notes\\old-sub\\deep\\a.md', oldDir, newDir, true)).toBe(
      'D:\\notes\\new-sub\\deep\\a.md',
    );
    expect(replacePathPrefixSafe('D:\\notes\\old-sub2\\b.md', oldDir, newDir, true)).toBe(
      'D:\\notes\\old-sub2\\b.md',
    );
  });

  it('Invariant #17: rejects binary NUL-byte buffers while allowing UTF-8 text', () => {
    const textBytes = new TextEncoder().encode('# Looma 织机\nHello world');
    expect(isBinaryBuffer(textBytes)).toBe(false);
    const binBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x1a]);
    expect(isBinaryBuffer(binBytes)).toBe(true);
  });

  it('DisposableStore disposes in LIFO order and releases every item even on error', () => {
    const order: string[] = [];
    const store = new DisposableStore();
    store.add(toDisposable(() => order.push('first')));
    store.add(
      toDisposable(() => {
        order.push('second-throws');
        throw new Error('cleanup boom');
      }),
    );
    store.add(toDisposable(() => order.push('third')));

    expect(() => store.dispose()).toThrow('cleanup boom');
    expect(order).toEqual(['third', 'second-throws', 'first']);
    expect(store.isDisposed).toBe(true);
  });
});
