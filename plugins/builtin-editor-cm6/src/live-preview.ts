import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Text,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  gutter,
  GutterMarker,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { HighlightStyle, syntaxTree } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import {
  extractFrontmatter,
  type GutterAction,
  type PluginContext,
  type ResolvedBlockWidget,
  type ResolvedInlineWidget,
} from '@looma/plugin-sdk';

/**
 * Theme-adaptive CodeMirror 6 syntax highlighting driven by `--looma-*` CSS variables.
 */
export const loomaHighlightStyle = HighlightStyle.define([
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
  { tag: [t.string, t.special(t.string)], color: 'var(--looma-tok-string, #047857)' },
  { tag: [t.number, t.bool, t.atom], color: 'var(--looma-tok-number, #B45309)' },
  { tag: [t.comment, t.meta], color: 'var(--looma-fg-muted)', fontStyle: 'italic' },
  {
    tag: [t.function(t.variableName), t.className, t.typeName],
    color: 'var(--looma-tok-func, #0369A1)',
  },
  { tag: t.monospace, fontFamily: 'var(--looma-font-mono)', color: 'var(--looma-syntax-code-fg)' },
  { tag: t.processingInstruction, color: 'var(--looma-fg-muted)' },
]);

export const setSearchHighlightsEffect =
  StateEffect.define<ReadonlyArray<{ from: number; to: number; active: boolean }>>();
export const refreshLiveEffect = StateEffect.define<null>();

