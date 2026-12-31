import {
  DisposableStore,
  LOOMA_SDK_API_VERSION,
  toDisposable,
  type Disposable,
  type ExternalPluginLoader,
  type IPlugin,
  type IPluginManager,
  type PluginContext,
  type PluginManifest,
  type PluginRuntimeInfo,
  type PluginStatus,
} from '@looma/plugin-sdk';

interface SemVer {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

function parseSemVer(raw: string): SemVer | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(raw.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
  };
}

/**
 * Evaluate SemVer compatibility of a plugin's `apiVersion` range against current SDK version.
 * Supports `*`, `^1.0.0`, `~1.0.0`, `>=1.0.0`, or exact `1.0.0`.
 */
export function isApiVersionCompatible(
  requiredRange: string,
  sdkVersion: string = LOOMA_SDK_API_VERSION,
): boolean {
  const req = requiredRange.trim();
  if (req === '*' || req === '') return true;
  const sdk = parseSemVer(sdkVersion);
  if (!sdk) return false;

  if (req.startsWith('^')) {
    const target = parseSemVer(req.slice(1));
    if (!target) return false;
    if (sdk.major !== target.major) return false;
    if (sdk.minor !== target.minor) return sdk.minor > target.minor;
    return sdk.patch >= target.patch;
  }

  if (req.startsWith('~')) {
    const target = parseSemVer(req.slice(1));
    if (!target) return false;
    return sdk.major === target.major && sdk.minor === target.minor && sdk.patch >= target.patch;
  }

  if (req.startsWith('>=')) {
    const target = parseSemVer(req.slice(2));
    if (!target) return false;
    if (sdk.major !== target.major) return sdk.major > target.major;
    if (sdk.minor !== target.minor) return sdk.minor > target.minor;
    return sdk.patch >= target.patch;
  }

  const exact = parseSemVer(req);
  if (!exact) return false;
  return sdk.major === exact.major && sdk.minor === exact.minor && sdk.patch === exact.patch;
}

interface PluginEntry {
  manifest: PluginManifest;
  plugin: IPlugin;
  status: PluginStatus;
  activationTimeMs?: number;
  error?: string;
  faultCount: number;
  sourceDir?: string;
  loader?: ExternalPluginLoader;
  subscriptions?: DisposableStore;
}

export interface PluginManagerDeps {
  readonly createContext: (
    manifest: PluginManifest,
    subscriptions: DisposableStore,
  ) => PluginContext;
  readonly onEvent?: (eventName: string, payload: unknown) => Promise<void>;
  readonly sdkVersion?: string;
}

/**
 * Plugin lifecycle manager supporting SemVer gating, Kahn topological dependency ordering,
 * activation timing telemetry, RAII teardown, hot toggle, external dev hot-reload (F8),
 * Safe Mode, and fault circuit breaking.
 */
export class PluginManager implements IPluginManager {
  private readonly entries = new Map<string, PluginEntry>();
  private readonly listeners = new Set<() => void>();
  private readonly suspendedBySafeMode = new Set<string>();
  private safeMode = false;

  constructor(private readonly deps: PluginManagerDeps) {}

  registerPlugin(
    manifest: PluginManifest,
    plugin: IPlugin,
    options?: { sourceDir?: string; loader?: ExternalPluginLoader },
  ): void {
    if (this.entries.has(manifest.id)) {
      throw new Error(`Plugin already registered: "${manifest.id}"`);
    }

    const requiredApi = manifest.engines?.looma ?? manifest.apiVersion;
    const compatible = isApiVersionCompatible(requiredApi, this.deps.sdkVersion);
    const entry: PluginEntry = {
      manifest,
      plugin,
      status: compatible ? 'registered' : 'incompatible',
      error: compatible
        ? undefined
        : `Incompatible apiVersion "${requiredApi}" (SDK is ${this.deps.sdkVersion ?? LOOMA_SDK_API_VERSION})`,
      faultCount: 0,
      sourceDir: options?.sourceDir,
      loader: options?.loader,
    };
    this.entries.set(manifest.id, entry);
    this.notify();
  }

  async unregisterPlugin(pluginId: string): Promise<void> {
    const entry = this.entries.get(pluginId);
    if (!entry) return;
    if (entry.status === 'active' || entry.status === 'activating') {
      await this.deactivate(pluginId);
    }
    this.suspendedBySafeMode.delete(pluginId);
    this.entries.delete(pluginId);
    this.notify();
  }

  async activate(pluginId: string): Promise<boolean> {
    return this.activateInternal(pluginId, new Set());
  }

