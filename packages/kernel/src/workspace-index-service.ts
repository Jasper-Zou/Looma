import {
  extractHeadings,
  normalizePathKey,
  toDisposable,
  type Disposable,
  type IndexedDocumentEntry,
  type IIndexExtractor,
  type IWorkspaceIndexService,
} from '@looma/plugin-sdk';

/**
 * F10: Shared Incremental Workspace Index Engine.
 * Maintains a single cached in-memory index across the workspace so outline,
 * quick-open, and future backlinks/tags/graph plugins never re-scan disk redundantly.
 */
export class WorkspaceIndexService implements IWorkspaceIndexService {
  private readonly entries = new Map<string, IndexedDocumentEntry>();
  private readonly rawContents = new Map<string, string>();
  private readonly extractors: IIndexExtractor<unknown>[] = [];
  private readonly listeners = new Set<(changedPath?: string) => void>();
  private readonly caseInsensitive?: boolean;

  constructor(options?: { readonly caseInsensitive?: boolean }) {
    this.caseInsensitive = options?.caseInsensitive;
  }

  registerExtractor<T>(extractor: IIndexExtractor<T>): Disposable {
    this.extractors.push(extractor as IIndexExtractor<unknown>);
    // Backfill newly registered extractor over already-indexed documents
    for (const [key, entry] of this.entries) {
      const content = this.rawContents.get(key);
      if (content === undefined) continue;
      const nextExtracted = { ...entry.extracted };
      try {
        nextExtracted[extractor.namespace] = extractor.extract(content, entry.path);
      } catch {
        // Isolate faulty extractor
      }
      this.entries.set(key, { ...entry, extracted: nextExtracted });
    }
    this.notify();

    return toDisposable(() => {
      const idx = this.extractors.indexOf(extractor as IIndexExtractor<unknown>);
      if (idx >= 0) {
        this.extractors.splice(idx, 1);
        for (const [key, entry] of this.entries) {
          const nextExtracted = { ...entry.extracted };
          delete nextExtracted[extractor.namespace];
          this.entries.set(key, { ...entry, extracted: nextExtracted });
        }
        this.notify();
      }
    });
  }

  indexDocument(
    filePath: string,
    name: string,
    content: string,
    mtime: number,
  ): IndexedDocumentEntry {
    const key = this.normKey(filePath);
    const headings = extractHeadings(content);
    const extracted: Record<string, unknown> = {};

    for (const extractor of this.extractors) {
      try {
        extracted[extractor.namespace] = extractor.extract(content, filePath);
      } catch {
        // Isolate faulty extractor
      }
    }

    const entry: IndexedDocumentEntry = {
      path: filePath,
      name,
      mtime,
      headings,
      extracted,
    };

    this.entries.set(key, entry);
    this.rawContents.set(key, content);
    this.notify(filePath);
    return entry;
  }

  removeDocument(filePath: string): void {
    const key = this.normKey(filePath);
    const existed = this.entries.delete(key);
    this.rawContents.delete(key);
    if (existed) this.notify(filePath);
  }

  clear(): void {
    if (this.entries.size === 0) return;
    this.entries.clear();
    this.rawContents.clear();
    this.notify();
  }

  getEntry(filePath: string): IndexedDocumentEntry | undefined {
    return this.entries.get(this.normKey(filePath));
  }

  listEntries(): ReadonlyArray<IndexedDocumentEntry> {
    return Array.from(this.entries.values());
  }

  queryByNamespace<T = unknown>(namespace: string): ReadonlyArray<{ path: string; data: T }> {
    const results: Array<{ path: string; data: T }> = [];
    for (const entry of this.entries.values()) {
      if (Object.prototype.hasOwnProperty.call(entry.extracted, namespace)) {
        results.push({ path: entry.path, data: entry.extracted[namespace] as T });
      }
    }
    return results;
  }

  onDidChange(listener: (changedPath?: string) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private normKey(p: string): string {
    return normalizePathKey(p, this.caseInsensitive);
  }

  private notify(changedPath?: string): void {
    for (const fn of [...this.listeners]) fn(changedPath);
  }
}