export const searchHighlightField = StateField.define<DecorationSet>({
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

/**
 * Check whether a document position lies inside a Lezer code node (FencedCode / CodeBlock / InlineCode).
 */
export function isPosInsideCode(state: EditorState, pos: number): boolean {
  let cur: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(
    state,
  ).resolveInner(pos, -1);
  while (cur) {
    if (cur.name === 'FencedCode' || cur.name === 'CodeBlock' || cur.name === 'InlineCode') {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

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
  private readonly locale: string;

  constructor(
    private readonly resolved: ResolvedBlockWidget,
    private readonly ctx: PluginContext,
    private readonly docId: string,
    private readonly docPath: string | null,
    private readonly onToggleSource: (from: number, to: number) => void,
  ) {
    super();
    this.locale = ctx.i18n.getLocale();
  }

  override eq(other: PluginBlockWidget): boolean {
    return (
      other.resolved.provider.id === this.resolved.provider.id &&
      other.resolved.match.from === this.resolved.match.from &&
      other.resolved.match.rawText === this.resolved.match.rawText &&
      other.onToggleSource === this.onToggleSource &&
      other.locale === this.locale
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
    const srcText = this.ctx.i18n.t('widget.source');
    sourceBtn.textContent = srcText === 'widget.source' ? '源码' : srcText;
    sourceBtn.className =
      'absolute top-2 right-2 z-10 rounded px-1.5 py-0.5 text-[10px] opacity-60 hover:opacity-100';
    sourceBtn.style.background = 'var(--looma-bg-sidebar)';
    sourceBtn.style.color = 'var(--looma-fg-secondary)';
    sourceBtn.style.border = '1px solid var(--looma-border-subtle)';
    sourceBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onToggleSource(this.resolved.match.from, this.resolved.match.to);
    });
    wrapper.appendChild(sourceBtn);

    let rendered: unknown = null;
    try {
      rendered = this.resolved.provider.render({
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
        toggleSource: () => this.onToggleSource(this.resolved.match.from, this.resolved.match.to),
      });
    } catch (err) {
      // B-09: Isolate crashing third-party block widgets so CM6 never breaks
      const errBox = document.createElement('div');
      errBox.className = 'p-3 text-xs';
      errBox.style.color = 'var(--looma-danger, #DC2626)';
      errBox.textContent = `Widget "${this.resolved.provider.id}" error: ${err instanceof Error ? err.message : String(err)}`;
      rendered = errBox;
    }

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
  private readonly locale: string;

  constructor(
    private readonly resolved: ResolvedInlineWidget,
    private readonly ctx: PluginContext,
    private readonly docId: string,
  ) {
    super();
    this.locale = ctx.i18n.getLocale();
  }

  override eq(other: PluginInlineWidget): boolean {
    return (
      other.resolved.provider.id === this.resolved.provider.id &&
      other.resolved.match.from === this.resolved.match.from &&
      other.resolved.match.rawText === this.resolved.match.rawText &&
      other.locale === this.locale
    );
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'inline-flex align-middle';
    span.setAttribute('data-looma-inline-widget', this.resolved.provider.id);
    let rendered: unknown = null;
    try {
      rendered = this.resolved.provider.render({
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
    } catch (err) {
      // B-09: Isolate crashing third-party inline widgets cleanly
      const errSpan = document.createElement('span');
      errSpan.className = 'rounded px-1 text-[11px]';
      errSpan.style.color = 'var(--looma-danger, #DC2626)';
      errSpan.textContent = `[widget error: ${this.resolved.provider.id}]`;
      errSpan.title = err instanceof Error ? err.message : String(err);
      rendered = errSpan;
    }
    if (rendered instanceof HTMLElement) {
      span.appendChild(rendered);
    }
    return span;
  }

  override destroy(dom: HTMLElement): void {
    // B-09: Trigger RAII `__loomaDispose` for inline widgets on unmount
    const child = dom.firstElementChild as (HTMLElement & { __loomaDispose?: () => void }) | null;
    child?.__loomaDispose?.();
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

interface CachedDocScan {
  readonly epoch: number;
  readonly docPath: string | null;
  readonly widgets: ReadonlyArray<ResolvedBlockWidget>;
  readonly fmEndLine: number;
}

let docScanEpoch = 0;
// Shared per-CM6-Text cache so `StateField` and `ViewPlugin` NEVER scan `doc.toString()` twice,
// and cursor moves / viewport scrolls reuse cached matches in O(1)!
const docScanCache = new WeakMap<Text, CachedDocScan>();

export function bumpLiveScanEpoch(): void {
  docScanEpoch++;
}

function getCachedDocScan(doc: Text, ctx: PluginContext, docPath: string | null): CachedDocScan {
  const hit = docScanCache.get(doc);
  if (hit && hit.epoch === docScanEpoch && hit.docPath === docPath) {
    return hit;
  }
  const docText = doc.toString();
  const { widgets } = ctx.docExtensions.resolveBlockWidgets(docText, docPath);
  const fm = extractFrontmatter(docText);
  const fmEndLine = fm ? Math.min(fm.lineCount, doc.lines) : 0;
  const entry: CachedDocScan = { epoch: docScanEpoch, docPath, widgets, fmEndLine };
  docScanCache.set(doc, entry);
  return entry;
}

/**
 * CodeMirror 6 requires multi-line `Decoration.replace({ block: true })` to come from a StateField.
 * Tracks `expandedBlocks` so clicking "源码" or moving into a block allows pressing Home/End
 * on the opening/closing delimiter lines without snapping back to widget prematurely (fixes M12).
 */
export function createBlockWidgetsField(
  ctx: PluginContext,
  docId: string,
  getDocPath: () => string | null,
  isLiveEnabled: () => boolean,
  expandedBlocks: Set<number>,
  onToggleSource: (from: number, to: number) => void,
) {
  const buildBlocks = (state: EditorState): DecorationSet => {
    if (!isLiveEnabled()) return Decoration.none;
    const sel = state.selection.main;
    const { widgets } = getCachedDocScan(state.doc, ctx, getDocPath());
    if (widgets.length === 0) return Decoration.none;

    // Collect code block ranges from Lezer AST so block widgets never hijack fenced code blocks (M6)
    const codeRanges: Array<{ from: number; to: number }> = [];
    syntaxTree(state).iterate({
      enter(node) {
        if (node.name === 'FencedCode' || node.name === 'CodeBlock') {
          codeRanges.push({ from: node.from, to: node.to });
          return false;
        }
        return undefined;
      },
    });
    const inCode = (from: number, to: number): boolean =>
      codeRanges.some((r) => from >= r.from && to <= r.to);

    const sorted = [...widgets].sort((a, b) => a.match.from - b.match.from);
    const builder = new RangeSetBuilder<Decoration>();
    let lastTo = -1;

    for (const w of sorted) {
      if (w.match.from < lastTo) continue;
      if (inCode(w.match.from, w.match.to)) continue;

      const strictlyInside = sel.from > w.match.from && sel.to < w.match.to;
      const touchingBounds = sel.from >= w.match.from && sel.to <= w.match.to;

      if (strictlyInside) {
        expandedBlocks.add(w.match.from);
        continue;
      }
      if (expandedBlocks.has(w.match.from) && touchingBounds) {
        // Keep raw source open while user edits boundary lines (e.g. pressing Home on `:::`)
        continue;
      }
      expandedBlocks.delete(w.match.from);

      builder.add(
        w.match.from,
        w.match.to,
        Decoration.replace({
          block: true,
          widget: new PluginBlockWidget(w, ctx, docId, getDocPath(), onToggleSource),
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
      // B-09: Remap expandedBlocks offsets across document edits so typing above an expanded block preserves state
      if (tr.docChanged && expandedBlocks.size > 0) {
        const remapped = new Set<number>();
        for (const pos of expandedBlocks) {
          remapped.add(tr.changes.mapPos(pos, 1));
        }
        expandedBlocks.clear();
        for (const p of remapped) expandedBlocks.add(p);
      }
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

/**
 * Lezer AST-powered Live Preview & Plane C Inline Widget ViewPlugin.
 * Eliminates regex-based nesting/escape/code-span collisions (fixes M1–M6, M9).
 */
export function buildLivePreviewPlugin(
  ctx: PluginContext,
  docId: string,
  getDocPath: () => string | null,
  isLiveEnabled: () => boolean,
  expandedBlocks: Set<number>,
): Extension {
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
        const state = view.state;
        const doc = state.doc;
        const sel = state.selection.main;
        const items: Array<{ from: number; to: number; deco: Decoration }> = [];

        // Reuse cached frontmatter & block widget scan (zero duplicate doc.toString() per keystroke/scroll!)
        const cachedScan = getCachedDocScan(doc, ctx, getDocPath());
        const fmEndLine = cachedScan.fmEndLine;
        const fmEndPos = fmEndLine > 0 ? doc.line(fmEndLine).to : -1;
        // Apply `.cm-lp-frontmatter` in ALL CM6 modes (live, split-left, source) so Lezer's SetextHeading2
        // never renders YAML Frontmatter in bold 700 weight (Fixes P2-2 across all modes).
        if (fmEndLine > 0) {
          for (let ln = 1; ln <= fmEndLine; ln++) {
            const l = doc.line(ln);
            items.push({
              from: l.from,
              to: l.from,
              deco: Decoration.line({ class: 'cm-lp-frontmatter' }),
            });
          }
        }

        if (!isLiveEnabled()) {
          if (items.length === 0) return Decoration.none;
          const builder = new RangeSetBuilder<Decoration>();
          for (const it of items) builder.add(it.from, it.to, it.deco);
          return builder.finish();
        }

        const activeLineNum = doc.lineAt(sel.head).number;

        // Active block widget ranges (to avoid decorating lines owned by block widgets)
        const blockRanges: Array<{ from: number; to: number }> = [];
        for (const w of cachedScan.widgets) {
          const strictlyInside = sel.from > w.match.from && sel.to < w.match.to;
          const touching = sel.from >= w.match.from && sel.to <= w.match.to;
          if (strictlyInside || (expandedBlocks.has(w.match.from) && touching)) continue;
          blockRanges.push({ from: w.match.from, to: w.match.to });
        }
        const insideBlockWidget = (pos: number): boolean =>
          blockRanges.some((b) => pos >= b.from && pos <= b.to);

        // Forbidden ranges for Plane C inline widgets (fenced/indented code, inline code, links, images)
        const forbiddenInlineRanges: Array<{ from: number; to: number }> = [];

        const isRangeOnCursorLine = (from: number, to: number): boolean => {
          const startLine = doc.lineAt(from).number;
          const endLine = doc.lineAt(Math.max(from, to - 1)).number;
          return activeLineNum >= startLine && activeLineNum <= endLine;
        };

        const addMark = (from: number, to: number, cls: string): void => {
          if (to > from && !insideBlockWidget(from)) {
            items.push({ from, to, deco: Decoration.mark({ class: cls }) });
          }
        };

        const headingClassMap: Record<string, string> = {
          ATXHeading1: 'cm-lp-h1',
          ATXHeading2: 'cm-lp-h2',
          ATXHeading3: 'cm-lp-h3',
          ATXHeading4: 'cm-lp-h4',
          ATXHeading5: 'cm-lp-h5',
          ATXHeading6: 'cm-lp-h6',
          SetextHeading1: 'cm-lp-h1',
          SetextHeading2: 'cm-lp-h2',
        };

        // Walk visible Lezer CommonMark/GFM AST
        for (const { from: vpFrom, to: vpTo } of view.visibleRanges) {
          syntaxTree(state).iterate({
            from: vpFrom,
            to: vpTo,
            enter: (node) => {
              const { name, from, to } = node;
              if (insideBlockWidget(from)) return false;
              if (fmEndPos >= 0 && from <= fmEndPos) {
                if (to <= fmEndPos) return false;
                return undefined;
              }

              if (name === 'FencedCode' || name === 'CodeBlock' || name === 'HTMLBlock') {
                forbiddenInlineRanges.push({ from, to });
                if (name === 'FencedCode') {
                  const startLine = doc.lineAt(from).number;
                  const endLine = doc.lineAt(Math.max(from, to - 1)).number;
                  for (let ln = startLine; ln <= endLine; ln++) {
                    const l = doc.line(ln);
                    const cls = [
                      'cm-lp-codeblock-line',
                      ln === startLine ? 'cm-lp-codeblock-start' : '',
                      ln === endLine ? 'cm-lp-codeblock-end' : '',
                    ]
                      .filter(Boolean)
                      .join(' ');
                    items.push({ from: l.from, to: l.from, deco: Decoration.line({ class: cls }) });
                  }
                }
                return false; // Never apply inline markdown styling inside code blocks! (Fixes M1/M2/M3)
              }

              if (name === 'InlineCode') {
                forbiddenInlineRanges.push({ from, to });
                addMark(from, to, 'cm-lp-code');
                if (!isRangeOnCursorLine(from, to)) {
                  const first = node.node.firstChild;
                  const last = node.node.lastChild;
                  if (first?.name === 'CodeMark')
                    addMark(first.from, first.to, 'cm-lp-syntax-muted');
                  if (last?.name === 'CodeMark' && last !== first) {
                    addMark(last.from, last.to, 'cm-lp-syntax-muted');
                  }
                }
                return false; // Never style markdown markers inside inline code! (Fixes M3)
              }

              if (name === 'Escape') {
                forbiddenInlineRanges.push({ from, to });
                if (!isRangeOnCursorLine(from, to) && to - from >= 2) {
                  addMark(from, from + 1, 'cm-lp-syntax-muted');
                }
                return false;
              }

              const hCls = headingClassMap[name];
              if (hCls) {
                const startLine = doc.lineAt(from).number;
                const endLine = doc.lineAt(Math.max(from, to - 1)).number;
                for (let ln = startLine; ln <= endLine; ln++) {
                  const l = doc.line(ln);
                  items.push({ from: l.from, to: l.from, deco: Decoration.line({ class: hCls }) });
                }
                return undefined;
              }

              if (name === 'HeaderMark') {
                if (!isRangeOnCursorLine(from, to)) {
                  const nextChar = state.sliceDoc(to, Math.min(doc.length, to + 1));
                  const muteTo = nextChar === ' ' || nextChar === '\t' ? to + 1 : to;
                  addMark(from, muteTo, 'cm-lp-syntax-muted');
                }
                return false;
              }

              if (name === 'Blockquote') {
                const startLine = doc.lineAt(from).number;
                const endLine = doc.lineAt(Math.max(from, to - 1)).number;
                for (let ln = startLine; ln <= endLine; ln++) {
                  const l = doc.line(ln);
                  items.push({
                    from: l.from,
                    to: l.from,
                    deco: Decoration.line({ class: 'cm-lp-quote' }),
                  });
                }
                return undefined;
              }

              if (name === 'HorizontalRule') {
                if (!isRangeOnCursorLine(from, to)) {
                  const l = doc.lineAt(from);
                  items.push({
                    from: l.from,
                    to: l.from,
                    deco: Decoration.line({ class: 'cm-lp-hr' }),
                  });
                  addMark(from, to, 'cm-lp-syntax-muted');
                }
                return false;
              }

              if (name === 'StrongEmphasis') {
                addMark(from, to, 'cm-lp-bold');
                return undefined; // Continue descending so nested Emphasis inside StrongEmphasis works! (M4)
              }

              if (name === 'Emphasis') {
                addMark(from, to, 'cm-lp-italic');
                return undefined;
              }

              if (name === 'Strikethrough') {
                addMark(from, to, 'cm-lp-strike');
                return undefined;
              }

              if (name === 'EmphasisMark' || name === 'StrikethroughMark') {
                if (!isRangeOnCursorLine(from, to)) {
                  addMark(from, to, 'cm-lp-syntax-muted');
                }
                return false;
              }

              if (name === 'TaskMarker') {
                if (!isRangeOnCursorLine(from, to)) {
                  const raw = state.sliceDoc(from, to);
                  const checked = raw.toLowerCase() === '[x]';
                  items.push({
                    from,
                    to,
                    deco: Decoration.replace({ widget: new CheckboxWidget(checked, from) }),
                  });
                }
                return false;
              }

              if (name === 'Image') {
                // Never mis-highlight images as blue hyperlinks (Fixes M5)
                forbiddenInlineRanges.push({ from, to });
                if (!isRangeOnCursorLine(from, to)) {
                  addMark(from, to, 'cm-lp-image-token');
                }
                return false;
              }

              if (name === 'Link') {
                // Locate the outermost URL child so nested badge links `[![Badge](img)](url)` don't truncate at inner `](` (Fixes L3-2)
                let lastUrlNode: { from: number; to: number } | null = null;
                for (let ch = node.node.firstChild; ch; ch = ch.nextSibling) {
                  if (ch.name === 'URL') {
                    lastUrlNode = { from: ch.from, to: ch.to };
                  }
                }
                const text = state.sliceDoc(from, to);
                const hasUrl = Boolean(lastUrlNode) || /\]\([^)\n]*\)$/.test(text);
                // Ignore bare shortcut brackets like `[status:TODO]` or `[btn:...|...]` that have no URL target
                if (!hasUrl) return false;
                forbiddenInlineRanges.push({ from, to });
                const onCursor = isRangeOnCursorLine(from, to);
                const splitOffset = lastUrlNode
                  ? text.lastIndexOf('](', lastUrlNode.from - from)
                  : text.lastIndexOf('](');
                if (splitOffset > 1) {
                  addMark(from + 1, from + splitOffset, 'cm-lp-link');
                  if (!onCursor) {
                    addMark(from, from + 1, 'cm-lp-syntax-muted');
                    addMark(from + splitOffset, to, 'cm-lp-syntax-muted');
                  }
                } else {
                  addMark(from, to, 'cm-lp-link');
                }
                return false;
              }

              return undefined;
            },
          });
        }

        // Plane C Inline Widgets on visible lines (strictly skipping code/link/image AST ranges)
        const overlapsForbidden = (from: number, to: number): boolean =>
          forbiddenInlineRanges.some((r) => from < r.to && to > r.from);

        for (const { from: vpFrom, to: vpTo } of view.visibleRanges) {
          const startLine = doc.lineAt(vpFrom).number;
          const endLine = doc.lineAt(vpTo).number;
          for (let ln = startLine; ln <= endLine; ln++) {
            const line = doc.line(ln);
            if (insideBlockWidget(line.from)) continue;
            const isCursorLine = ln === activeLineNum;
            const { widgets: inlineWidgets } = ctx.docExtensions.resolveInlineWidgets(
              line.text,
              line.from,
            );
            for (const iw of inlineWidgets) {
              if (overlapsForbidden(iw.match.from, iw.match.to)) continue;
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
        }

        // CM6 RangeSetBuilder requires sorted order (from asc, startSide asc, to asc)
        items.sort((a, b) =>
          a.from !== b.from ? a.from - b.from : a.deco.startSide - b.deco.startSide || a.to - b.to,
        );
        const builder = new RangeSetBuilder<Decoration>();
        let lastReplaceTo = -1;
        for (const it of items) {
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

class PluginGutterMarker extends GutterMarker {
  constructor(private readonly actions: ReadonlyArray<GutterAction>) {
    super();
  }

  override toDOM(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'flex items-center gap-0.5 px-0.5';
    wrap.setAttribute('data-looma-gutter-actions', 'true');
    for (const act of this.actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = act.label;
      btn.textContent = act.icon ?? '•';
      btn.className =
        'rounded px-1 text-[11px] leading-none opacity-65 hover:opacity-100 hover:bg-[var(--looma-bg-hover)]';
      btn.style.color = 'var(--looma-accent)';
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void act.onClick();
      });
      wrap.appendChild(btn);
    }
    return wrap;
  }
}

/**
 * Plane C Gutter Action Extension: wires `ctx.docExtensions.getGutterActions(...)` into CM6.
 */
export function createPluginGutterExtension(ctx: PluginContext, docId: string) {
  return gutter({
    class: 'cm-looma-plugin-gutter',
    lineMarker(view, line) {
      const lineObj = view.state.doc.lineAt(line.from);
      const actions = ctx.docExtensions.getGutterActions(lineObj.number, lineObj.text, docId);
      if (actions.length === 0) return null;
      return new PluginGutterMarker(actions);
    },
  });
}
