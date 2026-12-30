import {
  detectLineEnding,
  isContentModified,
  normalizeLineEndings,
  replacePathPrefixSafe,
  stripBom,
  toDisposable,
  type Disposable,
  type DocumentRecord,
  type DocumentTransaction,
  type ExternalFileState,
  type IDocumentService,
  type LineEnding,
  type TextChange,
} from '@looma/plugin-sdk';

interface HistoryEntry {
  readonly beforeContent: string;
  readonly afterContent: string;
  readonly beforeCursor: number;
  readonly afterCursor: number;
  readonly origin: string;
}

interface InternalDocState {
  record: DocumentRecord;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
}

function normalizeDocPathKey(p: string): string {
  const norm = p.replace(/[\\/]+/g, '/');
  const caseInsensitive =
    (typeof process !== 'undefined' && process.platform === 'win32') || /^[a-zA-Z]:\//.test(norm);
  return caseInsensitive ? norm.toLowerCase() : norm;
}

function applyTextChanges(content: string, changes: ReadonlyArray<TextChange>): string {
  if (changes.length === 0) return content;
  // Apply from end to start so earlier offsets remain valid
  const sorted = [...changes].sort((a, b) => b.from - a.from);
  let next = content;
  for (const ch of sorted) {
    const from = Math.max(0, Math.min(next.length, ch.from));
    const to = Math.max(from, Math.min(next.length, ch.to));
    next = next.slice(0, from) + normalizeLineEndings(ch.insert) + next.slice(to);
  }
  return next;
}

/**
 * Core Document Model living in the Microkernel (decoupled from any WorkbenchShell).
 * Guarantees that switching shells preserves all open documents, cursor offsets,
 * unsaved edits, EOL settings, and undo/redo history.
 */
export class DocumentService implements IDocumentService {
  private docSeq = 0;
  private untitledSeq = 0;
  private readonly docs = new Map<string, InternalDocState>();
  private activeId: string | null = null;
  private readonly listeners = new Set<() => void>();

  openDocument(input: {
    id?: string;
    filePath: string | null;
    name: string;
    content: string;
    eol?: LineEnding;
    mtime?: number;
    activate?: boolean;
  }): DocumentRecord {
    if (input.filePath) {
      const existing = this.findByPath(input.filePath);
      if (existing) {
        if (input.activate !== false) this.setActiveDocument(existing.id);
        return existing;
      }
    }

    const stripped = stripBom(input.content);
    const eol = input.eol ?? detectLineEnding(stripped);
    const normalized = normalizeLineEndings(stripped);
    const id = input.id ?? `doc-${++this.docSeq}`;

    const record: DocumentRecord = {
      id,
      filePath: input.filePath,
      name: input.name,
      content: normalized,
      savedContent: normalized,
      eol,
      dirty: false,
      mtime: input.mtime ?? Date.now(),
      viewMode: 'live',
      cursorOffset: 0,
      selectionAnchor: 0,
      selectionHead: 0,
      scrollTop: 0,
      externalState: 'clean',
    };

    this.docs.set(id, { record, undoStack: [], redoStack: [] });
    if (input.activate !== false || this.activeId === null) {
      this.activeId = id;
    }
    this.notify();
    return record;
  }

  createUntitled(name?: string, initialContent = ''): DocumentRecord {
    const idx = ++this.untitledSeq;
    const label = name ?? (idx === 1 ? '未命名.md' : `未命名 ${idx}.md`);
    return this.openDocument({
      filePath: null,
      name: label,
      content: initialContent,
      eol: 'LF',
      activate: true,
    });
  }

  getDocument(docId: string): DocumentRecord | undefined {
    return this.docs.get(docId)?.record;
  }

  findByPath(filePath: string): DocumentRecord | undefined {
    const key = normalizeDocPathKey(filePath);
    for (const state of this.docs.values()) {
      if (state.record.filePath && normalizeDocPathKey(state.record.filePath) === key) {
        return state.record;
      }
    }
    return undefined;
  }

  listDocuments(): ReadonlyArray<DocumentRecord> {
    return Array.from(this.docs.values()).map((s) => s.record);
  }

  getActiveDocument(): DocumentRecord | undefined {
    return this.activeId ? this.docs.get(this.activeId)?.record : undefined;
  }

  setActiveDocument(docId: string | null): void {
    if (docId !== null && !this.docs.has(docId)) return;
    if (this.activeId === docId) return;
    this.activeId = docId;
    this.notify();
  }

  closeDocument(docId: string): boolean {
    if (!this.docs.has(docId)) return false;
    const keys = Array.from(this.docs.keys());
    const idx = keys.indexOf(docId);
    this.docs.delete(docId);

    if (this.activeId === docId) {
      const remaining = Array.from(this.docs.keys());
      this.activeId = remaining[Math.min(idx, remaining.length - 1)] ?? null;
    }
    this.notify();
    return true;
  }

