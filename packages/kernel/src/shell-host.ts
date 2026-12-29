import {
  toDisposable,
  WorkbenchShellToken,
  type Disposable,
  type IContextKeyService,
  type INotificationService,
  type IServiceRegistry,
  type IShellHost,
  type IWorkbenchShell,
  type ShellFaultRecord,
} from '@looma/plugin-sdk';

/**
 * Plane A: Workbench Shell Host with priority + pin resolution and automatic
 * circuit-breaker fallback when a custom shell plugin crashes.
 */
export class ShellHost implements IShellHost {
  private readonly faultedPlugins = new Set<string>();
  private readonly faultHistory: ShellFaultRecord[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly serviceSub: Disposable;

  constructor(
    private readonly services: IServiceRegistry,
    private readonly contextKeys: IContextKeyService,
    private readonly notifications: INotificationService,
    private readonly onPluginFault?: (pluginId: string, error: unknown) => void,
  ) {
    this.serviceSub = this.services.onDidChange(WorkbenchShellToken, () => {
      this.syncContextKey();
      this.notify();
    });
    this.syncContextKey();
  }

  getActiveShell(): { pluginId: string; priority: number; shell: IWorkbenchShell } | undefined {
    const candidates = this.services.getAll(WorkbenchShellToken);
    const healthy = candidates.find((c) => !this.faultedPlugins.has(c.pluginId));
    if (!healthy) return undefined;
    return {
      pluginId: healthy.pluginId,
      priority: healthy.priority,
      shell: healthy.impl,
    };
  }

  reportShellCrash(
    pluginId: string,
    error: unknown,
  ): { fallbackShell?: IWorkbenchShell; fault: ShellFaultRecord } {
    const current = this.services.getAll(WorkbenchShellToken).find((c) => c.pluginId === pluginId);

    const errorMessage = error instanceof Error ? error.message : String(error);
    const fault: ShellFaultRecord = {
      shellId: current?.impl.id ?? 'unknown',
      pluginId,
      errorMessage,
      timestamp: Date.now(),
    };

    this.faultedPlugins.add(pluginId);
    this.faultHistory.push(fault);
    this.onPluginFault?.(pluginId, error);

    // If crashed shell was pinned, release pin so fallback becomes active cleanly
    if (this.services.getPinned(WorkbenchShellToken) === pluginId) {
      this.services.pin(WorkbenchShellToken, null);
    }

    const fallback = this.getActiveShell();
    this.syncContextKey();
    this.notifications.notify('error', `外壳插件 "${pluginId}" 发生异常，已自动回退至安全外壳`, {
      detail: errorMessage,
      durationMs: 8000,
    });
    this.notify();

    return {
      fallbackShell: fallback?.shell,
      fault,
    };
  }

  clearShellFault(pluginId: string): void {
    if (this.faultedPlugins.delete(pluginId)) {
      this.syncContextKey();
      this.notify();
    }
  }

  getFaultHistory(): ReadonlyArray<ShellFaultRecord> {
    return [...this.faultHistory];
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  dispose(): void {
    this.serviceSub.dispose();
    this.listeners.clear();
  }

  private syncContextKey(): void {
    const active = this.getActiveShell();
    this.contextKeys.set('shellId', active?.shell.id ?? null);
    this.contextKeys.set('shellPluginId', active?.pluginId ?? null);
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
