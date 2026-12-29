import {
  toDisposable,
  type Disposable,
  type DocumentRecord,
  type IViewProvider,
  type IViewRegistry,
} from '@looma/plugin-sdk';

function matchExtension(filePath: string | null, supported: ReadonlyArray<string>): boolean {
  if (!filePath) {
    // Untitled documents default to markdown providers
    return supported.some((ext) => ext.toLowerCase() === '.md' || ext === '*');
  }
  const lower = filePath.toLowerCase();
  return supported.some((ext) => ext === '*' || lower.endsWith(ext.toLowerCase()));
}

/**
 * Plane D + F11: Multi-File-Type View Provider Registry.
 * Allows multiple perspectives on `.md` (Editor, Mindmap, Slides) as well as
 * specialized viewers for `.draw.svg`, `.csv`, `.json`, etc.
 */
export class ViewRegistry implements IViewRegistry {
  private readonly providers = new Map<string, IViewProvider>();
  private readonly listeners = new Set<() => void>();

  register(provider: IViewProvider): Disposable {
    this.providers.set(provider.id, provider);
    this.notify();
    return toDisposable(() => {
      if (this.providers.get(provider.id) === provider) {
        this.providers.delete(provider.id);
        this.notify();
      }
    });
  }

  getProvidersForFile(filePath: string | null, doc?: DocumentRecord): ReadonlyArray<IViewProvider> {
    return Array.from(this.providers.values())
      .filter((p) => {
        if (doc && p.canHandle) return p.canHandle(filePath, doc);
        return matchExtension(filePath, p.supportedExtensions);
      })
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  getDefaultProvider(filePath: string | null, doc?: DocumentRecord): IViewProvider | undefined {
    return this.getProvidersForFile(filePath, doc)[0];
  }

  get(id: string): IViewProvider | undefined {
    return this.providers.get(id);
  }

  list(): ReadonlyArray<IViewProvider> {
    return Array.from(this.providers.values()).sort(
      (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
    );
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
