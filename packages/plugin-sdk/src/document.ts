import type { Disposable } from './disposable.ts';

export type LineEnding = 'LF' | 'CRLF';
export type DocumentViewMode = 'live' | 'split' | 'source' | 'reading';
export type ExternalFileState = 'clean' | 'changed' | 'deleted';

export interface DocumentRecord {
  readonly id: string;
  readonly filePath: string | null;
  readonly name: string;
  /** Internal normalized LF content. */
  readonly content: string;
  /** Last saved normalized LF content (for Invariant #2 dirty comparison). */
  readonly savedContent: string;
  readonly eol: LineEnding;
  readonly dirty: boolean;
  readonly mtime: number;
  readonly viewMode: DocumentViewMode;
  readonly cursorOffset: number;
  readonly selectionAnchor: number;
  readonly selectionHead: number;
  readonly scrollTop: number;
  readonly externalState: ExternalFileState;
  readonly activeViewProviderId?: string;
}

export interface TextChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface DocumentTransaction {
  readonly docId: string;
  readonly changes: ReadonlyArray<TextChange>;
  readonly selection?: { readonly anchor: number; readonly head?: number };
  readonly origin: string;
  readonly addToHistory?: boolean;
}

export interface IDocumentService {
  openDocument(input: {
    id?: string;
    filePath: string | null;
    name: string;
    content: string;
    eol?: LineEnding;
    mtime?: number;
    activate?: boolean;
  }): DocumentRecord;
  createUntitled(name?: string, initialContent?: string): DocumentRecord;
  getDocument(docId: string): DocumentRecord | undefined;
  findByPath(filePath: string): DocumentRecord | undefined;
  listDocuments(): ReadonlyArray<DocumentRecord>;
  getActiveDocument(): DocumentRecord | undefined;
  setActiveDocument(docId: string | null): void;
  closeDocument(docId: string): boolean;
  applyTransaction(tx: DocumentTransaction): DocumentRecord;
  undo(docId: string): DocumentRecord | undefined;
  redo(docId: string): DocumentRecord | undefined;
  canUndo(docId: string): boolean;
  canRedo(docId: string): boolean;
  markSaved(
    docId: string,
    opts?: { filePath?: string; name?: string; mtime?: number },
  ): DocumentRecord;
  reloadContent(docId: string, content: string, eol: LineEnding, mtime: number): DocumentRecord;
  setExternalState(docId: string, state: ExternalFileState): void;
  updateViewState(
    docId: string,
    patch: Partial<
      Pick<
        DocumentRecord,
        | 'viewMode'
        | 'cursorOffset'
        | 'selectionAnchor'
        | 'selectionHead'
        | 'scrollTop'
        | 'activeViewProviderId'
      >
    >,
  ): void;
  updatePathPrefix(oldRoot: string, newRoot: string, isDir: boolean): void;
  onDidChange(listener: () => void): Disposable;
}

/**
 * Plane C: Block Widgets, Inline Widgets, Context Hooks & Transaction Bridge.
 */
export interface BlockWidgetMatch {
  readonly from: number;
  readonly to: number;
  readonly rawText: string;
  readonly language?: string;
  readonly data: unknown;
}

export interface BlockWidgetRenderContext {
  readonly match: BlockWidgetMatch;
  readonly docId: string;
  readonly docPath: string | null;
  readonly commit: (changes: ReadonlyArray<TextChange>) => void;
  readonly executeCommand: (cmdId: string, ...args: unknown[]) => Promise<unknown>;
  readonly toggleSource: () => void;
}

export interface IBlockWidgetProvider {
  readonly id: string;
  readonly pluginId: string;
  readonly priority?: number;
  /** When true (default), lower-priority matches overlapping this range are dropped (F3). */
  readonly exclusive?: boolean;
  match(docText: string, docPath: string | null): BlockWidgetMatch[];
  render(ctx: BlockWidgetRenderContext): unknown;
}

export interface ResolvedBlockWidget {
  readonly provider: IBlockWidgetProvider;
  readonly match: BlockWidgetMatch;
}

export interface InlineWidgetMatch {
  readonly from: number;
  readonly to: number;
  readonly rawText: string;
  readonly data: unknown;
}

export interface InlineWidgetRenderContext {
  readonly match: InlineWidgetMatch;
  readonly docId: string;
  readonly commit: (changes: ReadonlyArray<TextChange>) => void;
  readonly executeCommand: (cmdId: string, ...args: unknown[]) => Promise<unknown>;
}

export interface IInlineWidgetProvider {
  readonly id: string;
  readonly pluginId: string;
  readonly priority?: number;
  readonly exclusive?: boolean;
  matchLine(lineText: string, lineFrom: number): InlineWidgetMatch[];
  render(ctx: InlineWidgetRenderContext): unknown;
}

export interface ResolvedInlineWidget {
  readonly provider: IInlineWidgetProvider;
  readonly match: InlineWidgetMatch;
}