  private async activateInternal(pluginId: string, visiting: Set<string>): Promise<boolean> {
    const entry = this.entries.get(pluginId);
    if (!entry) {
      throw new Error(`Plugin not registered: "${pluginId}"`);
    }
    if (entry.status === 'active') return true;
    if (entry.status === 'incompatible') return false;
    // Detect circular dependency even when activate() is called directly outside activateAll() (Fixes B-05)
    if (visiting.has(pluginId)) {
      entry.status = 'faulted';
      entry.error = `Circular plugin dependency detected involving "${pluginId}"`;
      entry.faultCount++;
      this.notify();
      return false;
    }
    if (this.safeMode && !this.isAllowedInSafeMode(entry.manifest)) {
      entry.status = 'disabled';
      this.notify();
      return false;
    }

    visiting.add(pluginId);
    try {
      // Ensure declared dependencies are active first
      for (const depId of entry.manifest.dependencies ?? []) {
        const dep = this.entries.get(depId);
        if (!dep) {
          entry.status = 'faulted';
          entry.error = `Missing required dependency: "${depId}"`;
          entry.faultCount++;
          this.notify();
          return false;
        }
        if (dep.status !== 'active') {
          const ok = await this.activateInternal(depId, visiting);
          if (!ok) {
            entry.status = 'faulted';
            entry.error = `Dependency "${depId}" failed to activate`;
            entry.faultCount++;
            this.notify();
            return false;
          }
        }
      }

      const subscriptions = new DisposableStore();
      entry.status = 'activating';
      entry.error = undefined;
      entry.subscriptions = subscriptions;
      this.notify();

      const start = performance.now();
      try {
        const ctx = this.deps.createContext(entry.manifest, subscriptions);
        await entry.plugin.activate(ctx);
        entry.activationTimeMs = Math.round((performance.now() - start) * 100) / 100;
        entry.status = 'active';
        this.notify();
        await this.deps.onEvent?.('plugin:activated', {
          pluginId,
          activationTimeMs: entry.activationTimeMs,
        });
        return true;
      } catch (err) {
        entry.activationTimeMs = Math.round((performance.now() - start) * 100) / 100;
        entry.status = 'faulted';
        entry.error = err instanceof Error ? err.message : String(err);
        entry.faultCount++;
        try {
          subscriptions.dispose();
        } catch {
          // Ignore cleanup errors during rollback
        }
        entry.subscriptions = undefined;
        this.notify();
        await this.deps.onEvent?.('plugin:faulted', { pluginId, error: entry.error });
        return false;
      }
    } finally {
      visiting.delete(pluginId);
    }
  }

  async deactivate(pluginId: string): Promise<void> {
    const entry = this.entries.get(pluginId);
    if (!entry) return;
    if (entry.status !== 'active' && entry.status !== 'activating') {
      if (entry.status === 'registered') {
        entry.status = 'disabled';
        this.notify();
      }
      return;
    }

    // Deactivate dependent active plugins first to preserve dependency invariants
    for (const other of this.entries.values()) {
      if (other.status === 'active' && other.manifest.dependencies?.includes(pluginId)) {
        await this.deactivate(other.manifest.id);
      }
    }

    try {
      await entry.plugin.deactivate?.();
    } catch (err) {
      entry.error = err instanceof Error ? err.message : String(err);
      entry.faultCount++;
    } finally {
      try {
        entry.subscriptions?.dispose();
      } catch {
        // Ensure status transitions cleanly even if a disposer throws
      }
      entry.subscriptions = undefined;
      entry.status = 'disabled';
      this.notify();
      await this.deps.onEvent?.('plugin:deactivated', { pluginId });
    }
  }

  /** F8: Reload a local external plugin in place without restarting Looma. */
  async reloadExternalPlugin(pluginId: string): Promise<boolean> {
    const entry = this.entries.get(pluginId);
    if (!entry) {
      throw new Error(`Plugin not registered: "${pluginId}"`);
    }
    if (entry.manifest.kind !== 'external' || !entry.loader || !entry.sourceDir) {
      throw new Error(`Plugin "${pluginId}" does not support external hot-reload`);
    }

    const wasActive = entry.status === 'active';
    if (wasActive) {
      await this.deactivate(pluginId);
    }

    try {
      const loaded = await entry.loader(entry.manifest, entry.sourceDir);
      const nextPlugin = 'plugin' in loaded ? loaded.plugin : loaded;
      const nextManifest = 'plugin' in loaded && loaded.manifest ? loaded.manifest : entry.manifest;
      entry.plugin = nextPlugin;
      entry.manifest = nextManifest;
      entry.error = undefined;
      const requiredApi = nextManifest.engines?.looma ?? nextManifest.apiVersion;
      const compatible = isApiVersionCompatible(requiredApi, this.deps.sdkVersion);
      entry.status = compatible ? 'registered' : 'incompatible';
      if (!compatible) {
        entry.error = `Incompatible apiVersion "${requiredApi}" (SDK is ${this.deps.sdkVersion ?? LOOMA_SDK_API_VERSION})`;
        this.notify();
        return false;
      }
      this.notify();
      return await this.activate(pluginId);
    } catch (err) {
      entry.status = 'faulted';
      entry.error = err instanceof Error ? err.message : String(err);
      entry.faultCount++;
      this.notify();
      return false;
    }
  }

