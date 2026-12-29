import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { Bold, Code, Italic, Link2 } from 'lucide-react';
import {
  buildLinkInsertion,
  computeFenceMarker,
  DesktopBridgeToken,
  toDisposable,
  type DocumentTransaction,
  type DocumentViewMode,
  type IPlugin,
  type ISelectionBubbleItem,
  type ISlashMenuItem,
  type PluginContext,
  type PluginManifest,
  type ResolvedBlockWidget,
  type ResolvedInlineWidget,
} from '@looma/plugin-sdk';
import { useLoomaRevision } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.editor-cm6',
  name: 'CodeMirror 6 三态融合 Markdown 编辑器',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.tsx',
  description:
    '严格标准 CommonMark/GFM，支持单栏实时预览 / 左右分屏 / 纯源码 / 纯阅读，完整承载平面 C 正文微件与事务桥接',
  author: 'Looma Core',
  capabilities: ['view.provider', 'doc.widget', 'doc.pipeline'],
  essentialInSafeMode: true,
};

// Configure strict GFM with breaks:false (MarkPad Invariant #1: hard break requires two trailing spaces)
marked.setOptions({ gfm: true, breaks: false });

/**
 * Theme-adaptive CodeMirror 6 syntax highlighting driven by `--looma-*` CSS variables.
 * Eliminates light-only dark-blue tokens and default heading underlines across Light/Dark/Eye-Care.
 */
const loomaHighlightStyle = HighlightStyle.define([
  {
    tag: t.heading,
    fontWeight: '700',
    textDecoration: 'none',
    color: 'var(--looma-syntax-heading)',
  },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', opacity: '0.65' },
  { tag: t.link, color: 'var(--looma-syntax-link)', textDecoration: 'underline' },
  { tag: t.url, color: 'var(--looma-fg-muted)' },
  {
    tag: [t.keyword, t.operatorKeyword, t.modifier],
    color: 'var(--looma-accent)',
    fontWeight: '500',
  },
  { tag: [t.string, t.special(t.string)], color: '#10B981' },
  { tag: [t.number, t.bool, t.atom], color: '#F59E0B' },
  { tag: [t.comment, t.meta], color: 'var(--looma-fg-muted)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.className, t.typeName], color: '#38BDF8' },
  { tag: t.monospace, fontFamily: 'var(--looma-font-mono)', color: 'var(--looma-syntax-code-fg)' },
  { tag: t.processingInstruction, color: 'var(--looma-fg-muted)' },
]);

const setSearchHighlightsEffect =
  StateEffect.define<ReadonlyArray<{ from: number; to: number; active: boolean }>>();
const refreshLiveEffect = StateEffect.define<null>();

const searchHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decos, tr) {
    let next = decos.map(tr.changes);
    for (const eff of tr.effects) {
      if (eff.is(setSearchHighlightsEffect)) {
        const builder = new RangeSetBuilder<Decoration>();
        const sorted = [...eff.value].sort((a, b) => a.from - b.from);
        for (const r of sorted) {
          if (r.to > r.from) {
            builder.add(
              r.from,
              r.to,
              Decoration.mark({
                class: r.active ? 'cm-lp-find-current' : 'cm-lp-find-match',
              }),
            );
          }
        }
        next = builder.finish();
      }
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

class CheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly pos: number,
  ) {
    super();
  }

  override eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked && other.pos === this.pos;
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.className = 'mr-1.5 align-middle cursor-pointer accent-[var(--looma-accent)]';
    input.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const nextMark = this.checked ? '[ ]' : '[x]';
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 3, insert: nextMark },
      });
    });
    return input;
  }
}

class PluginBlockWidget extends WidgetType {
  constructor(
    private readonly resolved: ResolvedBlockWidget,
    private readonly ctx: PluginContext,
    private readonly docId: string,
    private readonly docPath: string | null,
    private readonly onToggleSource: (from: number) => void,
  ) {
    super();
  }

  override eq(other: PluginBlockWidget): boolean {
    return (
      other.resolved.provider.id === this.resolved.provider.id &&
      other.resolved.match.from === this.resolved.match.from &&
      other.resolved.match.rawText === this.resolved.match.rawText
    );
  }

  toDOM(): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'relative my-2 rounded-lg border transition-colors';
    wrapper.style.borderColor = 'var(--looma-border-subtle)';
    wrapper.style.background = 'var(--looma-bg-elevated)';
    wrapper.setAttribute('data-looma-block-widget', this.resolved.provider.id);