export interface SlashMenuExecuteContext {
  readonly docId: string;
  readonly range: { readonly from: number; readonly to: number };
  readonly dispatch: (tx: DocumentTransaction) => void;
  readonly executeCommand: (cmdId: string, ...args: unknown[]) => Promise<unknown>;
}

export interface ISlashMenuItem {
  readonly id: string;
  readonly pluginId: string;
  readonly label: string;
  readonly keywords: ReadonlyArray<string>;
  readonly description?: string;
  readonly icon?: string;
  readonly when?: string;
  readonly order?: number;
  execute(ctx: SlashMenuExecuteContext): void | Promise<void>;
}

export interface SelectionBubbleContext {
  readonly docId: string;
  readonly from: number;
  readonly to: number;
  readonly selectedText: string;
  readonly dispatch: (tx: DocumentTransaction) => void;
  readonly executeCommand: (cmdId: string, ...args: unknown[]) => Promise<unknown>;
}

export interface ISelectionBubbleItem {
  readonly id: string;
  readonly pluginId: string;
  readonly label: string;
  readonly icon?: string;
  readonly when?: string;
  readonly order?: number;
  execute(ctx: SelectionBubbleContext): void | Promise<void>;
}

export interface GutterAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly onClick: () => void | Promise<void>;
}

export interface IGutterActionProvider {
  readonly id: string;
  readonly pluginId: string;
  readonly when?: string;
  getLineActions(lineNumber: number, lineText: string, docId: string): GutterAction[];
}

export interface WidgetConflictRecord {
  readonly kind: 'block' | 'inline';
  readonly winnerProviderId: string;
  readonly droppedProviderId: string;
  readonly range: { readonly from: number; readonly to: number };
}

export interface IDocumentExtensionRegistry {
  registerBlockWidget(provider: IBlockWidgetProvider): Disposable;
  registerInlineWidget(provider: IInlineWidgetProvider): Disposable;
  registerSlashMenuItem(item: ISlashMenuItem): Disposable;
  registerSelectionBubbleItem(item: ISelectionBubbleItem): Disposable;
  registerGutterActionProvider(provider: IGutterActionProvider): Disposable;
  resolveBlockWidgets(
    docText: string,
    docPath: string | null,
  ): {
    readonly widgets: ReadonlyArray<ResolvedBlockWidget>;
    readonly conflicts: ReadonlyArray<WidgetConflictRecord>;
  };
  resolveInlineWidgets(
    lineText: string,
    lineFrom: number,
  ): {
    readonly widgets: ReadonlyArray<ResolvedInlineWidget>;
    readonly conflicts: ReadonlyArray<WidgetConflictRecord>;
  };
  getSlashMenuItems(query?: string): ReadonlyArray<ISlashMenuItem>;
  getSelectionBubbleItems(): ReadonlyArray<ISelectionBubbleItem>;
  getGutterActions(
    lineNumber: number,
    lineText: string,
    docId: string,
  ): ReadonlyArray<GutterAction>;
  setTransactionDispatcher(dispatcher: (tx: DocumentTransaction) => void): Disposable;
  dispatchTransaction(tx: DocumentTransaction): void;
  onDidChange(listener: () => void): Disposable;
}

/**
 * F5: Strict Standard CommonMark / GFM Multi-Stage Markdown Pipeline.
 */
export type MarkdownPipelineStage =
  'pre-parse' | 'ast-transform' | 'widget-render' | 'post-sanitize';

export interface MarkdownPipelineContext {
  readonly docId?: string;
  readonly docPath?: string | null;
  readonly meta: Record<string, unknown>;
}

export interface IMarkdownPipelineHook {
  readonly id: string;
  readonly pluginId: string;
  readonly stage: MarkdownPipelineStage;
  readonly priority?: number;
  transform(input: string, ctx: MarkdownPipelineContext): string;
}

export interface IMarkdownPipeline {
  registerHook(hook: IMarkdownPipelineHook): Disposable;
  runStage(
    stage: MarkdownPipelineStage,
    input: string,
    ctx?: Partial<MarkdownPipelineContext>,
  ): string;
  getHooks(stage: MarkdownPipelineStage): ReadonlyArray<IMarkdownPipelineHook>;
  onDidChange(listener: () => void): Disposable;
}

/**
 * F7: Non-Polluting Document Sidecar Metadata Store.
 */
export interface IDocumentMetaStore {
  get<T = unknown>(docKey: string, namespace: string): T | undefined;
  set<T = unknown>(docKey: string, namespace: string, value: T): void;
  delete(docKey: string, namespace: string): void;
  getAllForDoc(docKey: string): Readonly<Record<string, unknown>>;
  exportSnapshot(): Record<string, Record<string, unknown>>;
  loadSnapshot(snapshot: Record<string, Record<string, unknown>>): void;
  onDidChange(listener: (docKey: string, namespace: string) => void): Disposable;
}
