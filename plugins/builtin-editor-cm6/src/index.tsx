import React, { useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Compartment, EditorState, StateEffect, StateField, Transaction } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, syntaxHighlighting } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { Bold, Code, Italic, Link2 } from 'lucide-react';
import {
  buildLinkInsertion,
  computeFenceMarker,
  DesktopBridgeToken,
  ModalHostToken,
  PreviewPaneProviderToken,
  SplitScrollBridgeToken,
  toDisposable,
  type Disposable,
  type DocumentTransaction,
  type DocumentViewMode,
  type EditorLineMetrics,
  type EditorLocateScrollOptions,
  type IPlugin,
  type IPreviewPaneProvider,
  type ISelectionBubbleItem,
  type ISlashMenuItem,
  type ISplitScrollBridge,
  type LocateScrollOptions,
  type PluginContext,
  type PluginManifest,
  type PreviewBlockAnchor,
  type PreviewPaneHandle,
  type PreviewPaneMountInstance,
  type SplitNavigateEvent,
  type SplitPaneRole,
  type SplitPaneSnapshot,
} from '@looma/plugin-sdk';
import { formatShortcutDisplay, useLoomaRevision } from '@looma/ui-kit';
import { EditorStateCache } from './editor-state-cache.ts';
import { EDITOR_CM6_CSS } from './editor-styles.ts';
import {
  buildLivePreviewPlugin,
  bumpLiveScanEpoch,
  createBlockWidgetsField,
  createPluginGutterExtension,
  isPosInsideCode,
  loomaHighlightStyle,
  refreshLiveEffect,
  searchHighlightField,
  setSearchHighlightsEffect,
} from './live-preview.ts';
import { MarkdownPreviewPane, type PreviewFindQuery } from './preview-pane.tsx';

const setLocateFlashLineEffect = StateEffect.define<number | null>();

const locateFlashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const eff of tr.effects) {
      if (eff.is(setLocateFlashLineEffect)) {
        const lineNo = eff.value;
        if (lineNo === null || lineNo < 1 || lineNo > tr.state.doc.lines) {
          next = Decoration.none;
        } else {
          const line = tr.state.doc.line(lineNo);
          next = Decoration.set([
            Decoration.line({ class: 'cm-looma-locate-flash' }).range(line.from),
          ]);
        }
      }
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/**
 * Compute minimal prefix/suffix text diff so external cross-pane live edits
 * preserve CM6 cursor & undo stack cleanly instead of replacing [0..length].
 * Strictly preserves UTF-16 surrogate pairs so Emoji / astral Unicode are never split (M2-E2).
 */
export function computeMinimalDiff(
  oldText: string,
  newText: string,
): { readonly from: number; readonly to: number; readonly insert: string } | null {
  if (oldText === newText) return null;
  let start = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (start < minLen && oldText.charCodeAt(start) === newText.charCodeAt(start)) {
    start++;
  }
  // Never split a UTF-16 surrogate pair at `start`
  if (start > 0) {
    const oldPrev = oldText.charCodeAt(start - 1);
    const newPrev = newText.charCodeAt(start - 1);
    if ((oldPrev >= 0xd800 && oldPrev <= 0xdbff) || (newPrev >= 0xd800 && newPrev <= 0xdbff)) {
      start--;
    }
  }
  let oldEnd = oldText.length;
  let newEnd = newText.length;
  while (
    oldEnd > start &&
    newEnd > start &&
    oldText.charCodeAt(oldEnd - 1) === newText.charCodeAt(newEnd - 1)
  ) {
    oldEnd--;
    newEnd--;
  }
  // Never split a UTF-16 surrogate pair at `oldEnd` / `newEnd`
  if (
    oldEnd < oldText.length &&
    newEnd < newText.length &&
    oldText.charCodeAt(oldEnd) >= 0xdc00 &&
    oldText.charCodeAt(oldEnd) <= 0xdfff
  ) {
    oldEnd++;
    newEnd++;
  }
  return { from: start, to: oldEnd, insert: newText.slice(start, newEnd) };
}

export const manifest: PluginManifest = {
  id: 'builtin.editor-cm6',
  name: 'CodeMirror 6 三态融合 Markdown 编辑器',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  engines: { looma: '^1.0.0' },
  kind: 'builtin',
  main: 'src/index.tsx',
  description:
    '严格标准 CommonMark/GFM，基于 Lezer AST 的实时预览、左右分屏同步滚动、纯源码与纯阅读，完整保留跨模式/跨壳撤销栈与平面 C 微件桥接',
  author: 'Looma Core',
  capabilities: ['view.provider', 'doc.widget', 'doc.pipeline', 'style.tokens'],
  essentialInSafeMode: true,
};

interface EditorController {
  readonly docId: string;
  getView(): EditorView | null;
  getPreviewHandle(): PreviewPaneHandle | null;
  dispatchTransaction?(tx: DocumentTransaction): void;
  goToLine(line: number, options?: { readonly source?: 'outline' | 'command' | 'click' }): void;
  scrollEditorToLine(line: number, options?: EditorLocateScrollOptions): void;
  scrollEditorToY(scrollTop: number, smooth?: boolean): void;
  scrollPreviewToLine(line: number, options?: LocateScrollOptions): void;
  scrollPreviewToY(scrollTop: number, smooth?: boolean): void;
  wrapSelection(prefix: string, suffix?: string, placeholder?: string): void;
  wrapInlineCode(): void;
  insertLink(): void;
  insertCodeBlock(): void;
  insertImage(): Promise<void>;
  prefixSelectedLines(prefix: string): void;
  cut(): Promise<void>;
  copy(): Promise<void>;
  paste(): Promise<void>;
  selectAll(): void;
  focus(): void;
  setSearchHighlights(
    ranges: ReadonlyArray<{ from: number; to: number; active: boolean }>,
    queryState?: PreviewFindQuery & { activeIdx: number },
  ): void;
}

/**
 * V1.1-M2 Public Split Scroll & Navigation Bridge (registered via SplitScrollBridgeToken).
 * Enables external plugins (e.g. `official.split-scroll-sync`) and future WYSIWYG preview-side
 * editors to coordinate strict source-line scroll alignment, click-to-locate, and outline routing.
 */
class SplitScrollBridgeImpl implements ISplitScrollBridge {
  private activeEditingPane: SplitPaneRole | null = null;
  private builtinSyncSuppressCount = 0;
  private readonly editorScrollListeners = new Set<
    (info: { readonly docId: string; readonly scrollTop: number }) => void
  >();
  private readonly previewScrollListeners = new Set<
    (info: { readonly docId: string; readonly scrollTop: number }) => void
  >();
  private readonly editorClickListeners = new Set<
    (info: { readonly docId: string; readonly line: number; readonly fraction: number }) => void
  >();
  private readonly previewClickListeners = new Set<
    (info: {
      readonly docId: string;
      readonly line: number;
      readonly endLine: number;
      readonly fraction: number;
    }) => void
  >();
  private readonly navigateListeners = new Set<(event: SplitNavigateEvent) => void>();
  private readonly changeListeners = new Set<() => void>();

  constructor(
    private readonly ctx: PluginContext,
    private readonly getActiveController: () => EditorController | null,
  ) {}

  isBuiltinSyncSuppressed(): boolean {
    return this.builtinSyncSuppressCount > 0;
  }

  getActiveEditingPane(): SplitPaneRole | null {
    return this.activeEditingPane;
  }

  reportEditingPane(pane: SplitPaneRole | null): void {
    if (this.activeEditingPane === pane) return;
    this.activeEditingPane = pane;
    this.ctx.contextKeys.set('activeEditingPane', pane ?? '');
    this.notifyChange();
  }

  getSnapshot(): SplitPaneSnapshot | null {
    const doc = this.ctx.documents.getActiveDocument();
    const ctrl = this.getActiveController();
    if (!doc || !ctrl) return null;
    const view = ctrl.getView();
    const preview = ctrl.getPreviewHandle();
    const editorScroller = view?.scrollDOM ?? null;
    const previewScroller = (preview?.scrollEl as HTMLElement | null) ?? null;
    return {
      docId: doc.id,
      viewMode: doc.viewMode,
      totalLines: view ? view.state.doc.lines : Math.max(1, doc.content.split('\n').length),
      activeEditingPane: this.activeEditingPane,
      editorScrollTop: editorScroller ? editorScroller.scrollTop : 0,
      editorMaxScroll: editorScroller
        ? Math.max(0, editorScroller.scrollHeight - editorScroller.clientHeight)
        : 0,
      editorViewportHeight: editorScroller ? editorScroller.clientHeight : 0,
      previewScrollTop: previewScroller ? previewScroller.scrollTop : 0,
      previewMaxScroll: previewScroller
        ? Math.max(0, previewScroller.scrollHeight - previewScroller.clientHeight)
        : 0,
      previewViewportHeight: previewScroller ? previewScroller.clientHeight : 0,
    };
  }

  getEditorLineMetrics(line: number): EditorLineMetrics | null {
    const view = this.getActiveController()?.getView();
    if (!view) return null;
    const clamped = Math.max(1, Math.min(view.state.doc.lines, Math.round(line)));
    const lineObj = view.state.doc.line(clamped);
    const block = view.lineBlockAt(lineObj.from);
    const padTop = view.documentPadding.top;
    return {
      line: clamped,
      top: padTop + block.top,
      height: Math.max(1, block.height),
    };
  }

  getEditorTopPosition(): {
    readonly line: number;
    readonly fraction: number;
    readonly scrollTop: number;
  } | null {
    const view = this.getActiveController()?.getView();
    if (!view) return null;
    const scrollTop = view.scrollDOM.scrollTop;
    const padTop = view.documentPadding.top;
    const docHeightOffset = Math.max(0, scrollTop - padTop);
    const block = view.lineBlockAtHeight(docHeightOffset);
    const lineObj = view.state.doc.lineAt(block.from);
    const fraction =
      block.height > 0 ? Math.max(0, Math.min(1, (docHeightOffset - block.top) / block.height)) : 0;
    return { line: lineObj.number, fraction, scrollTop };
  }

  getPreviewBlockAnchors(): ReadonlyArray<PreviewBlockAnchor> {
    return this.getActiveController()?.getPreviewHandle()?.getBlockAnchors() ?? [];
  }

  scrollEditorToY(scrollTop: number, smooth = false): void {
    this.getActiveController()?.scrollEditorToY(scrollTop, smooth);
  }

  scrollEditorToLine(line: number, options?: EditorLocateScrollOptions): void {
    this.getActiveController()?.scrollEditorToLine(line, options);
  }

  scrollPreviewToY(scrollTop: number, smooth = false): void {
    this.getActiveController()?.scrollPreviewToY(scrollTop, smooth);
  }

  scrollPreviewToLine(line: number, options?: LocateScrollOptions): void {
    this.getActiveController()?.scrollPreviewToLine(line, options);
  }

  setBuiltinSyncSuppressed(suppressed: boolean): Disposable {
    if (!suppressed) {
      return toDisposable(() => {});
    }
    this.builtinSyncSuppressCount++;
    this.notifyChange();
    let released = false;
    return toDisposable(() => {
      if (released) return;
      released = true;
      this.builtinSyncSuppressCount = Math.max(0, this.builtinSyncSuppressCount - 1);
      this.notifyChange();
    });
  }

  onEditorScroll(
    listener: (info: { readonly docId: string; readonly scrollTop: number }) => void,
  ): Disposable {
    this.editorScrollListeners.add(listener);
    return toDisposable(() => this.editorScrollListeners.delete(listener));
  }

  onPreviewScroll(
    listener: (info: { readonly docId: string; readonly scrollTop: number }) => void,
  ): Disposable {
    this.previewScrollListeners.add(listener);
    return toDisposable(() => this.previewScrollListeners.delete(listener));
  }

  onEditorClick(
    listener: (info: {
      readonly docId: string;
      readonly line: number;
      readonly fraction: number;
    }) => void,
  ): Disposable {
    this.editorClickListeners.add(listener);
    return toDisposable(() => this.editorClickListeners.delete(listener));
  }

  onPreviewClick(
    listener: (info: {
      readonly docId: string;
      readonly line: number;
      readonly endLine: number;
      readonly fraction: number;
    }) => void,
  ): Disposable {
    this.previewClickListeners.add(listener);
    return toDisposable(() => this.previewClickListeners.delete(listener));
  }

  onNavigateToLine(listener: (event: SplitNavigateEvent) => void): Disposable {
    this.navigateListeners.add(listener);
    return toDisposable(() => this.navigateListeners.delete(listener));
  }

  onDidChange(listener: () => void): Disposable {
    this.changeListeners.add(listener);
    return toDisposable(() => this.changeListeners.delete(listener));
  }

  emitEditorScroll(docId: string, scrollTop: number): void {
    if (docId !== this.ctx.documents.getActiveDocument()?.id) return;
    for (const fn of [...this.editorScrollListeners]) {
      try {
        fn({ docId, scrollTop });
      } catch {
        // Isolate external listener faults
      }
    }
  }

  emitPreviewScroll(docId: string, scrollTop: number): void {
    if (docId !== this.ctx.documents.getActiveDocument()?.id) return;
    for (const fn of [...this.previewScrollListeners]) {
      try {
        fn({ docId, scrollTop });
      } catch {
        // Isolate external listener faults
      }
    }
  }

  emitEditorClick(docId: string, line: number, fraction: number): void {
    if (docId !== this.ctx.documents.getActiveDocument()?.id) return;
    for (const fn of [...this.editorClickListeners]) {
      try {
        fn({ docId, line, fraction });
      } catch {
        // Isolate external listener faults
      }
    }
  }

  emitPreviewClick(docId: string, line: number, endLine: number, fraction: number): void {
    if (docId !== this.ctx.documents.getActiveDocument()?.id) return;
    for (const fn of [...this.previewClickListeners]) {
      try {
        fn({ docId, line, endLine, fraction });
      } catch {
        // Isolate external listener faults
      }
    }
  }

  emitNavigateToLine(event: SplitNavigateEvent): void {
    for (const fn of [...this.navigateListeners]) {
      try {
        fn(event);
      } catch {
        // Isolate external listener faults
      }
    }
  }

  notifyChange(): void {
    for (const fn of [...this.changeListeners]) {
      try {
        fn();
      } catch {
        // Isolate external listener faults
      }
    }
  }
}

/**
 * Host component for pluggable `IPreviewPaneProvider` (future WYSIWYG preview-side live editor).
 */
function CustomPreviewPaneHost({
  provider,
  docId,
  docPath,
  viewMode,
  content,
  previewHandleRef,
  onEditingFocusChange,
  onPreviewScroll,
  onPreviewClick,
}: {
  readonly provider: IPreviewPaneProvider;
  readonly docId: string;
  readonly docPath: string | null;
  readonly viewMode: DocumentViewMode;
  readonly content: string;
  readonly previewHandleRef: React.MutableRefObject<PreviewPaneHandle | null>;
  readonly onEditingFocusChange: (editing: boolean) => void;
  readonly onPreviewScroll: (scrollTop: number) => void;
  readonly onPreviewClick: (info: {
    readonly line: number;
    readonly endLine: number;
    readonly fraction: number;
  }) => void;
}): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const instRef = useRef<PreviewPaneMountInstance | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const inst = provider.mount({
      container: el,
      docId,
      docPath,
      viewMode,
      content,
      onPreviewHandleChange: (h) => {
        previewHandleRef.current = h;
      },
      onEditingFocusChange,
      onPreviewScroll,
      onPreviewClick,
    });
    instRef.current = inst;
    return () => {
      instRef.current = null;
      previewHandleRef.current = null;
      onEditingFocusChange(false);
      inst.dispose();
    };
  }, [provider, docId]);

  useEffect(() => {
    instRef.current?.update?.({ content, docPath, viewMode });
  }, [content, docPath, viewMode]);

  return (
    <div
      ref={hostRef}
      className="h-full w-full overflow-hidden"
      data-looma-custom-preview={provider.id}
    />
  );
}

