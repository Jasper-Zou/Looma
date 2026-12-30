import {
  normalizePathKey,
  toDisposable,
  type Disposable,
  type IDocumentMetaStore,
} from '@looma/plugin-sdk';

/**
 * F7: Non-Polluting Document Sidecar Metadata Store.
 * Stores per-document plugin metadata externally so standard `.md` files stay 100% pure.
 */
export class DocumentMetaStore implements IDocumentMetaStore {
  private data: Record<string, Record<string, unknown>> = {};
  private readonly listeners = new Set<(docKey: string, namespace: string) => void>();
  private readonly caseInsensitive?: boolean;

  constructor(options?: { readonly caseInsensitive?: boolean }) {
    this.caseInsensitive = options?.caseInsensitive;
  }

  get<T = unknown>(docKey: string, namespace: string): T | undefined {
    const bucket = this.data[this.normKey(docKey)];
    if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, namespace)) {
      return undefined;
    }
    return bucket[namespace] as T;
  }

  set<T = unknown>(docKey: string, namespace: string, value: T): void {
    const key = this.normKey(docKey);
    let bucket = this.data[key];
    if (!bucket) {
      bucket = {};
      this.data[key] = bucket;
    }
    bucket[namespace] = value;
    this.notify(key, namespace);
  }

  delete(docKey: string, namespace: string): void {
    const key = this.normKey(docKey);
    const bucket = this.data[key];
    if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, namespace)) return;
    delete bucket[namespace];
    if (Object.keys(bucket).length === 0) {
      delete this.data[key];
    }
    this.notify(key, namespace);
  }

  getAllForDoc(docKey: string): Readonly<Record<string, unknown>> {
    return { ...(this.data[this.normKey(docKey)] ?? {}) };
  }

  exportSnapshot(): Record<string, Record<string, unknown>> {
    return structuredClone(this.data);
  }

  loadSnapshot(snapshot: Record<string, Record<string, unknown>>): void {
    this.data = structuredClone(snapshot);
  }

  onDidChange(listener: (docKey: string, namespace: string) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private normKey(docKey: string): string {
    return normalizePathKey(docKey, this.caseInsensitive);
  }

  private notify(docKey: string, namespace: string): void {
    for (const fn of [...this.listeners]) fn(docKey, namespace);
  }
}
