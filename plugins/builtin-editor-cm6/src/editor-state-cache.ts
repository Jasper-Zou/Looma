import type { EditorState } from '@codemirror/state';

/**
 * Preserves per-document CodeMirror 6 EditorState (including the full `history()` undo/redo stack)
 * across Reading mode toggles and Plane A WorkbenchShell switches (fixes P0-2).
 */
export class EditorStateCache {
  private readonly states = new Map<string, EditorState>();

  get(docId: string): EditorState | undefined {
    return this.states.get(docId);
  }

  set(docId: string, state: EditorState): void {
    this.states.set(docId, state);
  }

  delete(docId: string): void {
    this.states.delete(docId);
  }

  pruneExcept(openDocIds: ReadonlySet<string>): void {
    for (const key of Array.from(this.states.keys())) {
      if (!openDocIds.has(key)) this.states.delete(key);
    }
  }

  clear(): void {
    this.states.clear();
  }
}