/**
 * Compute CommonMark-compliant inline code wrapping when selection itself contains backticks (Fixes M11).
 */
export function buildInlineCodeWrap(selected: string): {
  readonly insert: string;
  readonly selStart: number;
  readonly selEnd: number;
} {
  const inner = selected || 'code';
  let maxTicks = 0;
  let m: RegExpExecArray | null;
  const re = /`+/g;
  while ((m = re.exec(inner)) !== null) {
    if (m[0].length > maxTicks) maxTicks = m[0].length;
  }
  const fence = '`'.repeat(maxTicks + 1);
  const needsPad =
    fence.length > 1 && (inner.startsWith('`') || inner.endsWith('`') || /^\s|\s$/.test(inner));
  const body = needsPad ? ` ${inner} ` : inner;
  const insert = `${fence}${body}${fence}`;
  const start = fence.length + (needsPad ? 1 : 0);
  return { insert, selStart: start, selEnd: start + inner.length };
}

interface EditorCompartments {
  readonly historyComp: Compartment;
  readonly wrapComp: Compartment;
  readonly lineNumComp: Compartment;
  readonly liveComp: Compartment;
  readonly blockComp: Compartment;
  readonly gutterComp: Compartment;
  readonly listenersComp: Compartment;
}

function createEditorCompartments(): EditorCompartments {
  return {
    historyComp: new Compartment(),
    wrapComp: new Compartment(),
    lineNumComp: new Compartment(),
    liveComp: new Compartment(),
    blockComp: new Compartment(),
    gutterComp: new Compartment(),
    listenersComp: new Compartment(),
  };
}

