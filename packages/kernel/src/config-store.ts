import { toDisposable, type Disposable, type IPluginConfigScope } from '@looma/plugin-sdk';

export interface ConfigPersistenceAdapter {
  load(): Record<string, Record<string, unknown>>;
  save(data: Record<string, Record<string, unknown>>): void;
}

/**
 * Plugin-namespaced isolated configuration store with optional persistence backend.
 */
export class ConfigStore {
  private data: Record<string, Record<string, unknown>> = {};
  private readonly listeners = new Map<string, Set<(key: string) => void>>();

  constructor(private readonly adapter?: ConfigPersistenceAdapter) {
    if (adapter) {
      this.data = adapter.load();
    }
  }

  forPlugin(pluginId: string): IPluginConfigScope {
    return {
      get: <T = unknown>(key: string, defaultValue?: T): T | undefined => {
        const bucket = this.data[pluginId];
        if (bucket && Object.prototype.hasOwnProperty.call(bucket, key)) {
          return bucket[key] as T;
        }
        return defaultValue;
      },
      set: <T = unknown>(key: string, value: T): void => {
        let bucket = this.data[pluginId];
        if (!bucket) {
          bucket = {};
          this.data[pluginId] = bucket;
        }
        bucket[key] = value;
        this.persist();
        this.notify(pluginId, key);
      },
      delete: (key: string): void => {
        const bucket = this.data[pluginId];
        if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, key)) return;
        delete bucket[key];
        this.persist();
        this.notify(pluginId, key);
      },
      getAll: (): Readonly<Record<string, unknown>> => {
        return { ...(this.data[pluginId] ?? {}) };
      },
      onDidChange: (listener: (key: string) => void): Disposable => {
        const set = this.listeners.get(pluginId) ?? new Set<(key: string) => void>();
        set.add(listener);
        this.listeners.set(pluginId, set);
        return toDisposable(() => {
          const current = this.listeners.get(pluginId);
          if (!current) return;
          current.delete(listener);
          if (current.size === 0) this.listeners.delete(pluginId);
        });
      },
    };
  }

  exportAll(): Record<string, Record<string, unknown>> {
    return structuredClone(this.data);
  }

  importAll(snapshot: Record<string, Record<string, unknown>>): void {
    this.data = structuredClone(snapshot);
    this.persist();
  }

  private persist(): void {
    this.adapter?.save(this.data);
  }

  private notify(pluginId: string, key: string): void {
    const set = this.listeners.get(pluginId);
    if (!set) return;
    for (const fn of [...set]) fn(key);
  }
}