  applyTransaction(tx: DocumentTransaction): DocumentRecord {
    const state = this.docs.get(tx.docId);
    if (!state) {
      throw new Error(`Document not found: "${tx.docId}"`);
    }

    const prevContent = state.record.content;
    const nextContent = applyTextChanges(prevContent, tx.changes);
    const maxLen = nextContent.length;
    const clamp = (pos: number): number => Math.max(0, Math.min(maxLen, pos));
    const nextAnchor = clamp(tx.selection ? tx.selection.anchor : state.record.selectionAnchor);
    const nextHead = clamp(
      tx.selection ? (tx.selection.head ?? tx.selection.anchor) : state.record.selectionHead,
    );

    if (tx.addToHistory !== false && nextContent !== prevContent) {
      state.undoStack.push({
        beforeContent: prevContent,
        afterContent: nextContent,
        beforeCursor: state.record.cursorOffset,
        afterCursor: nextHead,
        origin: tx.origin,
      });
      // Bound in-memory undo history to prevent unbounded growth in headless/non-CM6 views
      if (state.undoStack.length > 100) {
        state.undoStack.shift();
      }
      state.redoStack.length = 0;
    }

    state.record = {
      ...state.record,
      content: nextContent,
      dirty: isContentModified(nextContent, state.record.savedContent),
      cursorOffset: nextHead,
      selectionAnchor: nextAnchor,
      selectionHead: nextHead,
    };

    this.notify();
    return state.record;
  }

  undo(docId: string): DocumentRecord | undefined {
    const state = this.docs.get(docId);
    if (!state || state.undoStack.length === 0) return undefined;
    const entry = state.undoStack.pop()!;
    state.redoStack.push(entry);
    state.record = {
      ...state.record,
      content: entry.beforeContent,
      dirty: isContentModified(entry.beforeContent, state.record.savedContent),
      cursorOffset: entry.beforeCursor,
      selectionAnchor: entry.beforeCursor,
      selectionHead: entry.beforeCursor,
    };
    this.notify();
    return state.record;
  }

  redo(docId: string): DocumentRecord | undefined {
    const state = this.docs.get(docId);
    if (!state || state.redoStack.length === 0) return undefined;
    const entry = state.redoStack.pop()!;
    state.undoStack.push(entry);
    state.record = {
      ...state.record,
      content: entry.afterContent,
      dirty: isContentModified(entry.afterContent, state.record.savedContent),
      cursorOffset: entry.afterCursor,
      selectionAnchor: entry.afterCursor,
      selectionHead: entry.afterCursor,
    };
    this.notify();
    return state.record;
  }

  canUndo(docId: string): boolean {
    return (this.docs.get(docId)?.undoStack.length ?? 0) > 0;
  }

  canRedo(docId: string): boolean {
    return (this.docs.get(docId)?.redoStack.length ?? 0) > 0;
  }

  markSaved(
    docId: string,
    opts?: { filePath?: string; name?: string; mtime?: number },
  ): DocumentRecord {
    const state = this.docs.get(docId);
    if (!state) throw new Error(`Document not found: "${docId}"`);
    state.record = {
      ...state.record,
      filePath: opts?.filePath ?? state.record.filePath,
      name: opts?.name ?? state.record.name,
      savedContent: state.record.content,
      dirty: false,
      mtime: opts?.mtime ?? Date.now(),
      externalState: 'clean',
    };
    this.notify();
    return state.record;
  }

  reloadContent(docId: string, content: string, eol: LineEnding, mtime: number): DocumentRecord {
    const state = this.docs.get(docId);
    if (!state) throw new Error(`Document not found: "${docId}"`);
    const normalized = normalizeLineEndings(stripBom(content));
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    state.record = {
      ...state.record,
      content: normalized,
      savedContent: normalized,
      eol,
      dirty: false,
      mtime,
      externalState: 'clean',
    };
    this.notify();
    return state.record;
  }

  setExternalState(docId: string, externalState: ExternalFileState): void {
    const state = this.docs.get(docId);
    if (!state || state.record.externalState === externalState) return;
    state.record = { ...state.record, externalState };
    this.notify();
  }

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
  ): void {
    const state = this.docs.get(docId);
    if (!state) return;
    state.record = { ...state.record, ...patch };
    this.notify();
  }

  updatePathPrefix(oldRoot: string, newRoot: string, isDir: boolean): void {
    let changed = false;
    for (const state of this.docs.values()) {
      if (!state.record.filePath) continue;
      const updated = replacePathPrefixSafe(state.record.filePath, oldRoot, newRoot, isDir);
      if (updated !== state.record.filePath) {
        const parts = updated.split(/[\\/]/);
        const name = parts[parts.length - 1] || state.record.name;
        state.record = { ...state.record, filePath: updated, name };
        changed = true;
      }
    }
    if (changed) this.notify();
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