function CodeMirrorWorkspaceView({
  ctx,
  docId,
  controllersMap,
  compartmentsMap,
  stateCache,
  scrollBridge,
}: {
  readonly ctx: PluginContext;
  readonly docId: string;
  readonly controllersMap: Map<string, EditorController>;
  readonly compartmentsMap: Map<string, EditorCompartments>;
  readonly stateCache: EditorStateCache;
  readonly scrollBridge: SplitScrollBridgeImpl;
}): React.ReactElement {
  useLoomaRevision((cb) => ctx.documents.onDidChange(cb));
  useLoomaRevision((cb) => ctx.docExtensions.onDidChange(cb));
  useLoomaRevision((cb) => ctx.config.onDidChange(cb));
  useLoomaRevision((cb) => ctx.services.onDidChange(PreviewPaneProviderToken, cb));

  const doc = ctx.documents.getDocument(docId);
  const customPreviewProvider = ctx.services.tryGet(PreviewPaneProviderToken) ?? null;
  const cmHostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const localControllerRef = useRef<EditorController | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const previewHandleRef = useRef<PreviewPaneHandle | null>(null);
  const expandedBlocksRef = useRef<Set<number>>(new Set());
  const syncingFromModelRef = useRef(false);
  const editorFlashTimerRef = useRef<number | null>(null);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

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
  const [previewFind, setPreviewFind] = useState<(PreviewFindQuery & { activeIdx: number }) | null>(
    null,
  );

  const lineWrap = Boolean(ctx.config.get('lineWrap', true));
  const showLineNumbers = Boolean(ctx.config.get('showLineNumbers', false));
  const liveSyntaxStyle = String(ctx.config.get('livePreviewSyntaxStyle', 'fade'));
  const viewMode: DocumentViewMode = doc?.viewMode ?? 'live';

  // Per-document Compartments so multiple split-pane editors stay isolated AND cached EditorStates rebind cleanly
  let comps = compartmentsMap.get(docId);
  if (!comps) {
    comps = createEditorCompartments();
    compartmentsMap.set(docId, comps);
  }
  const { historyComp, wrapComp, lineNumComp, liveComp, blockComp, gutterComp, listenersComp } =
    comps;

  // Create & tear down CodeMirror 6 instance while preserving EditorState + undo history in `stateCache` (Fixes P0-2 & R1)
  useEffect(() => {
    const host = cmHostRef.current;
    const currentDoc = ctx.documents.getDocument(docId);
    if (!host || !currentDoc || viewMode === 'reading') return;

    const getDocPath = (): string | null => ctx.documents.getDocument(docId)?.filePath ?? null;
    const isLive = (): boolean => (ctx.documents.getDocument(docId)?.viewMode ?? 'live') === 'live';

    const makeLiveExt = () =>
      buildLivePreviewPlugin(ctx, docId, getDocPath, isLive, expandedBlocksRef.current);

    const makeBlockField = () =>
      createBlockWidgetsField(
        ctx,
        docId,
        getDocPath,
        isLive,
        expandedBlocksRef.current,
        (from, to) => {
          const view = viewRef.current;
          if (!view) return;
          expandedBlocksRef.current.add(from);
          const targetPos = Math.min(from + 1, Math.max(from, to - 1));
          view.dispatch({
            selection: { anchor: targetPos },
            effects: [refreshLiveEffect.of(null), EditorView.scrollIntoView(targetPos)],
          });
          view.focus();
        },
      );

    // Re-bindable listeners wrapped in a module-level Compartment so restored cached EditorStates
    // ALWAYS talk to the active React component instance (fixes R1 stale closure regression!).
    const makeListenersExt = () => [
      EditorView.domEventHandlers({
        focus: () => {
          ctx.contextKeys.set('editorFocus', true);
          scrollBridge.reportEditingPane('editor');
        },
        blur: () => {
          ctx.contextKeys.set('editorFocus', false);
          if (scrollBridge.getActiveEditingPane() === 'editor') {
            scrollBridge.reportEditingPane(null);
          }
          window.setTimeout(() => setBubbleState(null), 160);
        },
        mousedown: (event) => {
          if (event.button === 0) {
            pointerDownPosRef.current = { x: event.clientX, y: event.clientY };
          }
          return false;
        },
        click: (event, view) => {
          if (event.button !== 0) return false;
          const down = pointerDownPosRef.current;
          pointerDownPosRef.current = null;
          if (
            down &&
            (Math.abs(event.clientX - down.x) > 4 || Math.abs(event.clientY - down.y) > 4)
          ) {
            return false;
          }
          if (!view.state.selection.main.empty) return false;
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if (pos === null) return false;
          const lineObj = view.state.doc.lineAt(pos);
          const block = view.lineBlockAt(lineObj.from);
          const docY = event.clientY - view.documentTop;
          const fraction =
            block.height > 0 ? Math.max(0, Math.min(1, (docY - block.top) / block.height)) : 0;
          scrollBridge.emitEditorClick(docId, lineObj.number, fraction);
          return false;
        },
        // Clipboard image paste -> save asset & insert standard Markdown image!
        paste: (event, view) => {
          const items = event.clipboardData?.items;
          if (!items) return false;
          const imgItem = Array.from(items).find((it) => it.type.startsWith('image/'));
          if (!imgItem) return false;
          const file = imgItem.getAsFile();
          const desktop = ctx.services.tryGet(DesktopBridgeToken);
          if (!file || !desktop) return false;

          event.preventDefault();
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = typeof reader.result === 'string' ? reader.result : '';
            const base64 = dataUrl.split(',')[1];
            if (!base64) return;
            const dPath = getDocPath();
            const baseDir = dPath ? dPath.replace(/[\\/][^\\/]+$/, '') : null;
            void desktop.saveImageAsset({ baseDir, dataBase64: base64 }).then(({ mdPath }) => {
              const sel = view.state.selection.main;
              const snippet = `![image](${mdPath})`;
              view.dispatch({
                changes: { from: sel.from, to: sel.to, insert: snippet },
                selection: { anchor: sel.from + snippet.length },
              });
            });
          };
          reader.readAsDataURL(file);
          return true;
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
              addToHistory: false, // Full CM6 historyField is preserved in `stateCache` across views & shells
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

        // Plane C: Slash `/` menu detection (strictly suppressed inside code blocks/inline code — Fixes M11)
        if (update.docChanged || update.selectionSet) {
          if (!update.view.hasFocus) {
            setSlashState(null);
            setBubbleState(null);
            return;
          }
          const line = update.state.doc.lineAt(sel.head);
          const before = line.text.slice(0, sel.head - line.from);
          const slashMatch = /(?:^|\s)\/([a-zA-Z0-9_\u4e00-\u9fa5-]*)$/.exec(before);
          if (slashMatch && sel.empty && !isPosInsideCode(update.state, sel.head)) {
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

          // Plane C: Selection floating bubble (requires focus to prevent ghost floating overlays — Fixes P1-9)
          if (!sel.empty && sel.to - sel.from <= 800 && update.view.hasFocus) {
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
    ];

    const runtimeExtensions = [
      historyComp.of(history()),
      bracketMatching(),
      markdown({ base: markdownLanguage, codeLanguages: languages }),
      syntaxHighlighting(loomaHighlightStyle, { fallback: true }),
      searchHighlightField,
      locateFlashField,
      blockComp.of(makeBlockField()),
      gutterComp.of(createPluginGutterExtension(ctx, docId)),
      wrapComp.of(lineWrap ? EditorView.lineWrapping : []),
      lineNumComp.of(showLineNumbers ? lineNumbers() : []),
      liveComp.of(makeLiveExt()),
      listenersComp.of(makeListenersExt()),
      // MarkPad Invariant #9: block Insert key overwrite toggle
      keymap.of([
        { key: 'Insert', run: () => true },
        indentWithTab,
        ...defaultKeymap,
        ...historyKeymap,
      ]),
    ];

    // Restore cached EditorState (including full Ctrl+Z undo/redo stack!) or create fresh state
    const cached = stateCache.get(docId);
    let initialState: EditorState;
    if (cached) {
      initialState = cached;
    } else {
      initialState = EditorState.create({
        doc: currentDoc.content,
        selection: {
          anchor: Math.min(currentDoc.selectionAnchor, currentDoc.content.length),
          head: Math.min(currentDoc.selectionHead, currentDoc.content.length),
        },
        extensions: runtimeExtensions,
      });
    }

    const view = new EditorView({ state: initialState, parent: host });
    viewRef.current = view;

    // If restored from cache, rebind ALL active closures & compartments via shared module-level Compartments!
    if (cached) {
      const effects = [
        listenersComp.reconfigure(makeListenersExt()),
        blockComp.reconfigure(makeBlockField()),
        gutterComp.reconfigure(createPluginGutterExtension(ctx, docId)),
        wrapComp.reconfigure(lineWrap ? EditorView.lineWrapping : []),
        lineNumComp.reconfigure(showLineNumbers ? lineNumbers() : []),
        liveComp.reconfigure(makeLiveExt()),
        refreshLiveEffect.of(null),
      ];
      const cachedText = view.state.doc.toString();
      if (cachedText !== currentDoc.content) {
        syncingFromModelRef.current = true;
        try {
          view.dispatch({
            changes: { from: 0, to: cachedText.length, insert: currentDoc.content },
            effects: !currentDoc.dirty ? [...effects, historyComp.reconfigure([])] : effects,
            annotations: Transaction.addToHistory.of(false),
          });
          if (!currentDoc.dirty) {
            view.dispatch({ effects: historyComp.reconfigure(history()) });
          }
        } finally {
          syncingFromModelRef.current = false;
        }
      } else {
        view.dispatch({ effects });
      }
    }

    // Restore saved scroll position across shell/mode switches
    if (currentDoc.scrollTop > 0) {
      view.scrollDOM.scrollTop = currentDoc.scrollTop;
    }

    // Split-mode scroll bridge broadcast + fallback proportional sync when no scroll plugin takes over
    const onEditorScroll = (): void => {
      setBubbleState(null);
      setSlashState(null);
      scrollBridge.emitEditorScroll(docId, view.scrollDOM.scrollTop);
      if (!scrollBridge.isBuiltinSyncSuppressed()) {
        const maxScroll = Math.max(1, view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight);
        previewHandleRef.current?.setScrollRatio(view.scrollDOM.scrollTop / maxScroll);
      }
    };
    view.scrollDOM.addEventListener('scroll', onEditorScroll, { passive: true });

    const refreshWidgets = (): void => {
      bumpLiveScanEpoch();
      view.dispatch({
        effects: [
          blockComp.reconfigure(makeBlockField()),
          gutterComp.reconfigure(createPluginGutterExtension(ctx, docId)),
          liveComp.reconfigure(makeLiveExt()),
          refreshLiveEffect.of(null),
        ],
      });
    };

    const extSub = ctx.docExtensions.onDidChange(refreshWidgets);
    const i18nSub = ctx.i18n.onDidChange(refreshWidgets);

    const flashEditorLine = (lineNo: number): void => {
      view.dispatch({ effects: setLocateFlashLineEffect.of(lineNo) });
      if (editorFlashTimerRef.current) window.clearTimeout(editorFlashTimerRef.current);
      editorFlashTimerRef.current = window.setTimeout(() => {
        editorFlashTimerRef.current = null;
        if (viewRef.current === view) {
          view.dispatch({ effects: setLocateFlashLineEffect.of(null) });
        }
      }, 980);
    };

    const scrollEditorToYImpl = (scrollTop: number, smooth = false): void => {
      const max = Math.max(0, view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight);
      const clamped = Math.max(0, Math.min(max, Math.round(scrollTop)));
      if (smooth) {
        view.scrollDOM.scrollTo({ top: clamped, behavior: 'smooth' });
      } else {
        view.scrollDOM.scrollTop = clamped;
      }
    };

    const scrollEditorToLineImpl = (lineNo: number, options?: EditorLocateScrollOptions): void => {
      const clamped = Math.max(1, Math.min(view.state.doc.lines, Math.round(lineNo)));
      const line = view.state.doc.line(clamped);
      const align = options?.align ?? 'center';
      const smooth = Boolean(options?.smooth);
      const moveCursor = options?.moveCursor !== false;
      const focus = options?.focus !== false;
      const block = view.lineBlockAt(line.from);
      const padTop = view.documentPadding.top;
      const frac =
        typeof options?.fraction === 'number' ? Math.max(0, Math.min(1, options.fraction)) : 0;
      const focusY = padTop + block.top + frac * block.height;
      const targetTop =
        align === 'center'
          ? Math.max(0, focusY - view.scrollDOM.clientHeight * 0.42)
          : Math.max(0, padTop + block.top - 16);

      if (moveCursor) {
        view.dispatch({ selection: { anchor: line.from } });
      }
      scrollEditorToYImpl(targetTop, smooth);
      if (options?.highlight) {
        flashEditorLine(clamped);
      }
      if (focus) {
        view.focus();
      }
    };

    const ctrl: EditorController = {
      docId,
      getView: () => viewRef.current,
      getPreviewHandle: () => previewHandleRef.current,
      dispatchTransaction(tx: DocumentTransaction) {
        view.dispatch({
          changes: tx.changes.map((c) => ({ from: c.from, to: c.to, insert: c.insert })),
          selection: tx.selection
            ? { anchor: tx.selection.anchor, head: tx.selection.head ?? tx.selection.anchor }
            : undefined,
          annotations: tx.addToHistory === false ? Transaction.addToHistory.of(false) : undefined,
        });
      },
      scrollEditorToY: scrollEditorToYImpl,
      scrollEditorToLine: scrollEditorToLineImpl,
      scrollPreviewToY(scrollTop: number, smooth = false) {
        previewHandleRef.current?.setScrollTop(scrollTop, smooth);
      },
      scrollPreviewToLine(lineNo: number, options?: LocateScrollOptions) {
        previewHandleRef.current?.scrollToLine(lineNo, options);
      },
      goToLine(lineNo: number, options?: { readonly source?: 'outline' | 'command' | 'click' }) {
        const source = options?.source ?? 'command';
        const activePane = scrollBridge.getActiveEditingPane();
        const navEvent: SplitNavigateEvent = {
          docId,
          line: lineNo,
          source,
          activeEditingPane: activePane,
          handled: false,
        };
        scrollBridge.emitNavigateToLine(navEvent);
        if (navEvent.handled) return;

        const curMode = ctx.documents.getDocument(docId)?.viewMode ?? 'live';
        if (curMode === 'split' && source === 'outline') {
          if (activePane === 'preview') {
            previewHandleRef.current?.scrollToLine(lineNo, {
              align: 'center',
              smooth: true,
              highlight: true,
            });
            return;
          }
          if (activePane === 'editor') {
            scrollEditorToLineImpl(lineNo, {
              align: 'center',
              smooth: true,
              moveCursor: true,
              focus: true,
              highlight: true,
            });
            if (!scrollBridge.isBuiltinSyncSuppressed()) {
              previewHandleRef.current?.scrollToLine(lineNo, { align: 'center', smooth: true });
            }
            return;
          }
          // Neither side is actively being edited -> jump BOTH sides!
          scrollEditorToLineImpl(lineNo, {
            align: 'center',
            smooth: true,
            moveCursor: true,
            focus: false,
            highlight: true,
          });
          previewHandleRef.current?.scrollToLine(lineNo, {
            align: 'center',
            smooth: true,
            highlight: true,
          });
          return;
        }

        scrollEditorToLineImpl(lineNo, {
          align: 'center',
          smooth: false,
          moveCursor: true,
          focus: true,
          highlight: source === 'outline',
        });
      },
      wrapSelection(prefix: string, suffix = prefix, placeholder = '文本') {
        const sel = view.state.selection.main;
        const selected = view.state.sliceDoc(sel.from, sel.to);
        // Toggle off if selection (or immediately surrounding chars) is already wrapped (Fixes M11)
        if (
          selected &&
          selected.startsWith(prefix) &&
          selected.endsWith(suffix) &&
          selected.length >= prefix.length + suffix.length
        ) {
          const unwrapped = selected.slice(prefix.length, selected.length - suffix.length);
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: unwrapped },
            selection: { anchor: sel.from, head: sel.from + unwrapped.length },
          });
          view.focus();
          return;
        }
        const beforeStart = sel.from - prefix.length;
        const afterEnd = sel.to + suffix.length;
        if (
          beforeStart >= 0 &&
          afterEnd <= view.state.doc.length &&
          view.state.sliceDoc(beforeStart, sel.from) === prefix &&
          view.state.sliceDoc(sel.to, afterEnd) === suffix
        ) {
          view.dispatch({
            changes: [
              { from: beforeStart, to: sel.from, insert: '' },
              { from: sel.to, to: afterEnd, insert: '' },
            ],
            selection: { anchor: beforeStart, head: beforeStart + selected.length },
          });
          view.focus();
          return;
        }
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
      wrapInlineCode() {
        const sel = view.state.selection.main;
        const selected = view.state.sliceDoc(sel.from, sel.to);
        // Toggle off single-backtick surrounding wrap when applicable
        if (
          sel.from >= 1 &&
          sel.to + 1 <= view.state.doc.length &&
          view.state.sliceDoc(sel.from - 1, sel.from) === '`' &&
          view.state.sliceDoc(sel.to, sel.to + 1) === '`' &&
          !selected.includes('`')
        ) {
          view.dispatch({
            changes: [
              { from: sel.from - 1, to: sel.from, insert: '' },
              { from: sel.to, to: sel.to + 1, insert: '' },
            ],
            selection: { anchor: sel.from - 1, head: sel.from - 1 + selected.length },
          });
          view.focus();
          return;
        }
        const built = buildInlineCodeWrap(selected);
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: built.insert },
          selection: { anchor: sel.from + built.selStart, head: sel.from + built.selEnd },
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
        // Ensure code fence starts and ends on its own line even when cursor is mid-line (Fixes M11)
        const startLine = view.state.doc.lineAt(sel.from);
        const endLine = view.state.doc.lineAt(sel.to);
        const needLeadNl = sel.from > startLine.from;
        const needTrailNl = sel.to < endLine.to;
        const lead = needLeadNl ? '\n' : '';
        const trail = needTrailNl ? '\n' : '';
        const inserted = `${lead}${fence}\n${selected}\n${fence}${trail}`;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: inserted },
          selection: { anchor: sel.from + lead.length + fence.length + 1 },
        });
        view.focus();
      },
      async insertImage() {
        const desktop = ctx.services.tryGet(DesktopBridgeToken);
        if (!desktop) return;
        const dPath = getDocPath();
        const baseDir = dPath ? dPath.replace(/[\\/][^\\/]+$/, '') : undefined;
        const picked = await desktop.pickImageDialog(baseDir);
        if (!picked) return;
        const fileName = picked.split(/[\\/]/).pop() ?? 'image.png';
        const dataUrl = await desktop.readImageAsDataUrl(picked);
        let mdPath = picked.replace(/\\/g, '/');
        if (dataUrl && baseDir) {
          const base64 = dataUrl.split(',')[1];
          if (base64) {
            const saved = await desktop.saveImageAsset({
              baseDir,
              fileName,
              dataBase64: base64,
            });
            mdPath = saved.mdPath;
            void ctx.events.emit('asset:saved', { path: saved.absPath });
          }
        }
        const sel = view.state.selection.main;
        const snippet = `![${fileName.replace(/\.[^.]+$/, '')}](${mdPath})`;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: snippet },
          selection: { anchor: sel.from + snippet.length },
        });
        view.focus();
      },
      prefixSelectedLines(prefix: string) {
        const sel = view.state.selection.main;
        const startLine = view.state.doc.lineAt(sel.from).number;
        const endLine = view.state.doc.lineAt(sel.to).number;
        const lines: Array<{ from: number; text: string }> = [];
        for (let ln = startLine; ln <= endLine; ln++) {
          const l = view.state.doc.line(ln);
          lines.push({ from: l.from, text: l.text });
        }
        const nonEmpty = lines.filter((l) => l.text.trim().length > 0);
        const allPrefixed = nonEmpty.length > 0 && nonEmpty.every((l) => l.text.startsWith(prefix));
        const changes: Array<{ from: number; to: number; insert: string }> = [];
        for (const l of lines) {
          if (allPrefixed) {
            if (l.text.startsWith(prefix)) {
              changes.push({ from: l.from, to: l.from + prefix.length, insert: '' });
            }
          } else {
            changes.push({ from: l.from, to: l.from, insert: prefix });
          }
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
      focus() {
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
    localControllerRef.current = ctrl;
    controllersMap.set(docId, ctrl);

    return () => {
      // Snapshot EditorState (with full undo/redo history!) BEFORE destroying CM6 view (Fixes P0-2)
      stateCache.set(docId, view.state);
      const scrollTop = view.scrollDOM.scrollTop;
      ctx.documents.updateViewState(docId, { scrollTop });
      view.scrollDOM.removeEventListener('scroll', onEditorScroll);
      extSub.dispose();
      i18nSub.dispose();
      if (editorFlashTimerRef.current) {
        window.clearTimeout(editorFlashTimerRef.current);
        editorFlashTimerRef.current = null;
      }
      if (controllersMap.get(docId) === ctrl) controllersMap.delete(docId);
      if (localControllerRef.current === ctrl) localControllerRef.current = null;
      viewRef.current = null;
      view.destroy();
    };
  }, [docId, viewMode === 'reading']);

  // Reset activeEditingPane cleanly whenever user switches to a different document
  useEffect(() => {
    scrollBridge.reportEditingPane(null);
    scrollBridge.notifyChange();
  }, [docId, scrollBridge]);

  // M2-B3: Preserve active editor focus when toggling Live/Source <-> Split; only clear in Reading mode
  useEffect(() => {
    setBubbleState(null);
    setSlashState(null);
    if (viewMode === 'reading') {
      scrollBridge.reportEditingPane(null);
    } else if (viewRef.current?.hasFocus) {
      scrollBridge.reportEditingPane('editor');
    }
    scrollBridge.notifyChange();
  }, [viewMode, scrollBridge]);

  // Dismiss floating editor popups whenever any modal opens (Fixes P1-9)
  useEffect(() => {
    const modalHost = ctx.services.tryGet(ModalHostToken);
    if (!modalHost) return;
    const sub = modalHost.onDidChange((active) => {
      if (active) {
        setBubbleState(null);
        setSlashState(null);
      }
    });
    return () => sub.dispose();
  }, [ctx]);

  // Keep external disk reloads & cross-pane live edits in sync with live CM6 view
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !doc || syncingFromModelRef.current) return;
    const currentText = view.state.doc.toString();
    if (currentText !== doc.content) {
      syncingFromModelRef.current = true;
      try {
        const diff = computeMinimalDiff(currentText, doc.content);
        if (!diff) return;
        // B-06: Clean disk reloads reset CM6 undo history so Ctrl+Z cannot revert to stale dirty text;
        // live cross-pane edits (doc.dirty === true) apply a minimal diff WITHOUT wiping CM6 undo history!
        if (!doc.dirty) {
          view.dispatch({
            changes: diff,
            effects: historyComp.reconfigure([]),
            annotations: Transaction.addToHistory.of(false),
          });
          view.dispatch({ effects: historyComp.reconfigure(history()) });
        } else {
          view.dispatch({ changes: diff });
        }
      } finally {
        syncingFromModelRef.current = false;
      }
    }
  }, [doc?.content]);

  // Keep controller available in Reading mode so Outline jump & Find highlights work seamlessly! (Fixes P2-3)
  useEffect(() => {
    if (viewMode !== 'reading') return;
    const readingCtrl: EditorController = {
      docId,
      getView: () => null,
      getPreviewHandle: () => previewHandleRef.current,
      goToLine(lineNo: number, options?: { readonly source?: 'outline' | 'command' | 'click' }) {
        previewHandleRef.current?.scrollToLine(lineNo, {
          align: 'top',
          smooth: true,
          highlight: options?.source === 'outline',
        });
      },
      scrollEditorToLine() {},
      scrollEditorToY() {},
      scrollPreviewToLine(lineNo: number, options?: LocateScrollOptions) {
        previewHandleRef.current?.scrollToLine(lineNo, options);
      },
      scrollPreviewToY(scrollTop: number, smooth = false) {
        previewHandleRef.current?.setScrollTop(scrollTop, smooth);
      },
      wrapSelection() {},
      wrapInlineCode() {},
      insertLink() {},
      insertCodeBlock() {},
      async insertImage() {},
      prefixSelectedLines() {},
      async cut() {},
      async copy() {},
      async paste() {},
      selectAll() {},
      focus() {
        (previewHandleRef.current?.scrollEl as HTMLElement | null)?.focus?.();
      },
      setSearchHighlights(_ranges, queryState) {
        setPreviewFind(queryState ?? null);
      },
    };
    localControllerRef.current = readingCtrl;
    controllersMap.set(docId, readingCtrl);
    return () => {
      if (controllersMap.get(docId) === readingCtrl) controllersMap.delete(docId);
      if (localControllerRef.current === readingCtrl) localControllerRef.current = null;
    };
  }, [viewMode, docId, controllersMap]);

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

  // Sync slashMenuOpen context key so outer overlays (Find bar) yield Esc to Slash menu first (Fixes P1-10)
  const slashMenuVisible = Boolean(slashState && slashItems.length > 0);
  useEffect(() => {
    ctx.contextKeys.set('slashMenuOpen', slashMenuVisible);
    return () => {
      ctx.contextKeys.set('slashMenuOpen', false);
    };
  }, [ctx, slashMenuVisible]);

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
        e.preventDefault();
        e.stopPropagation();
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

  const renderPreviewPane = (): React.ReactElement => {
    if (!doc) return <div />;
    if (customPreviewProvider) {
      return (
        <CustomPreviewPaneHost
          provider={customPreviewProvider}
          docId={doc.id}
          docPath={doc.filePath}
          viewMode={viewMode}
          content={doc.content}
          previewHandleRef={previewHandleRef}
          onEditingFocusChange={(editing) => {
            if (editing) {
              scrollBridge.reportEditingPane('preview');
            } else if (scrollBridge.getActiveEditingPane() === 'preview') {
              scrollBridge.reportEditingPane(null);
            }
          }}
          onPreviewScroll={(scrollTop) => scrollBridge.emitPreviewScroll(doc.id, scrollTop)}
          onPreviewClick={(info) =>
            scrollBridge.emitPreviewClick(doc.id, info.line, info.endLine, info.fraction)
          }
        />
      );
    }
    return (
      <MarkdownPreviewPane
        ctx={ctx}
        docId={doc.id}
        viewMode={viewMode}
        content={doc.content}
        docPath={doc.filePath}
        findQuery={previewFind ?? undefined}
        findActiveIdx={previewFind?.activeIdx}
        previewHandleRef={previewHandleRef}
        onPreviewScroll={(scrollTop) => scrollBridge.emitPreviewScroll(doc.id, scrollTop)}
        onPreviewClick={(info) =>
          scrollBridge.emitPreviewClick(doc.id, info.line, info.endLine, info.fraction)
        }
      />
    );
  };

  if (!doc) return <div />;

  if (viewMode === 'reading') {
    return renderPreviewPane();
  }

  const handleEditorContextMenu = (e: React.MouseEvent<HTMLDivElement>): void => {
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
        className={`looma-cm-host min-w-0 ${viewMode === 'split' ? 'looma-cm-fullwidth' : ''} ${viewMode === 'live' && liveSyntaxStyle === 'hide' ? 'looma-cm-hide-markers' : ''}`}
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
          <div className="min-w-0 flex-1 overflow-hidden">{renderPreviewPane()}</div>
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
              {(() => {
                const lKey = `slash.${item.id}.label`;
                const dKey = `slash.${item.id}.desc`;
                const lVal = ctx.i18n.t(lKey);
                const dVal = ctx.i18n.t(dKey);
                return (
                  <>
                    <span className="font-medium">{lVal === lKey ? item.label : lVal}</span>
                    {item.description && (
                      <span className="text-[10px]" style={{ color: 'var(--looma-fg-muted)' }}>
                        {dVal === dKey ? item.description : dVal}
                      </span>
                    )}
                  </>
                );
              })()}
            </button>
          ))}
        </div>
      )}

      {/* Plane C: Selection Floating Bubble */}
      {bubbleState &&
        (() => {
          const tip = (cmdId: string, key: string, fallback: string): string => {
            const labelVal = ctx.i18n.t(key);
            const label = labelVal === key ? fallback : labelVal;
            const combo = formatShortcutDisplay(ctx.keybindings.getEffectiveCombo(cmdId));
            return combo ? `${label} (${combo})` : label;
          };
          return (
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
                title={tip('fmt.bold', 'cmd.fmt.bold', '加粗')}
                onMouseDown={(e) => {
                  e.preventDefault();
                  localControllerRef.current?.wrapSelection('**');
                }}
                className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
              >
                <Bold size={13} />
              </button>
              <button
                type="button"
                title={tip('fmt.italic', 'cmd.fmt.italic', '斜体')}
                onMouseDown={(e) => {
                  e.preventDefault();
                  localControllerRef.current?.wrapSelection('*');
                }}
                className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
              >
                <Italic size={13} />
              </button>
              <button
                type="button"
                title={tip('fmt.code', 'cmd.fmt.code', '行内代码')}
                onMouseDown={(e) => {
                  e.preventDefault();
                  localControllerRef.current?.wrapInlineCode();
                }}
                className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
              >
                <Code size={13} />
              </button>
              <button
                type="button"
                title={tip('fmt.link', 'cmd.fmt.link', '插入链接')}
                onMouseDown={(e) => {
                  e.preventDefault();
                  localControllerRef.current?.insertLink();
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
          );
        })()}
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    // Inject CodeMirror 6 & Markdown Preview stylesheet via F1 Scoped CSS (zero CSS residue when disabled)
    ctx.subscriptions.add(ctx.styles.registerScopedCss('editor-cm6', EDITOR_CM6_CSS, manifest.id));

    // Multi-instance per-docId controllers & CM6 compartments (supports future multi-pane split shells)
    const controllersMap = new Map<string, EditorController>();
    const compartmentsMap = new Map<string, EditorCompartments>();
    const stateCache = new EditorStateCache();

    const getActiveController = (): EditorController | null => {
      const activeId = ctx.documents.getActiveDocument()?.id;
      if (activeId && controllersMap.has(activeId)) {
        return controllersMap.get(activeId) ?? null;
      }
      return controllersMap.values().next().value ?? null;
    };

    const scrollBridge = new SplitScrollBridgeImpl(ctx, getActiveController);
    ctx.subscriptions.add(
      ctx.services.register(SplitScrollBridgeToken, scrollBridge, {
        pluginId: manifest.id,
        priority: 0,
      }),
    );

    // Route Plane C unified DocumentTransactions to the exact mounted CM6 instance for `tx.docId`
    ctx.subscriptions.add(
      ctx.docExtensions.setTransactionDispatcher((tx: DocumentTransaction) => {
        const target = controllersMap.get(tx.docId);
        if (target?.dispatchTransaction) {
          target.dispatchTransaction(tx);
          return;
        }
        ctx.documents.applyTransaction(tx);
      }),
    );

    // Clean cached EditorState & per-doc Compartments whenever a document is closed so memory never leaks
    ctx.subscriptions.add(
      ctx.documents.onDidChange(() => {
        const openIds = new Set(ctx.documents.listDocuments().map((d) => d.id));
        stateCache.pruneExcept(openIds);
        for (const id of Array.from(compartmentsMap.keys())) {
          if (!openIds.has(id)) compartmentsMap.delete(id);
        }
      }),
    );
    ctx.subscriptions.add(
      toDisposable(() => {
        stateCache.clear();
        compartmentsMap.clear();
        controllersMap.clear();
      }),
    );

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
            <CodeMirrorWorkspaceView
              ctx={ctx}
              docId={doc.id}
              controllersMap={controllersMap}
              compartmentsMap={compartmentsMap}
              stateCache={stateCache}
              scrollBridge={scrollBridge}
            />,
          );
          return toDisposable(() => {
            root.unmount();
          });
        },
      }),
    );

    // Built-in Markdown Slash `/` menu items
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
      {
        id: 'slash.image',
        label: '插入本地图片…',
        keywords: ['image', 'img', 'pic', 'tupian', '图片'],
        description: '从磁盘选择图片并复制至 ./assets/',
        order: 15,
        execute: async ({ docId, range, dispatch }) => {
          dispatch({
            docId,
            changes: [{ from: range.from, to: range.to, insert: '' }],
            selection: { anchor: range.from },
            origin: 'slash',
          });
          await getActiveController()?.insertImage();
        },
      },
    ];
    for (const item of builtinSlashes) {
      ctx.subscriptions.add(
        ctx.docExtensions.registerSlashMenuItem({ ...item, pluginId: manifest.id }),
      );
    }

    // Editor commands
    const openGoToLinePrompt = (): void => {
      const doc = ctx.documents.getActiveDocument();
      const modalHost = ctx.services.tryGet(ModalHostToken);
      if (!doc || !modalHost) return;
      const totalLines = Math.max(1, doc.content.split('\n').length);
      const isEn = ctx.i18n.getLocale().startsWith('en');
      const GoToLineDialog = ({ close }: { readonly close: () => void }): React.ReactElement => {
        const [raw, setRaw] = useState('');
        const submit = (): void => {
          const parsed = Math.floor(Number(raw.trim()));
          if (!Number.isFinite(parsed) || parsed < 1) return;
          const clamped = Math.max(1, Math.min(totalLines, parsed));
          close();
          getActiveController()?.goToLine(clamped, { source: 'command' });
        };
        return (
          <div className="flex flex-col gap-3 p-4 text-xs" data-looma-goto-line-dialog="true">
            <label style={{ color: 'var(--looma-fg-secondary)' }}>
              {isEn
                ? `Enter a line number between 1 and ${totalLines}:`
                : `请输入目标行号（1 – ${totalLines}）：`}
            </label>
            <div className="flex items-center gap-2">
              <input
                autoFocus
                type="text"
                inputMode="numeric"
                value={raw}
                onChange={(e) => setRaw(e.target.value.replace(/[^\d]/g, ''))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submit();
                  }
                }}
                placeholder={`1 – ${totalLines}`}
                className="min-w-0 flex-1 rounded-md px-3 py-1.5 font-mono text-sm outline-none"
                style={{
                  background: 'var(--looma-bg-canvas)',
                  border: '1px solid var(--looma-border-strong)',
                  color: 'var(--looma-fg-primary)',
                }}
              />
              <button
                type="button"
                onClick={submit}
                className="rounded-md px-3.5 py-1.5 text-xs font-medium"
                style={{
                  background: 'var(--looma-accent)',
                  color: 'var(--looma-accent-fg)',
                }}
              >
                {isEn ? 'Jump' : '跳转'}
              </button>
            </div>
          </div>
        );
      };
      modalHost.open({
        id: 'modal.goto-line',
        title: isEn ? 'Go to Line' : '跳转到指定行',
        width: 'sm',
        render: (close) => <GoToLineDialog close={close} />,
      });
    };

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'editor.goToLine',
          title: '跳转到指定行',
          category: '编辑',
          when: 'hasActiveDoc',
          defaultKeybinding: 'CmdOrCtrl+G',
        },
        (lineNo?: unknown, optsArg?: unknown) => {
          if (typeof lineNo === 'number') {
            const opts =
              optsArg && typeof optsArg === 'object'
                ? (optsArg as { readonly source?: 'outline' | 'command' | 'click' })
                : undefined;
            getActiveController()?.goToLine(lineNo, opts);
          } else {
            openGoToLinePrompt();
          }
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('editor.goToLine', 'CmdOrCtrl+G', {
        when: 'hasActiveDoc',
        pluginId: manifest.id,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'editor.focus',
          title: '聚焦编辑器',
          category: '编辑',
          when: 'hasActiveDoc',
          hiddenInPalette: true,
        },
        () => {
          getActiveController()?.focus();
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'editor.insertImage',
          title: '插入本地图片…',
          category: '编辑',
          when: 'hasActiveDoc',
        },
        () => getActiveController()?.insertImage(),
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'editor.setSearchHighlights',
          title: '设置查找高亮区间',
          category: '编辑',
          hiddenInPalette: true,
        },
        (ranges: unknown, queryState?: unknown) => {
          getActiveController()?.setSearchHighlights(
            Array.isArray(ranges) ? ranges : [],
            queryState as (PreviewFindQuery & { activeIdx: number }) | undefined,
          );
        },
        manifest.id,
      ),
    );

    const regFmt = (id: string, title: string, combo: string, fn: () => void): void => {
      ctx.subscriptions.add(
        ctx.commands.register(
          {
            id,
            title,
            category: '格式',
            when: 'hasActiveDoc && viewMode != "reading"',
            defaultKeybinding: combo,
          },
          fn,
          manifest.id,
        ),
      );
      if (combo) {
        ctx.subscriptions.add(
          ctx.keybindings.registerDefault(id, combo, {
            when: 'editorFocus && !modalOpen',
            pluginId: manifest.id,
          }),
        );
      }
    };

    regFmt('fmt.bold', '加粗', 'CmdOrCtrl+B', () => getActiveController()?.wrapSelection('**'));
    regFmt('fmt.italic', '斜体', 'CmdOrCtrl+I', () => getActiveController()?.wrapSelection('*'));
    regFmt('fmt.strike', '删除线', 'CmdOrCtrl+D', () => getActiveController()?.wrapSelection('~~'));
    regFmt('fmt.code', '行内代码', 'CmdOrCtrl+`', () => getActiveController()?.wrapInlineCode());
    regFmt('fmt.link', '插入链接', 'CmdOrCtrl+K', () => getActiveController()?.insertLink());
    regFmt('fmt.codeblock', '插入代码块', 'CmdOrCtrl+Shift+C', () =>
      getActiveController()?.insertCodeBlock(),
    );
    regFmt('fmt.quote', '引用块', 'CmdOrCtrl+Shift+Q', () =>
      getActiveController()?.prefixSelectedLines('> '),
    );
    regFmt('fmt.ul', '无序列表', 'CmdOrCtrl+Shift+U', () =>
      getActiveController()?.prefixSelectedLines('- '),
    );
    regFmt('fmt.ol', '有序列表', 'CmdOrCtrl+Shift+O', () =>
      getActiveController()?.prefixSelectedLines('1. '),
    );
    regFmt('fmt.task', '任务列表', '', () => getActiveController()?.prefixSelectedLines('- [ ] '));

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
            allowExternalDeepLink: true,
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
          {
            key: 'livePreviewSyntaxStyle',
            label: '实时预览标记风格',
            description: '非当前编辑行的 Markdown 语法符号（#、**、*）是淡化显示还是完全折叠隐藏',
            kind: 'select',
            defaultValue: 'fade',
            options: [
              { value: 'fade', label: '柔和淡化（默认 · 光标不跳动）' },
              { value: 'hide', label: '完全隐藏（类 Typora / Obsidian 沉浸感）' },
            ],
          },
        ],
      }),
    );

    const writeClipboard = async (text: string): Promise<void> => {
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      if (desktop) await desktop.writeClipboardText(text);
      else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
    };

    // Plane B: Editor & Preview right-click context menu items
    const editorItems: Array<Parameters<typeof ctx.contextMenu.registerItem>[0]> = [
      {
        id: 'editor.ctx.cut',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '剪切',
        shortcut: 'Ctrl+X',
        group: '10.clipboard',
        order: 10,
        isEnabled: (t) => Boolean(t.hasSelection),
        action: () => getActiveController()?.cut(),
      },
      {
        id: 'editor.ctx.copy',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '复制',
        shortcut: 'Ctrl+C',
        group: '10.clipboard',
        order: 20,
        isEnabled: (t) => Boolean(t.hasSelection),
        action: () => getActiveController()?.copy(),
      },
      {
        id: 'editor.ctx.paste',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '粘贴',
        shortcut: 'Ctrl+V',
        group: '10.clipboard',
        order: 30,
        action: () => getActiveController()?.paste(),
      },
      {
        id: 'editor.ctx.selectAll',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '全选',
        shortcut: 'Ctrl+A',
        group: '10.clipboard',
        order: 40,
        action: () => getActiveController()?.selectAll(),
      },
      {
        id: 'editor.ctx.bold',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '加粗',
        shortcut: 'Ctrl+B',
        group: '20.format',
        order: 10,
        action: () => getActiveController()?.wrapSelection('**'),
      },
      {
        id: 'editor.ctx.italic',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '斜体',
        shortcut: 'Ctrl+I',
        group: '20.format',
        order: 20,
        action: () => getActiveController()?.wrapSelection('*'),
      },
      {
        id: 'editor.ctx.code',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '行内代码',
        shortcut: 'Ctrl+`',
        group: '20.format',
        order: 30,
        action: () => getActiveController()?.wrapInlineCode(),
      },
      {
        id: 'editor.ctx.link',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '插入链接',
        shortcut: 'Ctrl+K',
        group: '20.format',
        order: 40,
        action: () => getActiveController()?.insertLink(),
      },
      {
        id: 'editor.ctx.codeblock',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '插入代码块',
        shortcut: 'Ctrl+Shift+C',
        group: '20.format',
        order: 50,
        action: () => getActiveController()?.insertCodeBlock(),
      },
      {
        id: 'editor.ctx.image',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '插入本地图片…',
        group: '20.format',
        order: 60,
        action: () => getActiveController()?.insertImage(),
      },
      {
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
      },
      {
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
      },
      {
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
            const isEn = ctx.i18n.getLocale().startsWith('en');
            ctx.notifications.notify('info', isEn ? 'Copied selected text' : '已复制选中文本');
          }
        },
      },
      {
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
            const isEn = ctx.i18n.getLocale().startsWith('en');
            ctx.notifications.notify('success', isEn ? 'Copied code block' : '已复制代码块内容');
          }
        },
      },
      {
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
            const isEn = ctx.i18n.getLocale().startsWith('en');
            ctx.notifications.notify('info', isEn ? 'Copied link address' : '已复制链接地址');
          }
        },
      },
      {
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
      },
      {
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
      },
      {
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
      },
      {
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
      },
    ];
    for (const item of editorItems) {
      ctx.subscriptions.add(ctx.contextMenu.registerItem(item));
    }
  },
};