    const sourceBtn = document.createElement('button');
    sourceBtn.type = 'button';
    sourceBtn.textContent = '源码';
    sourceBtn.className =
      'absolute top-2 right-2 z-10 rounded px-1.5 py-0.5 text-[10px] opacity-60 hover:opacity-100';
    sourceBtn.style.background = 'var(--looma-bg-sidebar)';
    sourceBtn.style.color = 'var(--looma-fg-secondary)';
    sourceBtn.style.border = '1px solid var(--looma-border-subtle)';
    sourceBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onToggleSource(this.resolved.match.from);
    });
    wrapper.appendChild(sourceBtn);

    const rendered = this.resolved.provider.render({
      match: this.resolved.match,
      docId: this.docId,
      docPath: this.docPath,
      commit: (changes) => {
        this.ctx.docExtensions.dispatchTransaction({
          docId: this.docId,
          changes,
          origin: `plugin:${this.resolved.provider.pluginId}`,
          addToHistory: true,
        });
      },
      executeCommand: (cmdId, ...args) => this.ctx.commands.execute(cmdId, ...args),
      toggleSource: () => this.onToggleSource(this.resolved.match.from),
    });

    if (rendered instanceof HTMLElement) {
      wrapper.appendChild(rendered);
    }
    return wrapper;
  }

  override destroy(dom: HTMLElement): void {
    const child = dom.lastElementChild as (HTMLElement & { __loomaDispose?: () => void }) | null;
    child?.__loomaDispose?.();
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

class PluginInlineWidget extends WidgetType {
  constructor(
    private readonly resolved: ResolvedInlineWidget,
    private readonly ctx: PluginContext,
    private readonly docId: string,
  ) {
    super();
  }

  override eq(other: PluginInlineWidget): boolean {
    return (
      other.resolved.provider.id === this.resolved.provider.id &&
      other.resolved.match.from === this.resolved.match.from &&
      other.resolved.match.rawText === this.resolved.match.rawText
    );
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'inline-flex align-middle';
    span.setAttribute('data-looma-inline-widget', this.resolved.provider.id);
    const rendered = this.resolved.provider.render({
      match: this.resolved.match,
      docId: this.docId,
      commit: (changes) => {
        this.ctx.docExtensions.dispatchTransaction({
          docId: this.docId,
          changes,
          origin: `plugin:${this.resolved.provider.pluginId}`,
          addToHistory: true,
        });
      },
      executeCommand: (cmdId, ...args) => this.ctx.commands.execute(cmdId, ...args),
    });
    if (rendered instanceof HTMLElement) {
      span.appendChild(rendered);
    }
    return span;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

/**
 * CodeMirror 6 requires multi-line / block `Decoration.replace({ block: true })`
 * to be supplied by a StateField rather than a ViewPlugin.
 */
function createBlockWidgetsField(
  ctx: PluginContext,
  docId: string,
  getDocPath: () => string | null,
  isLiveEnabled: () => boolean,
  onToggleSource: (from: number, to: number) => void,
) {
  const buildBlocks = (state: EditorState): DecorationSet => {
    if (!isLiveEnabled()) return Decoration.none;
    const docText = state.doc.toString();
    const sel = state.selection.main;
    const { widgets } = ctx.docExtensions.resolveBlockWidgets(docText, getDocPath());
    if (widgets.length === 0) return Decoration.none;

    const sorted = [...widgets].sort((a, b) => a.match.from - b.match.from);
    const builder = new RangeSetBuilder<Decoration>();
    let lastTo = -1;
    for (const w of sorted) {
      if (w.match.from < lastTo) continue;
      // Keep raw source visible while cursor is strictly inside block
      if (sel.from > w.match.from && sel.to < w.match.to) continue;
      builder.add(
        w.match.from,
        w.match.to,
        Decoration.replace({
          block: true,
          widget: new PluginBlockWidget(w, ctx, docId, getDocPath(), (from) =>
            onToggleSource(from, w.match.to),
          ),
        }),
      );
      lastTo = w.match.to;
    }
    return builder.finish();
  };

  return StateField.define<DecorationSet>({
    create(state) {
      return buildBlocks(state);
    },
    update(decos, tr) {
      if (
        tr.docChanged ||
        tr.selection !== null ||
        tr.reconfigured ||
        tr.effects.some((e) => e.is(refreshLiveEffect))
      ) {
        return buildBlocks(tr.state);
      }
      return decos;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

function buildLiveAndWidgetPlugin(
  ctx: PluginContext,
  docId: string,
  getDocPath: () => string | null,
  isLiveEnabled: () => boolean,
) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }

      update(update: ViewUpdate): void {
        if (
          update.docChanged ||
          update.selectionSet ||
          update.viewportChanged ||
          update.transactions.some(
            (t) => t.reconfigured || t.effects.some((e) => e.is(refreshLiveEffect)),
          )
        ) {
          this.decorations = this.build(update.view);
        }
      }

      private build(view: EditorView): DecorationSet {
        const items: Array<{ from: number; to: number; deco: Decoration }> = [];
        const docText = view.state.doc.toString();
        const sel = view.state.selection.main;
        const activeLineNum = view.state.doc.lineAt(sel.head).number;
        const live = isLiveEnabled();

        // Determine active block widget ranges so inline decorators skip replaced blocks
        const blockRanges: Array<{ from: number; to: number }> = [];
        if (live) {
          const { widgets } = ctx.docExtensions.resolveBlockWidgets(docText, getDocPath());
          for (const w of widgets) {
            if (sel.from > w.match.from && sel.to < w.match.to) continue;
            blockRanges.push({ from: w.match.from, to: w.match.to });
          }
        }

        const insideBlockWidget = (pos: number): boolean =>
          blockRanges.some((b) => pos >= b.from && pos <= b.to);

        // 2. Visible line decorations (Live Preview headings, emphasis, code, tasks + Plane C Inline Widgets)
        let inFence = false;
        for (let lineNo = 1; lineNo <= view.state.doc.lines; lineNo++) {
          const line = view.state.doc.line(lineNo);
          if (/^ {0,3}(`{3,}|~{3,})/.test(line.text)) {
            inFence = !inFence;
            continue;
          }
          if (inFence) continue;
          if (line.to < view.viewport.from || line.from > view.viewport.to) continue;
          if (insideBlockWidget(line.from)) continue;

          const isCursorLine = lineNo === activeLineNum;

          // Plane C Inline Widgets
          if (live) {
            const { widgets: inlineWidgets } = ctx.docExtensions.resolveInlineWidgets(
              line.text,
              line.from,
            );
            for (const iw of inlineWidgets) {
              if (sel.from >= iw.match.from && sel.to <= iw.match.to && isCursorLine) continue;
              items.push({
                from: iw.match.from,
                to: iw.match.to,
                deco: Decoration.replace({
                  widget: new PluginInlineWidget(iw, ctx, docId),
                }),
              });
            }
          }

          if (!live) continue;

          // ATX Headings
          const hMatch = /^(#{1,6})(\s+)(.*)$/.exec(line.text);
          if (hMatch) {
            const level = (hMatch[1] ?? '#').length;
            items.push({
              from: line.from,
              to: line.from,
              deco: Decoration.line({ class: `cm-lp-h${level}` }),
            });
            if (!isCursorLine) {
              items.push({
                from: line.from,
                to: line.from + level + (hMatch[2]?.length ?? 1),
                deco: Decoration.mark({ class: 'cm-lp-syntax-muted' }),
              });
            }
          }

          // Blockquote
          if (/^>\s?/.test(line.text)) {
            items.push({
              from: line.from,
              to: line.from,
              deco: Decoration.line({ class: 'cm-lp-quote' }),
            });
          }

          // Task checkbox
          const taskMatch = /^(\s*[-*+]\s+)(\[[ xX]\])/.exec(line.text);
          if (taskMatch && !isCursorLine) {
            const boxStart = line.from + (taskMatch[1]?.length ?? 0);
            const checked = (taskMatch[2] ?? '').toLowerCase() === '[x]';
            items.push({
              from: boxStart,
              to: boxStart + 3,
              deco: Decoration.replace({ widget: new CheckboxWidget(checked, boxStart) }),
            });
          }

          // Inline formatting decorations (bold, italic, strike, inline code, links)
          const inlinePatterns: Array<{ re: RegExp; cls: string; markLen: number }> = [
            { re: /\*\*([^*\n]+)\*\*/g, cls: 'cm-lp-bold', markLen: 2 },
            {
              re: /(?<!\*)\*(?!\*)([^*\s][^*\n]*?)(?<!\s)\*(?!\*)/g,
              cls: 'cm-lp-italic',
              markLen: 1,
            },
            { re: /~~([^~\n]+)~~/g, cls: 'cm-lp-strike', markLen: 2 },
            { re: /`([^`\n]+)`/g, cls: 'cm-lp-code', markLen: 1 },
          ];
          for (const pat of inlinePatterns) {
            let m: RegExpExecArray | null;
            while ((m = pat.re.exec(line.text)) !== null) {
              const start = line.from + m.index;
              const end = start + m[0].length;
              items.push({ from: start, to: end, deco: Decoration.mark({ class: pat.cls }) });
              if (!isCursorLine) {
                items.push({
                  from: start,
                  to: start + pat.markLen,
                  deco: Decoration.mark({ class: 'cm-lp-syntax-muted' }),
                });
                items.push({
                  from: end - pat.markLen,
                  to: end,
                  deco: Decoration.mark({ class: 'cm-lp-syntax-muted' }),
                });
              }
            }
          }

          // Inline Markdown links [text](url)
          const linkRe = /\[([^\]\n]+)\]\(([^)\n]+)\)/g;
          let lm: RegExpExecArray | null;
          while ((lm = linkRe.exec(line.text)) !== null) {
            const start = line.from + lm.index;
            const labelLen = (lm[1] ?? '').length;
            items.push({
              from: start + 1,
              to: start + 1 + labelLen,
              deco: Decoration.mark({ class: 'cm-lp-link' }),
            });
            if (!isCursorLine) {
              items.push({
                from: start,
                to: start + 1,
                deco: Decoration.mark({ class: 'cm-lp-syntax-muted' }),
              });
              items.push({
                from: start + 1 + labelLen,
                to: start + lm[0].length,
                deco: Decoration.mark({ class: 'cm-lp-syntax-muted' }),
              });
            }
          }
        }

        // CM6 RangeSetBuilder requires sorted order (from asc, startSide asc, to asc)
        items.sort((a, b) =>
          a.from !== b.from ? a.from - b.from : a.deco.startSide - b.deco.startSide || a.to - b.to,
        );
        const builder = new RangeSetBuilder<Decoration>();
        let lastReplaceTo = -1;
        for (const it of items) {
          // Guard against overlapping replace decorations
          if (it.from < lastReplaceTo) continue;
          builder.add(it.from, it.to, it.deco);
          if (it.deco.spec.widget && it.to > it.from) {
            lastReplaceTo = it.to;
          }
        }
        return builder.finish();
      }
    },
    { decorations: (v) => v.decorations },
  );
}

/**
 * Resolve relative image sources inside rendered Markdown preview HTML (including .draw.svg).
 */
function MarkdownPreviewPane({
  ctx,
  docId,
  viewMode,
  content,
  docPath,
  findQuery,
  findActiveIdx,
}: {
  readonly ctx: PluginContext;
  readonly docId: string;
  readonly viewMode: DocumentViewMode;
  readonly content: string;
  readonly docPath: string | null;
  readonly findQuery?: {
    query: string;
    caseSensitive: boolean;
    regex: boolean;
    wholeWord: boolean;
  };
  readonly findActiveIdx?: number;
}): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  useLoomaRevision((cb) => ctx.markdownPipeline.onDidChange(cb));

  const safeHtml = useMemo(() => {
    const pre = ctx.markdownPipeline.runStage('pre-parse', content, { docPath });
    const rawHtml = marked.parse(pre, { async: false }) as string;
    const sanitized = DOMPurify.sanitize(rawHtml, {
      USE_PROFILES: { html: true },
      ADD_ATTR: ['open', 'target'],
    });
    return ctx.markdownPipeline.runStage('post-sanitize', sanitized, { docPath });
  }, [content, docPath, ctx]);

  // Post-process local relative images & highlight find matches in preview/reading modes
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const desktop = ctx.services.tryGet(DesktopBridgeToken);

    // Resolve local relative & file:/// images (including .draw.svg) via main-process data URL
    if (desktop) {
      const baseDir = docPath ? docPath.replace(/[\\/][^\\/]+$/, '') : null;
      const imgs = el.querySelectorAll<HTMLImageElement>('img[src]');
      imgs.forEach((img) => {
        const src = img.getAttribute('src') ?? '';
        if (!src || /^https?:|^data:/i.test(src)) return;
        const resolved = src.startsWith('file://')
          ? src
          : baseDir
            ? `${baseDir}/${src.replace(/^\.\//, '')}`
            : null;
        if (!resolved) return;
        void desktop.readImageAsDataUrl(resolved).then((dataUrl) => {
          if (dataUrl) img.src = dataUrl;
        });
      });
    }

    // Highlight search query matches inside reading/split preview
    if (findQuery && findQuery.query) {
      try {
        const esc = findQuery.regex
          ? findQuery.query
          : findQuery.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pat = findQuery.wholeWord ? `\\b${esc}\\b` : esc;
        const re = new RegExp(pat, findQuery.caseSensitive ? 'g' : 'gi');
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        let cur: Node | null;
        while ((cur = walker.nextNode())) nodes.push(cur as Text);
        let hitIndex = 0;
        for (const textNode of nodes) {
          const text = textNode.nodeValue ?? '';
          re.lastIndex = 0;
          if (!re.test(text)) continue;
          re.lastIndex = 0;
          const frag = document.createDocumentFragment();
          let last = 0;
          let m: RegExpExecArray | null;
          while ((m = re.exec(text)) !== null) {
            if (m[0].length === 0) break;
            if (m.index > last)
              frag.appendChild(document.createTextNode(text.slice(last, m.index)));
            const mark = document.createElement('mark');
            mark.className =
              hitIndex === findActiveIdx
                ? 'looma-find-hit looma-find-hit-active'
                : 'looma-find-hit';
            mark.textContent = m[0];
            frag.appendChild(mark);
            hitIndex++;
            last = m.index + m[0].length;
          }
          if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
          textNode.parentNode?.replaceChild(frag, textNode);
        }
        const activeMark = el.querySelector<HTMLElement>('mark.looma-find-hit-active');
        activeMark?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch {
        // Ignore invalid regex during typing
      }
    }

    // Add quiet hover "复制代码" button onto every rendered <pre> code block (after find walker!)
    const preBlocks = el.querySelectorAll<HTMLPreElement>('pre');
    preBlocks.forEach((pre) => {
      if (pre.querySelector('.looma-code-copy-btn')) return;
      const codeEl = pre.querySelector('code');
      const codeText = codeEl ? (codeEl.textContent ?? '') : (pre.textContent ?? '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'looma-code-copy-btn';
      btn.textContent = '复制代码';
      btn.setAttribute('data-looma-code-copy', 'true');
      let resetTimer: number | null = null;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void (async () => {
          if (desktop) {
            await desktop.writeClipboardText(codeText);
          } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
            await navigator.clipboard.writeText(codeText);
          }
          btn.textContent = '已复制 ✓';
          btn.classList.add('is-copied');
          if (resetTimer) window.clearTimeout(resetTimer);
          resetTimer = window.setTimeout(() => {
            btn.textContent = '复制代码';
            btn.classList.remove('is-copied');
          }, 1500);
        })();
      });
      pre.appendChild(btn);
    });
  }, [safeHtml, docPath, findQuery, findActiveIdx, ctx]);

  const handlePreviewContextMenu = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    const targetEl = e.target as HTMLElement | null;
    const preEl = targetEl?.closest('pre') ?? null;
    const codeEl = preEl?.querySelector('code') ?? null;
    const codeText = preEl ? (codeEl ? (codeEl.textContent ?? '') : (preEl.textContent ?? '')) : '';
    const linkEl = targetEl?.closest('a[href]') as HTMLAnchorElement | null;
    const linkHref = linkEl?.getAttribute('href') ?? '';
    const selectedText = window.getSelection()?.toString() ?? '';

    ctx.contextMenu.show(
      'preview',
      {
        docId,
        viewMode,
        selectedText,
        hasSelection: selectedText.length > 0,
        inCodeBlock: Boolean(preEl && codeText.length > 0),
        codeText,
        linkHref,
        previewEl: containerRef.current,
      },
      { x: e.clientX, y: e.clientY },
    );
  };

  return (
    <div
      className="h-full w-full overflow-y-auto"
      style={{ background: 'var(--looma-bg-canvas)' }}
      onContextMenu={handlePreviewContextMenu}
      data-looma-preview-pane="true"
    >
      <article
        ref={containerRef}
        className="looma-markdown"
        dangerouslySetInnerHTML={{ __html: safeHtml }}
      />
    </div>
  );
}

