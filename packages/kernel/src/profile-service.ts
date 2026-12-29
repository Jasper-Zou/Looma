import {
  toDisposable,
  WorkbenchShellToken,
  type Disposable,
  type ILayoutEngine,
  type IPluginManager,
  type IProfileService,
  type IServiceRegistry,
  type IStyleTokenService,
  type WorkspaceProfile,
} from '@looma/plugin-sdk';

/**
 * F9: Workspace Profiles ("织机配方") — Captures, exports, imports, and switches
 * complete snapshots of Shell Pin + Layout Blueprint + Theme + Style Overrides + Enabled Plugins.
 */
export class ProfileService implements IProfileService {
  private readonly profiles = new Map<string, WorkspaceProfile>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly services: IServiceRegistry,
    private readonly layout: ILayoutEngine,
    private readonly styles: IStyleTokenService,
    private readonly getPluginManager: () => IPluginManager,
  ) {}

  captureCurrent(meta: { id: string; name: string; description?: string }): WorkspaceProfile {
    const profile: WorkspaceProfile = {
      id: meta.id,
      name: meta.name,
      description: meta.description,
      version: 1,
      pinnedShellPluginId: this.services.getPinned(WorkbenchShellToken),
      layout: this.layout.getBlueprint(),
      activeThemeId: this.styles.getActiveThemeId(),
      styleOverrides: { ...this.styles.getUserOverrides() },
      enabledPlugins: { ...this.getPluginManager().getEnabledMap() },
    };
    return profile;
  }

  saveProfile(profile: WorkspaceProfile): void {
    this.profiles.set(profile.id, structuredClone(profile));
    this.notify();
  }

  deleteProfile(profileId: string): boolean {
    const removed = this.profiles.delete(profileId);
    if (removed) this.notify();
    return removed;
  }

  getProfile(profileId: string): WorkspaceProfile | undefined {
    const p = this.profiles.get(profileId);
    return p ? structuredClone(p) : undefined;
  }

  listProfiles(): ReadonlyArray<WorkspaceProfile> {
    return Array.from(this.profiles.values()).map((p) => structuredClone(p));
  }

  async applyProfile(profileId: string): Promise<void> {
    const profile = this.profiles.get(profileId);
    if (!profile) {
      throw new Error(`Workspace profile not found: "${profileId}"`);
    }

    const pm = this.getPluginManager();
    for (const [pluginId, shouldEnable] of Object.entries(profile.enabledPlugins)) {
      const info = pm.getPluginInfo(pluginId);
      if (!info) continue;
      if (shouldEnable && info.status !== 'active') {
        await pm.activate(pluginId);
      } else if (!shouldEnable && info.status === 'active') {
        await pm.deactivate(pluginId);
      }
    }

    this.services.pin(WorkbenchShellToken, profile.pinnedShellPluginId);
    this.layout.applyBlueprint(profile.layout);
    if (profile.activeThemeId) {
      this.styles.setActiveTheme(profile.activeThemeId);
    }
    this.styles.setUserOverrides(profile.styleOverrides);
    this.notify();
  }

  exportProfileJson(profileId: string): string {
    const profile = this.profiles.get(profileId);
    if (!profile) {
      throw new Error(`Workspace profile not found: "${profileId}"`);
    }
    return JSON.stringify(profile, null, 2);
  }

  importProfileJson(json: string): WorkspaceProfile {
    const parsed = JSON.parse(json) as unknown;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof (parsed as WorkspaceProfile).id !== 'string' ||
      typeof (parsed as WorkspaceProfile).name !== 'string' ||
      !(parsed as WorkspaceProfile).layout
    ) {
      throw new Error('Invalid WorkspaceProfile JSON');
    }
    const profile = structuredClone(parsed as WorkspaceProfile);
    this.saveProfile(profile);
    return profile;
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
