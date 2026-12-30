import {
  ContextMenuServiceToken,
  DeepLinkServiceToken,
  I18nServiceToken,
  LayoutEngineToken,
  LOOMA_SDK_API_VERSION,
  ModalHostToken,
  NotificationServiceToken,
  PluginManagerToken,
  ProfileServiceToken,
  SettingsRegistryToken,
  VfsServiceToken,
  ViewRegistryToken,
  WorkspaceIndexToken,
  type DisposableStore,
  type IVfsService,
  type LayoutBlueprint,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { CommandRegistry } from './command-registry.ts';
import { wrapContextWithCapabilities } from './capability-guard.ts';
import { ConfigStore, type ConfigPersistenceAdapter } from './config-store.ts';
import { ContextMenuService } from './context-menu-service.ts';
import { ContextKeyService } from './context-key-service.ts';
import { DeepLinkService } from './deep-link-service.ts';
import { DocExtensionBridge, MarkdownPipeline } from './doc-extension-bridge.ts';
import { DocumentMetaStore } from './document-meta-store.ts';
import { DocumentService } from './document-service.ts';
import { EventBus } from './event-bus.ts';
import { KeybindingService } from './keybinding-service.ts';
import { LayoutEngine } from './layout-engine.ts';
import { ModalHostService } from './modal-host-service.ts';
import { PluginManager } from './plugin-manager.ts';
import { ProfileService } from './profile-service.ts';
import { ServiceRegistry } from './service-registry.ts';
import { ShellHost } from './shell-host.ts';
import { SlotRegistry } from './slot-registry.ts';
import { StyleTokenService } from './style-token-service.ts';
import { I18nService, NotificationService, SettingsRegistry } from './support-services.ts';
import { ViewRegistry } from './view-registry.ts';
import { WorkspaceIndexService } from './workspace-index-service.ts';

export interface KernelOptions {
  readonly configAdapter?: ConfigPersistenceAdapter;
  readonly initialLayout?: LayoutBlueprint;
  readonly vfs?: IVfsService;
  readonly sdkVersion?: string;
}

export interface KernelInfo {
  readonly name: 'looma-kernel';
  readonly sdkApiVersion: typeof LOOMA_SDK_API_VERSION;
}

export function getKernelInfo(): KernelInfo {
  return {
    name: 'looma-kernel',
    sdkApiVersion: LOOMA_SDK_API_VERSION,
  };
}

/**
 * L0 Microkernel: Pure business-agnostic composition root wiring all four extension planes
 * and F1–F11 registries without hardcoding any UI shell or Markdown feature.
 */
export class LoomaKernel {
  readonly services: ServiceRegistry;
  readonly events: EventBus;
  readonly contextKeys: ContextKeyService;
  readonly commands: CommandRegistry;
  readonly keybindings: KeybindingService;
  readonly slots: SlotRegistry;
  readonly contextMenu: ContextMenuService;
  readonly layout: LayoutEngine;
  readonly notifications: NotificationService;
  readonly settings: SettingsRegistry;
  readonly i18n: I18nService;
  readonly styles: StyleTokenService;
  readonly documents: DocumentService;
  readonly docExtensions: DocExtensionBridge;
  readonly markdownPipeline: MarkdownPipeline;
  readonly docMeta: DocumentMetaStore;
  readonly views: ViewRegistry;
  readonly workspaceIndex: WorkspaceIndexService;
  readonly deepLinks: DeepLinkService;
  readonly configStore: ConfigStore;
  readonly modals: ModalHostService;
  readonly shellHost: ShellHost;
  readonly profiles: ProfileService;
  readonly plugins: PluginManager;
  private readonly docContextSub: { dispose(): void };
  private readonly shellFaultResetSub: { dispose(): void };

  constructor(options: KernelOptions = {}) {
    this.services = new ServiceRegistry();
    this.events = new EventBus();
    this.contextKeys = new ContextKeyService();
    this.i18n = new I18nService();
    this.commands = new CommandRegistry(this.contextKeys, (k) => this.i18n.t(k));
    this.keybindings = new KeybindingService(this.contextKeys);
    this.slots = new SlotRegistry(this.contextKeys);
    this.contextMenu = new ContextMenuService(this.contextKeys, (k) => this.i18n.t(k));
    this.layout = new LayoutEngine(options.initialLayout);
    this.configStore = new ConfigStore(options.configAdapter);
    this.notifications = new NotificationService();
    this.settings = new SettingsRegistry({
      get: (pluginId, key, def) => this.configStore.forPlugin(pluginId).get(key, def),
      set: (pluginId, key, value) => this.configStore.forPlugin(pluginId).set(key, value),
    });
    this.styles = new StyleTokenService();
    this.documents = new DocumentService();
    this.docExtensions = new DocExtensionBridge(this.contextKeys, this.documents);
    this.markdownPipeline = new MarkdownPipeline();
    this.docMeta = new DocumentMetaStore();
    this.views = new ViewRegistry();
    this.workspaceIndex = new WorkspaceIndexService();
    this.deepLinks = new DeepLinkService(this.commands);
    this.modals = new ModalHostService(this.contextKeys);

    this.plugins = new PluginManager({
      sdkVersion: options.sdkVersion,
      createContext: (manifest, subscriptions) => this.createPluginContext(manifest, subscriptions),
      onEvent: async (eventName, payload) => {
        await this.events.emit(eventName, payload);
      },
    });

    this.shellHost = new ShellHost(
      this.services,
      this.contextKeys,
      this.notifications,
      (pluginId, err) => this.plugins.reportPluginFault(pluginId, err),
    );

    this.profiles = new ProfileService(this.services, this.layout, this.styles, () => this.plugins);

    // Register kernel-owned baseline services into ServiceRegistry so plugins may override/decorate them
    this.services.register(LayoutEngineToken, this.layout, { pluginId: 'kernel', priority: -100 });
    this.services.register(NotificationServiceToken, this.notifications, {
      pluginId: 'kernel',
      priority: -100,
    });
    this.services.register(SettingsRegistryToken, this.settings, {
      pluginId: 'kernel',
      priority: -100,
    });
    this.services.register(I18nServiceToken, this.i18n, { pluginId: 'kernel', priority: -100 });
    this.services.register(ViewRegistryToken, this.views, { pluginId: 'kernel', priority: -100 });
    this.services.register(WorkspaceIndexToken, this.workspaceIndex, {
      pluginId: 'kernel',
      priority: -100,
    });
    this.services.register(ProfileServiceToken, this.profiles, {
      pluginId: 'kernel',
      priority: -100,
    });
    this.services.register(DeepLinkServiceToken, this.deepLinks, {
      pluginId: 'kernel',
      priority: -100,
    });
    this.services.register(ModalHostToken, this.modals, {
      pluginId: 'kernel',
      priority: -100,
    });
    this.services.register(ContextMenuServiceToken, this.contextMenu, {
      pluginId: 'kernel',
      priority: -100,
    });
    this.services.register(PluginManagerToken, this.plugins, {
      pluginId: 'kernel',
      priority: -100,
    });

    if (options.vfs) {
      this.services.register(VfsServiceToken, options.vfs, { pluginId: 'kernel', priority: -100 });
    }

    const syncDocumentContext = (): void => {
      const active = this.documents.getActiveDocument();
      const mode = active?.viewMode ?? 'none';
      this.contextKeys.set('hasActiveDoc', Boolean(active));
      this.contextKeys.set('viewMode', mode);
      this.contextKeys.set('activeViewMode', mode);
    };
    syncDocumentContext();
    this.docContextSub = this.documents.onDidChange(syncDocumentContext);
    // B-08: Automatically clear shell circuit-breaker fault when a fixed shell plugin activates / hot-reloads
    this.shellFaultResetSub = this.events.onAfter<{ pluginId?: string }>(
      'plugin:activated',
      (payload) => {
        if (payload?.pluginId) {
          this.shellHost.clearShellFault(payload.pluginId);
        }
      },
    );
  }

  private createPluginContext(
    manifest: PluginManifest,
    subscriptions: DisposableStore,
  ): PluginContext {
    const base: PluginContext = {
      manifest,
      services: this.services,
      commands: this.commands,
      keybindings: this.keybindings,
      events: this.events,
      contextKeys: this.contextKeys,
      slots: this.slots,
      contextMenu: this.contextMenu,
      layout: this.layout,
      shellHost: this.shellHost,
      styles: this.styles,
      documents: this.documents,
      docExtensions: this.docExtensions,
      markdownPipeline: this.markdownPipeline,
      docMeta: this.docMeta,
      views: this.views,
      workspaceIndex: this.workspaceIndex,
      profiles: this.profiles,
      deepLinks: this.deepLinks,
      settings: this.settings,
      notifications: this.notifications,
      i18n: this.i18n,
      config: this.configStore.forPlugin(manifest.id),
      subscriptions,
    };
    return wrapContextWithCapabilities(base);
  }

  dispose(): void {
    this.docContextSub.dispose();
    this.shellFaultResetSub.dispose();
    this.slots.dispose();
    this.shellHost.dispose();
  }
}

export function createKernel(options: KernelOptions = {}): LoomaKernel {
  return new LoomaKernel(options);
}