interface EditorController {
  getView(): EditorView | null;
  goToLine(line: number): void;
  wrapSelection(prefix: string, suffix?: string, placeholder?: string): void;
  insertLink(): void;
  insertCodeBlock(): void;
  prefixSelectedLines(prefix: string): void;
  cut(): Promise<void>;
  copy(): Promise<void>;
  paste(): Promise<void>;
  selectAll(): void;
  setSearchHighlights(
    ranges: ReadonlyArray<{ from: number; to: number; active: boolean }>,
    queryState?: {
      query: string;
      caseSensitive: boolean;
      regex: boolean;
      wholeWord: boolean;
      activeIdx: number;
    },
  ): void;
}

function CodeMirrorWorkspaceView({
  ctx,
  docId,
  controllerRef,
}: {
  readonly ctx: PluginContext;
  readonly docId: string;
  readonly controllerRef: React.MutableRefObject<EditorController | null>;
}): React.ReactElement {
  useLoomaRevision((cb) => ctx.documents.onDidChange(cb));
  useLoomaRevision((cb) => ctx.docExtensions.onDidChange(cb));
  useLoomaRevision((cb) => ctx.config.onDidChange(cb));

  const doc = ctx.documents.getDocument(docId);
  const cmHostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const syncingFromModelRef = useRef(false);

  const [splitRatio, setSplitRatio] = useState(0.5);
  const [slashState, setSlashState] = useState<{
    from: number;
    to: number;
    query: string;
    x: number;
    y: number;
    index: number;
  } | null>(null);
  const [bubbleState, setBubbleState] = useState<{
    from: number;
    to: number;
    text: string;
    x: number;
    y: number;
  } | null>(null);
  const [previewFind, setPreviewFind] = useState<{
    query: string;
    caseSensitive: boolean;
    regex: boolean;
    wholeWord: boolean;
    activeIdx: number;
  } | null>(null);

  const lineWrap = Boolean(ctx.config.get('lineWrap', true));
  const showLineNumbers = Boolean(ctx.config.get('showLineNumbers', false));
  const viewMode: DocumentViewMode = doc?.viewMode ?? 'live';

  const wrapComp = useMemo(() => new Compartment(), []);
  const lineNumComp = useMemo(() => new Compartment(), []);
  const liveComp = useMemo(() => new Compartment(), []);

  // Create & tear down CodeMirror 6 instance per document mount
  useEffect(() => {
    const host = cmHostRef.current;
    const currentDoc = ctx.documents.getDocument(docId);
    if (!host || !currentDoc || viewMode === 'reading') return;

    const rebuildLiveExt = () =>
      buildLiveAndWidgetPlugin(
        ctx,
        docId,
        () => ctx.documents.getDocument(docId)?.filePath ?? null,
        () => (ctx.documents.getDocument(docId)?.viewMode ?? 'live') === 'live',
      );

    const blockWidgetsField = createBlockWidgetsField(
      ctx,
      docId,
      () => ctx.documents.getDocument(docId)?.filePath ?? null,
      () => (ctx.documents.getDocument(docId)?.viewMode ?? 'live') === 'live',
      (from, to) => {
        const view = viewRef.current;
        if (!view) return;
        const targetPos = Math.min(from + 1, Math.max(from, to - 1));
        view.dispatch({
          selection: { anchor: targetPos },
          effects: [refreshLiveEffect.of(null), EditorView.scrollIntoView(targetPos)],
        });
        view.focus();
      },
    );

    const state = EditorState.create({
      doc: currentDoc.content,
      selection: {
        anchor: Math.min(currentDoc.selectionAnchor, currentDoc.content.length),
        head: Math.min(currentDoc.selectionHead, currentDoc.content.length),
      },
      extensions: [
        history(),
        bracketMatching(),
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        syntaxHighlighting(loomaHighlightStyle, { fallback: true }),
        searchHighlightField,
        blockWidgetsField,
        wrapComp.of(lineWrap ? EditorView.lineWrapping : []),
        lineNumComp.of(showLineNumbers ? lineNumbers() : []),
        liveComp.of(rebuildLiveExt()),
        // MarkPad Invariant #9: block Insert key overwrite toggle
        keymap.of([
          { key: 'Insert', run: () => true },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.domEventHandlers({
          focus: () => {
            ctx.contextKeys.set('editorFocus', true);
          },
          blur: () => {
            ctx.contextKeys.set('editorFocus', false);
            window.setTimeout(() => {
              setBubbleState(null);
            }, 160);
          },
        }),
        EditorView.updateListener.of((update) => {
          const sel = update.state.selection.main;
          ctx.contextKeys.set('hasSelection', sel.from !== sel.to);

          if (update.docChanged && !syncingFromModelRef.current) {
            const changes: Array<{ from: number; to: number; insert: string }> = [];
            update.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
              changes.push({ from: fromA, to: toA, insert: inserted.toString() });
            });
            syncingFromModelRef.current = true;
            try {
              ctx.documents.applyTransaction({
                docId,
                changes,
                selection: { anchor: sel.anchor, head: sel.head },
                origin: 'cm6',
                addToHistory: false, // CM6 owns live undo history directly
              });
            } finally {
              syncingFromModelRef.current = false;
            }
          } else if (update.selectionSet) {
            ctx.documents.updateViewState(docId, {
              cursorOffset: sel.head,
              selectionAnchor: sel.anchor,
              selectionHead: sel.head,
            });
          }

          // Plane C: Slash `/` menu detection
          if (update.docChanged || update.selectionSet) {
            const line = update.state.doc.lineAt(sel.head);
            const before = line.text.slice(0, sel.head - line.from);
            const slashMatch = /(?:^|\s)\/([a-zA-Z0-9_\u4e00-\u9fa5-]*)$/.exec(before);
            if (slashMatch && sel.empty) {
              const coords = update.view.coordsAtPos(sel.head);
              const query = slashMatch[1] ?? '';
              const from = sel.head - query.length - 1;
              if (coords) {
                setSlashState((prev) => ({
                  from,
                  to: sel.head,
                  query,
                  x: Math.min(coords.left, window.innerWidth - 280),
                  y: Math.min(coords.bottom + 6, window.innerHeight - 240),
                  index: prev?.query === query ? prev.index : 0,
                }));
              }
            } else {
              setSlashState(null);
            }

            // Plane C: Selection floating bubble
            if (!sel.empty && sel.to - sel.from <= 800) {
              const coords = update.view.coordsAtPos(sel.from);
              if (coords) {
                setBubbleState({
                  from: sel.from,
                  to: sel.to,
                  text: update.state.sliceDoc(sel.from, sel.to),
                  x: Math.max(16, Math.min(coords.left, window.innerWidth - 260)),
                  y: Math.max(46, coords.top - 40),
                });
              }
            } else {
              setBubbleState(null);
            }
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    // Restore saved scroll position across shell switches
    if (currentDoc.scrollTop > 0) {
      view.scrollDOM.scrollTop = currentDoc.scrollTop;
    }

    // Wire Plane C unified DocumentTransaction dispatcher straight into CM6 undo stack!
    const txSub = ctx.docExtensions.setTransactionDispatcher((tx: DocumentTransaction) => {
      if (tx.docId !== docId) {
        ctx.documents.applyTransaction(tx);
        return;
      }
      view.dispatch({
        changes: tx.changes.map((c) => ({ from: c.from, to: c.to, insert: c.insert })),
        selection: tx.selection
          ? { anchor: tx.selection.anchor, head: tx.selection.head ?? tx.selection.anchor }
          : undefined,
      });
    });

    const extSub = ctx.docExtensions.onDidChange(() => {
      view.dispatch({
        effects: [liveComp.reconfigure(rebuildLiveExt()), refreshLiveEffect.of(null)],
      });
    });

    controllerRef.current = {
      getView: () => viewRef.current,
      goToLine(lineNo: number) {
        const clamped = Math.max(1, Math.min(view.state.doc.lines, lineNo));
        const line = view.state.doc.line(clamped);
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
        });
        view.focus();
      },
      wrapSelection(prefix: string, suffix = prefix, placeholder = '文本') {
        const sel = view.state.selection.main;
        const selected = view.state.sliceDoc(sel.from, sel.to);
        const inner = selected || placeholder;
        const inserted = `${prefix}${inner}${suffix}`;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: inserted },
          selection: {
            anchor: sel.from + prefix.length,
            head: sel.from + prefix.length + inner.length,
          },
        });
        view.focus();
      },
      insertLink() {
        const sel = view.state.selection.main;
        const selected = view.state.sliceDoc(sel.from, sel.to);
        const built = buildLinkInsertion(selected);
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: built.insert },
          selection: {
            anchor: sel.from + built.selectionStartOffset,
            head: sel.from + built.selectionEndOffset,
          },
        });
        view.focus();
      },
      insertCodeBlock() {
        const sel = view.state.selection.main;
        const selected = view.state.sliceDoc(sel.from, sel.to);
        const fence = computeFenceMarker(selected);
        const inserted = `${fence}\n${selected}\n${fence}`;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: inserted },
          selection: { anchor: sel.from + fence.length + 1 },
        });
        view.focus();
      },
      prefixSelectedLines(prefix: string) {
        const sel = view.state.selection.main;
        const startLine = view.state.doc.lineAt(sel.from).number;
        const endLine = view.state.doc.lineAt(sel.to).number;
        const changes: Array<{ from: number; to: number; insert: string }> = [];
        for (let ln = startLine; ln <= endLine; ln++) {
          const l = view.state.doc.line(ln);
          changes.push({ from: l.from, to: l.from, insert: prefix });
        }
        view.dispatch({ changes });
        view.focus();
      },
      async cut() {
        const sel = view.state.selection.main;
        if (sel.empty) return;
        const text = view.state.sliceDoc(sel.from, sel.to);
        const desktop = ctx.services.tryGet(DesktopBridgeToken);
        if (desktop) await desktop.writeClipboardText(text);
        else if (typeof navigator !== 'undefined' && navigator.clipboard) {
          await navigator.clipboard.writeText(text);
        }
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: '' },
          selection: { anchor: sel.from },
        });
        view.focus();
      },
      async copy() {
        const sel = view.state.selection.main;
        if (sel.empty) return;
        const text = view.state.sliceDoc(sel.from, sel.to);
        const desktop = ctx.services.tryGet(DesktopBridgeToken);
        if (desktop) await desktop.writeClipboardText(text);
        else if (typeof navigator !== 'undefined' && navigator.clipboard) {
          await navigator.clipboard.writeText(text);
        }
        view.focus();
      },
      async paste() {
        const desktop = ctx.services.tryGet(DesktopBridgeToken);
        let text = '';
        if (desktop) text = await desktop.readClipboardText();
        else if (typeof navigator !== 'undefined' && navigator.clipboard) {
          text = await navigator.clipboard.readText();
        }
        if (!text) return;
        const sel = view.state.selection.main;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: text },
          selection: { anchor: sel.from + text.length },
        });
        view.focus();
      },
      selectAll() {
        view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
        view.focus();
      },
      setSearchHighlights(ranges, queryState) {
        view.dispatch({ effects: setSearchHighlightsEffect.of(ranges) });
        setPreviewFind(queryState ?? null);
        const activeRange = ranges.find((r) => r.active);
        if (activeRange) {
          view.dispatch({
            effects: EditorView.scrollIntoView(activeRange.from, { y: 'center' }),
          });
        }
      },
    };

    return () => {
      const scrollTop = view.scrollDOM.scrollTop;
      ctx.documents.updateViewState(docId, { scrollTop });
      txSub.dispose();
      extSub.dispose();
      controllerRef.current = null;
      viewRef.current = null;
      view.destroy();
    };
  }, [docId, viewMode === 'reading']);

  // Keep external disk reloads in sync with live CM6 view
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !doc || syncingFromModelRef.current) return;
    const currentText = view.state.doc.toString();
    if (currentText !== doc.content) {
      syncingFromModelRef.current = true;
      try {
        view.dispatch({
          changes: { from: 0, to: currentText.length, insert: doc.content },
        });
      } finally {
        syncingFromModelRef.current = false;
      }
    }
  }, [doc?.content]);

  // Keep controller available even in Reading mode so Find highlights work in ALL 4 modes
  useEffect(() => {
    if (viewMode !== 'reading') return;
    controllerRef.current = {
      getView: () => null,
      goToLine() {},
      wrapSelection() {},
      insertLink() {},
      insertCodeBlock() {},
      prefixSelectedLines() {},
      async cut() {},
      async copy() {},
      async paste() {},
      selectAll() {},
      setSearchHighlights(_ranges, queryState) {
        setPreviewFind(queryState ?? null);
      },
    };
    return () => {
      controllerRef.current = null;
    };
  }, [viewMode, controllerRef]);

  // Reconfigure wrap, line numbers & live decorations cleanly on option or mode change
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        wrapComp.reconfigure(lineWrap ? EditorView.lineWrapping : []),
        lineNumComp.reconfigure(showLineNumbers ? lineNumbers() : []),
        refreshLiveEffect.of(null),
      ],
    });
  }, [lineWrap, showLineNumbers, viewMode]);

  const slashItems: ReadonlyArray<ISlashMenuItem> = slashState
    ? ctx.docExtensions.getSlashMenuItems(slashState.query)
    : [];
  const pluginBubbles: ReadonlyArray<ISelectionBubbleItem> = bubbleState
    ? ctx.docExtensions.getSelectionBubbleItems()
    : [];

  // Keyboard navigation for Slash `/` menu
  useEffect(() => {
    if (!slashState || slashItems.length === 0) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashState((prev) =>
          prev ? { ...prev, index: (prev.index + 1) % slashItems.length } : null,
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashState((prev) =>
          prev
            ? { ...prev, index: (prev.index - 1 + slashItems.length) % slashItems.length }
            : null,
        );
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = slashItems[slashState.index];
        if (chosen) {
          const range = { from: slashState.from, to: slashState.to };
          setSlashState(null);
          void chosen.execute({
            docId,
            range,
            dispatch: (tx) => ctx.docExtensions.dispatchTransaction(tx),
            executeCommand: (id, ...args) => ctx.commands.execute(id, ...args),
          });
        }
      } else if (e.key === 'Escape') {
        setSlashState(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [slashState, slashItems, docId, ctx]);

  // Pixel-rounded split pane drag resizer (MarkPad Invariant #12)
  const startSplitDrag = (e: React.MouseEvent): void => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent): void => {
      const px = Math.round(Math.max(220, Math.min(rect.width - 220, ev.clientX - rect.left)));
      setSplitRatio(px / rect.width);
    };
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (!doc) return <div />;

  if (viewMode === 'reading') {
    return (
      <MarkdownPreviewPane
        ctx={ctx}
        docId={doc.id}
        viewMode={viewMode}
        content={doc.content}
        docPath={doc.filePath}
        findQuery={previewFind ?? undefined}
        findActiveIdx={previewFind?.activeIdx}
      />
    );
  }

  const handleEditorContextMenu = (e: React.MouseEvent<HTMLDivElement>): void => {
    // Allow interactive widget inputs inside the editor to fall back to input menu if needed
    const t = e.target as HTMLElement | null;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    e.stopPropagation();
    const view = viewRef.current;
    const sel = view?.state.selection.main;
    const selectedText = sel && !sel.empty && view ? view.state.sliceDoc(sel.from, sel.to) : '';
    ctx.contextMenu.show(
      'editor',
      {
        docId: doc.id,
        viewMode,
        selectedText,
        hasSelection: selectedText.length > 0,
      },
      { x: e.clientX, y: e.clientY },
    );
  };

  return (
    <div ref={splitContainerRef} className="relative flex h-full w-full overflow-hidden">
      {/* CodeMirror 6 Editor Pane */}
      <div
        className={`looma-cm-host min-w-0 ${viewMode === 'split' ? 'looma-cm-fullwidth' : ''}`}
        style={{
          width: viewMode === 'split' ? `${Math.round(splitRatio * 1000) / 10}%` : '100%',
        }}
        ref={cmHostRef}
        onContextMenu={handleEditorContextMenu}
        data-looma-editor="cm6"
        data-looma-view-mode={viewMode}
      />

      {/* Split Divider + Strict CommonMark / GFM Preview Pane */}
      {viewMode === 'split' && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={startSplitDrag}
            className="w-1 shrink-0 cursor-col-resize transition-colors hover:bg-[var(--looma-accent)]"
            style={{ background: 'var(--looma-border-subtle)' }}
          />
          <div className="min-w-0 flex-1 overflow-hidden">
            <MarkdownPreviewPane
              ctx={ctx}
              docId={doc.id}
              viewMode={viewMode}
              content={doc.content}
              docPath={doc.filePath}
              findQuery={previewFind ?? undefined}
              findActiveIdx={previewFind?.activeIdx}
            />
          </div>
        </>
      )}

      {/* Plane C: Slash `/` Command Popup */}
      {slashState && slashItems.length > 0 && (
        <div
          className="fixed z-40 w-64 overflow-hidden rounded-lg py-1 shadow-xl"
          style={{
            left: `${slashState.x}px`,
            top: `${slashState.y}px`,
            background: 'var(--looma-bg-elevated)',
            border: '1px solid var(--looma-border-strong)',
          }}
          data-looma-slash-menu="true"
        >
          {slashItems.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                const range = { from: slashState.from, to: slashState.to };
                setSlashState(null);
                void item.execute({
                  docId,
                  range,
                  dispatch: (tx) => ctx.docExtensions.dispatchTransaction(tx),
                  executeCommand: (id, ...args) => ctx.commands.execute(id, ...args),
                });
              }}
              className="flex w-full flex-col px-3 py-1.5 text-left text-xs transition-colors"
              style={{
                background: idx === slashState.index ? 'var(--looma-accent-soft)' : 'transparent',
                color: idx === slashState.index ? 'var(--looma-accent)' : 'var(--looma-fg-primary)',
              }}
            >
              <span className="font-medium">{item.label}</span>
              {item.description && (
                <span className="text-[10px]" style={{ color: 'var(--looma-fg-muted)' }}>
                  {item.description}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {/* Plane C: Selection Floating Bubble */}
      {bubbleState && (
        <div
          className="fixed z-40 flex items-center gap-0.5 rounded-lg px-1.5 py-1 shadow-xl"
          style={{
            left: `${bubbleState.x}px`,
            top: `${bubbleState.y}px`,
            background: 'var(--looma-bg-elevated)',
            border: '1px solid var(--looma-border-strong)',
          }}
          data-looma-selection-bubble="true"
        >
          <button
            type="button"
            title="加粗 (Ctrl+B)"
            onMouseDown={(e) => {
              e.preventDefault();
              controllerRef.current?.wrapSelection('**');
            }}
            className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
          >
            <Bold size={13} />
          </button>
          <button
            type="button"
            title="斜体 (Ctrl+I)"
            onMouseDown={(e) => {
              e.preventDefault();
              controllerRef.current?.wrapSelection('*');
            }}
            className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
          >
            <Italic size={13} />
          </button>
          <button
            type="button"
            title="行内代码 (Ctrl+`)"
            onMouseDown={(e) => {
              e.preventDefault();
              controllerRef.current?.wrapSelection('`');
            }}
            className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
          >
            <Code size={13} />
          </button>
          <button
            type="button"
            title="插入链接 (Ctrl+K)"
            onMouseDown={(e) => {
              e.preventDefault();
              controllerRef.current?.insertLink();
            }}
            className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
          >
            <Link2 size={13} />
          </button>
          {pluginBubbles.map((item) => (
            <button
              key={item.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                void item.execute({
                  docId,
                  from: bubbleState.from,
                  to: bubbleState.to,
                  selectedText: bubbleState.text,
                  dispatch: (tx) => ctx.docExtensions.dispatchTransaction(tx),
                  executeCommand: (id, ...args) => ctx.commands.execute(id, ...args),
                });
              }}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium hover:bg-[var(--looma-bg-hover)]"
              style={{ color: 'var(--looma-accent)' }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    const controllerRef: React.MutableRefObject<EditorController | null> = { current: null };

    // Register primary Markdown ViewProvider (Plane D / IEditorProvider)
    ctx.subscriptions.add(
      ctx.views.register({
        id: 'builtin.editor-cm6',
        pluginId: manifest.id,
        displayName: 'Markdown 编辑器',
        supportedExtensions: ['.md', '.markdown', '.mdown', '.mkd', '.mkdn', '.mdx', '.txt'],
        priority: 100,
        mount({ container, doc }) {
          const el = container as HTMLElement;
          const root: Root = createRoot(el);
          root.render(
            <CodeMirrorWorkspaceView ctx={ctx} docId={doc.id} controllerRef={controllerRef} />,
          );
          return toDisposable(() => {
            root.unmount();
          });
        },
      }),
    );

    // Register built-in Markdown Slash `/` menu items
    const builtinSlashes: Array<Omit<ISlashMenuItem, 'pluginId'>> = [
      {
        id: 'slash.h1',
        label: '一级标题 (H1)',
        keywords: ['h1', 'heading', 'biaoti', '标题'],
        description: '# 大标题',
        order: 10,
        execute: ({ docId, range, dispatch }) =>
          dispatch({
            docId,
            changes: [{ from: range.from, to: range.to, insert: '# ' }],
            selection: { anchor: range.from + 2 },
            origin: 'slash',
          }),
      },
      {
        id: 'slash.h2',
        label: '二级标题 (H2)',
        keywords: ['h2', 'heading', 'biaoti', '标题'],
        description: '## 章节标题',
        order: 11,
        execute: ({ docId, range, dispatch }) =>
          dispatch({
            docId,
            changes: [{ from: range.from, to: range.to, insert: '## ' }],
            selection: { anchor: range.from + 3 },
            origin: 'slash',
          }),
      },
      {
        id: 'slash.task',
        label: '待办任务列表',
        keywords: ['todo', 'task', 'checkbox', '任务'],
        description: '- [ ] 待办事项',
        order: 12,
        execute: ({ docId, range, dispatch }) =>
          dispatch({
            docId,
            changes: [{ from: range.from, to: range.to, insert: '- [ ] ' }],
            selection: { anchor: range.from + 6 },
            origin: 'slash',
          }),
      },
      {
        id: 'slash.code',
        label: '代码块',
        keywords: ['code', 'fence', 'daima', '代码'],
        description: '``` 代码围栏',
        order: 13,
        execute: ({ docId, range, dispatch }) =>
          dispatch({
            docId,
            changes: [{ from: range.from, to: range.to, insert: '```\n\n```' }],
            selection: { anchor: range.from + 4 },
            origin: 'slash',
          }),
      },
      {
        id: 'slash.table',
        label: '标准 GFM 表格',
        keywords: ['table', 'biaoge', '表格'],
        description: '插入 2 列标准 Markdown 表格',
        order: 14,
        execute: ({ docId, range, dispatch }) =>
          dispatch({
            docId,
            changes: [
              {
                from: range.from,
                to: range.to,
                insert: '| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |',
              },
            ],
            selection: { anchor: range.from + 2 },
            origin: 'slash',
          }),
      },
    ];
    for (const item of builtinSlashes) {
      ctx.subscriptions.add(
        ctx.docExtensions.registerSlashMenuItem({ ...item, pluginId: manifest.id }),
      );
    }

    // Editor navigation, search highlight bridge & formatting commands
    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'editor.goToLine', title: '跳转到指定行', category: '编辑', when: 'hasActiveDoc' },
        (lineNo: unknown) => {
          if (typeof lineNo === 'number') controllerRef.current?.goToLine(lineNo);
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'editor.setSearchHighlights', title: '设置查找高亮区间', category: '编辑' },
        (ranges: unknown, queryState?: unknown) => {
          controllerRef.current?.setSearchHighlights(
            Array.isArray(ranges) ? ranges : [],
            queryState as
              | {
                  query: string;
                  caseSensitive: boolean;
                  regex: boolean;
                  wholeWord: boolean;
                  activeIdx: number;
                }
              | undefined,
          );
        },
        manifest.id,
      ),
    );

    const regFmt = (id: string, title: string, combo: string, fn: () => void): void => {
      ctx.subscriptions.add(
        ctx.commands.register(
          { id, title, category: '格式', when: 'editorFocus', defaultKeybinding: combo },
          fn,
          manifest.id,
        ),
      );
      if (combo) {
        ctx.subscriptions.add(
          ctx.keybindings.registerDefault(id, combo, {
            when: 'editorFocus',
            pluginId: manifest.id,
          }),
        );
      }
    };

    regFmt('fmt.bold', '加粗', 'CmdOrCtrl+B', () => controllerRef.current?.wrapSelection('**'));
    regFmt('fmt.italic', '斜体', 'CmdOrCtrl+I', () => controllerRef.current?.wrapSelection('*'));
    regFmt('fmt.strike', '删除线', 'CmdOrCtrl+D', () => controllerRef.current?.wrapSelection('~~'));
    regFmt('fmt.code', '行内代码', 'CmdOrCtrl+`', () => controllerRef.current?.wrapSelection('`'));
    regFmt('fmt.link', '插入链接', 'CmdOrCtrl+K', () => controllerRef.current?.insertLink());
    regFmt('fmt.codeblock', '插入代码块', 'CmdOrCtrl+Shift+C', () =>
      controllerRef.current?.insertCodeBlock(),
    );
    regFmt('fmt.quote', '引用块', 'CmdOrCtrl+Shift+Q', () =>
      controllerRef.current?.prefixSelectedLines('> '),
    );
    regFmt('fmt.ul', '无序列表', 'CmdOrCtrl+Shift+U', () =>
      controllerRef.current?.prefixSelectedLines('- '),
    );
    regFmt('fmt.ol', '有序列表', 'CmdOrCtrl+Shift+O', () =>
      controllerRef.current?.prefixSelectedLines('1. '),
    );
    regFmt('fmt.task', '任务列表', '', () => controllerRef.current?.prefixSelectedLines('- [ ] '));

    // View mode shortcuts
    const setMode = (mode: DocumentViewMode): void => {
      const doc = ctx.documents.getActiveDocument();
      if (doc) ctx.documents.updateViewState(doc.id, { viewMode: mode });
    };
    const modeDefs: Array<{ mode: DocumentViewMode; title: string; key: string }> = [
      { mode: 'live', title: '切换到单栏实时预览模式', key: 'CmdOrCtrl+1' },
      { mode: 'split', title: '切换到左右分屏模式', key: 'CmdOrCtrl+2' },
      { mode: 'source', title: '切换到纯源码模式', key: 'CmdOrCtrl+3' },
      { mode: 'reading', title: '切换到纯阅读模式', key: 'CmdOrCtrl+4' },
    ];
    for (const def of modeDefs) {
      const id = `view.mode.${def.mode}`;
      ctx.subscriptions.add(
        ctx.commands.register(
          {
            id,
            title: def.title,
            category: '视图',
            when: 'hasActiveDoc',
            defaultKeybinding: def.key,
          },
          () => setMode(def.mode),
          manifest.id,
        ),
      );
      ctx.subscriptions.add(
        ctx.keybindings.registerDefault(id, def.key, {
          when: 'hasActiveDoc',
          pluginId: manifest.id,
        }),
      );
    }

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'view.toggleWrap',
          title: '切换自动换行',
          category: '视图',
          defaultKeybinding: 'Alt+Z',
        },
        () => {
          ctx.config.set('lineWrap', !ctx.config.get('lineWrap', true));
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('view.toggleWrap', 'Alt+Z', { pluginId: manifest.id }),
    );

    ctx.subscriptions.add(
      ctx.settings.registerSection({
        id: 'section.editor',
        pluginId: manifest.id,
        title: '编辑器行为',
        order: 20,
        fields: [
          {
            key: 'lineWrap',
            label: '自动换行 (Alt+Z)',
            description: '超出编辑区宽度时自动折行',
            kind: 'boolean',
            defaultValue: true,
          },
          {
            key: 'showLineNumbers',
            label: '显示行号',
            description: '在编辑器左侧装订线显示行号',
            kind: 'boolean',
            defaultValue: false,
          },
        ],
      }),
    );

    // Helper for clipboard writes in preview context menu
    const writeClipboard = async (text: string): Promise<void> => {
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      if (desktop) await desktop.writeClipboardText(text);
      else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
    };

    // Plane B: Editor right-click context menu items
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.cut',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '剪切',
        shortcut: 'Ctrl+X',
        group: '10.clipboard',
        order: 10,
        isEnabled: (t) => Boolean(t.hasSelection),
        action: () => controllerRef.current?.cut(),
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.copy',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '复制',
        shortcut: 'Ctrl+C',
        group: '10.clipboard',
        order: 20,
        isEnabled: (t) => Boolean(t.hasSelection),
        action: () => controllerRef.current?.copy(),
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.paste',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '粘贴',
        shortcut: 'Ctrl+V',
        group: '10.clipboard',
        order: 30,
        action: () => controllerRef.current?.paste(),
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.selectAll',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '全选',
        shortcut: 'Ctrl+A',
        group: '10.clipboard',
        order: 40,
        action: () => controllerRef.current?.selectAll(),
      }),
    );

    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.bold',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '加粗',
        shortcut: 'Ctrl+B',
        group: '20.format',
        order: 10,
        action: () => controllerRef.current?.wrapSelection('**'),
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.italic',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '斜体',
        shortcut: 'Ctrl+I',
        group: '20.format',
        order: 20,
        action: () => controllerRef.current?.wrapSelection('*'),
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.code',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '行内代码',
        shortcut: 'Ctrl+`',
        group: '20.format',
        order: 30,
        action: () => controllerRef.current?.wrapSelection('`'),
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.link',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '插入链接',
        shortcut: 'Ctrl+K',
        group: '20.format',
        order: 40,
        action: () => controllerRef.current?.insertLink(),
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.codeblock',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '插入代码块',
        shortcut: 'Ctrl+Shift+C',
        group: '20.format',
        order: 50,
        action: () => controllerRef.current?.insertCodeBlock(),
      }),
    );

    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.find',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '在当前文档查找',
        shortcut: 'Ctrl+F',
        group: '30.tools',
        order: 10,
        action: async () => {
          if (ctx.commands.has('edit.find')) await ctx.commands.execute('edit.find');
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'editor.ctx.toggleWrap',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '切换自动换行',
        shortcut: 'Alt+Z',
        group: '30.tools',
        order: 20,
        action: async () => {
          await ctx.commands.execute('view.toggleWrap');
        },
      }),
    );

    // Plane B: Rendered Preview / Reading Mode right-click context menu items
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'preview.ctx.copySelection',
        menuId: 'preview',
        pluginId: manifest.id,
        label: '复制选中文本',
        shortcut: 'Ctrl+C',
        group: '10.copy',
        order: 10,
        isEnabled: (t) => Boolean(t.hasSelection),
        action: async (t) => {
          const text = String(t.selectedText ?? '');
          if (text) {
            await writeClipboard(text);
            ctx.notifications.notify('info', '已复制选中文本');
          }
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'preview.ctx.copyCodeBlock',
        menuId: 'preview',
        pluginId: manifest.id,
        label: '复制整个代码块',
        group: '10.copy',
        order: 20,
        isVisible: (t) => Boolean(t.inCodeBlock),
        action: async (t) => {
          const code = String(t.codeText ?? '');
          if (code) {
            await writeClipboard(code);
            ctx.notifications.notify('success', '已复制代码块内容');
          }
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'preview.ctx.copyLink',
        menuId: 'preview',
        pluginId: manifest.id,
        label: '复制链接地址',
        group: '15.link',
        order: 10,
        isVisible: (t) => typeof t.linkHref === 'string' && t.linkHref.length > 0,
        action: async (t) => {
          const href = String(t.linkHref ?? '');
          if (href) {
            await writeClipboard(href);
            ctx.notifications.notify('info', '已复制链接地址');
          }
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'preview.ctx.openLink',
        menuId: 'preview',
        pluginId: manifest.id,
        label: '在浏览器中打开链接',
        group: '15.link',
        order: 20,
        isVisible: (t) => typeof t.linkHref === 'string' && /^https?:/i.test(t.linkHref),
        action: async (t) => {
          const href = String(t.linkHref ?? '');
          if (href) await ctx.services.tryGet(DesktopBridgeToken)?.openExternalUrl(href);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'preview.ctx.selectAll',
        menuId: 'preview',
        pluginId: manifest.id,
        label: '全选预览内容',
        shortcut: 'Ctrl+A',
        group: '20.select',
        order: 10,
        action: (t) => {
          const el = t.previewEl as HTMLElement | null | undefined;
          if (!el) return;
          const range = document.createRange();
          range.selectNodeContents(el);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'preview.ctx.find',
        menuId: 'preview',
        pluginId: manifest.id,
        label: '在当前文档查找',
        shortcut: 'Ctrl+F',
        group: '30.nav',
        order: 10,
        action: async () => {
          if (ctx.commands.has('edit.find')) await ctx.commands.execute('edit.find');
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'preview.ctx.switchToLive',
        menuId: 'preview',
        pluginId: manifest.id,
        label: '切换到实时编辑模式',
        shortcut: 'Ctrl+1',
        group: '30.nav',
        order: 20,
        isVisible: (t) => t.viewMode === 'reading',
        action: async () => {
          await ctx.commands.execute('view.mode.live');
        },
      }),
    );
  },
};