  async activateAll(enabledMap?: Readonly<Record<string, boolean>>): Promise<void> {
    const orderedIds = this.computeTopologicalOrder();
    for (const pluginId of orderedIds) {
      const entry = this.entries.get(pluginId);
      if (!entry || entry.status === 'incompatible') continue;

      const explicitlyConfigured =
        enabledMap && Object.prototype.hasOwnProperty.call(enabledMap, pluginId);
      const shouldEnable = explicitlyConfigured
        ? Boolean(enabledMap[pluginId])
        : entry.manifest.defaultEnabled !== false;

      if (!shouldEnable) {
        if (entry.status === 'registered') {
          entry.status = 'disabled';
        }
        continue;
      }

      if (this.safeMode && !this.isAllowedInSafeMode(entry.manifest)) {
        this.suspendedBySafeMode.add(pluginId);
        if (entry.status === 'registered') {
          entry.status = 'disabled';
        }
        continue;
      }

      await this.activate(pluginId);
    }
    this.notify();
  }

  async setSafeMode(enabled: boolean): Promise<void> {
    if (this.safeMode === enabled) return;
    this.safeMode = enabled;
    if (enabled) {
      // RAII snapshot: record every active non-essential plugin BEFORE cascade deactivation
      const toSuspend = Array.from(this.entries.values())
        .filter((entry) => entry.status === 'active' && !this.isAllowedInSafeMode(entry.manifest))
        .map((entry) => entry.manifest.id);
      for (const id of toSuspend) {
        this.suspendedBySafeMode.add(id);
      }
      for (const id of toSuspend) {
        const entry = this.entries.get(id);
        if (entry && (entry.status === 'active' || entry.status === 'activating')) {
          await this.deactivate(id);
        }
      }
    } else {
      // RAII restore: re-activate all plugins suspended by Safe Mode in topological dependency order
      const toRestore = new Set(this.suspendedBySafeMode);
      this.suspendedBySafeMode.clear();
      if (toRestore.size > 0) {
        const orderedIds = this.computeTopologicalOrder();
        for (const id of orderedIds) {
          if (!toRestore.has(id)) continue;
          const entry = this.entries.get(id);
          if (!entry || entry.status === 'active' || entry.status === 'incompatible') continue;
          await this.activate(id);
        }
      }
    }
    this.notify();
  }

  isSafeMode(): boolean {
    return this.safeMode;
  }

  reportPluginFault(pluginId: string, error: unknown): void {
    const entry = this.entries.get(pluginId);
    if (!entry) return;
    entry.faultCount++;
    entry.status = 'faulted';
    entry.error = error instanceof Error ? error.message : String(error);
    try {
      entry.subscriptions?.dispose();
    } catch {
      // Ignore cleanup failures while isolating a faulted plugin
    }
    entry.subscriptions = undefined;
    this.notify();
    void this.deps.onEvent?.('plugin:faulted', { pluginId, error: entry.error });
  }

  getPluginInfo(pluginId: string): PluginRuntimeInfo | undefined {
    const entry = this.entries.get(pluginId);
    return entry ? this.toInfo(entry) : undefined;
  }

  listPlugins(): ReadonlyArray<PluginRuntimeInfo> {
    return Array.from(this.entries.values()).map((e) => this.toInfo(e));
  }

  getEnabledMap(): Readonly<Record<string, boolean>> {
    const map: Record<string, boolean> = {};
    for (const [id, entry] of this.entries) {
      map[id] = entry.status === 'active';
    }
    return map;
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  /**
   * Kahn topological sort of registered plugins based on declared `dependencies`.
   * Throws an explicit error if a dependency cycle is detected.
   */
  computeTopologicalOrder(): ReadonlyArray<string> {
    const ids = Array.from(this.entries.keys());
    const inDegree = new Map<string, number>();
    const dependents = new Map<string, string[]>();

    for (const id of ids) {
      inDegree.set(id, 0);
      dependents.set(id, []);
    }

    for (const id of ids) {
      const deps = this.entries.get(id)?.manifest.dependencies ?? [];
      for (const depId of deps) {
        if (!this.entries.has(depId)) continue;
        dependents.get(depId)!.push(id);
        inDegree.set(id, (inDegree.get(id) ?? 0) + 1);
      }
    }

    const queue: string[] = [];
    for (const [id, deg] of inDegree) {
      if (deg === 0) queue.push(id);
    }

    const result: string[] = [];
    while (queue.length > 0) {
      const current = queue.shift()!;
      result.push(current);
      for (const next of dependents.get(current) ?? []) {
        const nextDeg = (inDegree.get(next) ?? 1) - 1;
        inDegree.set(next, nextDeg);
        if (nextDeg === 0) queue.push(next);
      }
    }

    if (result.length !== ids.length) {
      const remaining = ids.filter((id) => !result.includes(id));
      throw new Error(`Circular plugin dependency detected involving: ${remaining.join(', ')}`);
    }

    return result;
  }

  private isAllowedInSafeMode(manifest: PluginManifest): boolean {
    return manifest.kind === 'builtin' && manifest.essentialInSafeMode !== false;
  }

  private toInfo(entry: PluginEntry): PluginRuntimeInfo {
    return {
      manifest: entry.manifest,
      status: entry.status,
      activationTimeMs: entry.activationTimeMs,
      error: entry.error,
      faultCount: entry.faultCount,
      sourceDir: entry.sourceDir,
    };
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
