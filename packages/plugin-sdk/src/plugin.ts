import type { Disposable, DisposableStore } from './disposable.ts';
import type { ICommandRegistry, IKeybindingService } from './commands.ts';
import type { IContextKeyService } from './context-keys.ts';
import type {
  IDocumentExtensionRegistry,
  IDocumentMetaStore,
  IDocumentService,
  IMarkdownPipeline,
} from './document.ts';
import type { IEventBus } from './events.ts';
import type { IServiceRegistry } from './services.ts';
import type { IStyleTokenService } from './styles.ts';
import type {
  IDeepLinkService,
  II18nService,
  INotificationService,
  IProfileService,
  ISettingsRegistry,
  IViewRegistry,
  IWorkspaceIndexService,
} from './views-and-extensions.ts';
import type { IContextMenuService, ILayoutEngine, IShellHost, ISlotRegistry } from './workbench.ts';

export const LOOMA_SDK_API_VERSION = '1.0.0' as const;

/**
 * F8: Transparent plugin capability declarations displayed in Plugin Manager.
 */
export type PluginCapability =
  | 'style.tokens'
  | 'ui.slot'
  | 'ui.shell'
  | 'doc.widget'
  | 'doc.pipeline'
  | 'view.provider'
  | 'vfs.read'
  | 'vfs.write'
  | 'index.extract'
  | 'command.deeplink'
  | 'net.fetch';

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  /** SemVer compatibility range against LOOMA_SDK_API_VERSION (e.g. "^1.0.0"). */
  readonly apiVersion: string;
  /** Optional marketplace-ready engine range (preferred alias for future registry plugins). */
  readonly engines?: { readonly looma?: string };
  readonly kind: 'builtin' | 'external';
  readonly main: string;
  /** Optional relative CSS stylesheet path loaded & scoped automatically for external plugins. */
  readonly styles?: string;
  readonly description?: string;
  readonly author?: string;
  readonly repository?: string;
  readonly homepage?: string;
  readonly license?: string;
  readonly keywords?: ReadonlyArray<string>;
  readonly dependencies?: ReadonlyArray<string>;
  readonly capabilities?: ReadonlyArray<PluginCapability>;
  readonly defaultEnabled?: boolean;
  /** Core built-in plugins kept active even in Safe Mode. */
  readonly essentialInSafeMode?: boolean;
}

export type PluginStatus =
  'registered' | 'activating' | 'active' | 'disabled' | 'faulted' | 'incompatible';

export interface PluginRuntimeInfo {
  readonly manifest: PluginManifest;
  readonly status: PluginStatus;
  readonly activationTimeMs?: number;
  readonly error?: string;
  readonly faultCount: number;
  readonly sourceDir?: string;
}

export interface IPluginConfigScope {
  get<T = unknown>(key: string, defaultValue?: T): T | undefined;
  set<T = unknown>(key: string, value: T): void;
  delete(key: string): void;
  getAll(): Readonly<Record<string, unknown>>;
  onDidChange(listener: (key: string) => void): Disposable;
}

export interface PluginContext {
  readonly manifest: PluginManifest;
  readonly services: IServiceRegistry;
  readonly commands: ICommandRegistry;
  readonly keybindings: IKeybindingService;
  readonly events: IEventBus;
  readonly contextKeys: IContextKeyService;
  readonly slots: ISlotRegistry;
  readonly contextMenu: IContextMenuService;
  readonly layout: ILayoutEngine;
  readonly shellHost: IShellHost;
  readonly styles: IStyleTokenService;
  readonly documents: IDocumentService;
  readonly docExtensions: IDocumentExtensionRegistry;
  readonly markdownPipeline: IMarkdownPipeline;
  readonly docMeta: IDocumentMetaStore;
  readonly views: IViewRegistry;
  readonly workspaceIndex: IWorkspaceIndexService;
  readonly profiles: IProfileService;
  readonly deepLinks: IDeepLinkService;
  readonly settings: ISettingsRegistry;
  readonly notifications: INotificationService;
  readonly i18n: II18nService;
  readonly config: IPluginConfigScope;
  /** RAII cleanup store automatically disposed in reverse order on deactivate. */
  readonly subscriptions: DisposableStore;
}

export interface IPlugin {
  activate(ctx: PluginContext): void | Promise<void>;
  deactivate?(): void | Promise<void>;
}

export type ExternalPluginLoadResult =
  IPlugin | { readonly plugin: IPlugin; readonly manifest?: PluginManifest };

export type ExternalPluginLoader = (
  manifest: PluginManifest,
  sourceDir: string,
) => Promise<ExternalPluginLoadResult>;

export interface IPluginManager {
  registerPlugin(
    manifest: PluginManifest,
    plugin: IPlugin,
    options?: { sourceDir?: string; loader?: ExternalPluginLoader },
  ): void;
  unregisterPlugin(pluginId: string): Promise<void>;
  activate(pluginId: string): Promise<boolean>;
  deactivate(pluginId: string): Promise<void>;
  /** F8: Reload an external plugin in place without restarting Looma. */
  reloadExternalPlugin(pluginId: string): Promise<boolean>;
  activateAll(enabledMap?: Readonly<Record<string, boolean>>): Promise<void>;
  setSafeMode(enabled: boolean): Promise<void>;
  isSafeMode(): boolean;
  reportPluginFault(pluginId: string, error: unknown): void;
  getPluginInfo(pluginId: string): PluginRuntimeInfo | undefined;
  listPlugins(): ReadonlyArray<PluginRuntimeInfo>;
  getEnabledMap(): Readonly<Record<string, boolean>>;
  onDidChange(listener: () => void): Disposable;
}
