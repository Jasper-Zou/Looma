import {
  DesktopBridgeToken,
  PluginManagerToken,
  PreviewPaneProviderToken,
  SplitScrollBridgeToken,
  VfsServiceToken,
  WorkbenchShellToken,
  type ICommandRegistry,
  type IContextMenuService,
  type IDocumentExtensionRegistry,
  type IEventBus,
  type IKeybindingService,
  type IMarkdownPipeline,
  type IServiceRegistry,
  type ISettingsRegistry,
  type IShellHost,
  type ISlotRegistry,
  type IStyleTokenService,
  type IVfsService,
  type IViewRegistry,
  type IWorkspaceIndexService,
  type PluginCapability,
  type PluginContext,
  type PluginManifest,
  type ServiceToken,
} from '@looma/plugin-sdk';

export class PluginCapabilityError extends Error {
  readonly pluginId: string;
  readonly capability: PluginCapability;

  constructor(pluginId: string, capability: PluginCapability, action: string) {
    super(
      `Plugin "${pluginId}" lacks required capability "${capability}" in manifest.json to ${action}`,
    );
    this.name = 'PluginCapabilityError';
    this.pluginId = pluginId;
    this.capability = capability;
  }
}

const RESTRICTED_SERVICE_TOKENS = new Set<string>([
  DesktopBridgeToken.id,
  PluginManagerToken.id,
  VfsServiceToken.id,
]);

const PRIVATE_HOST_TOKENS = new Set<string>([DesktopBridgeToken.id, PluginManagerToken.id]);

function wrapVfsByCapabilities(
  vfs: IVfsService,
  pluginId: string,
  canRead: boolean,
  canWrite: boolean,
): IVfsService {
  const denyRead = (action: string): never => {
    throw new PluginCapabilityError(pluginId, 'vfs.read', action);
  };
  const denyWrite = (action: string): never => {
    throw new PluginCapabilityError(pluginId, 'vfs.write', action);
  };

  return {
    readFile: (p) => (canRead ? vfs.readFile(p) : denyRead('read files')),
    writeFile: (p, c, eol) => (canWrite ? vfs.writeFile(p, c, eol) : denyWrite('write files')),
    createFileInDir: (dir, name, content, eol) =>
      canWrite ? vfs.createFileInDir(dir, name, content, eol) : denyWrite('create files'),
    createFolder: (dir, name) =>
      canWrite ? vfs.createFolder(dir, name) : denyWrite('create folders'),
    rename: (oldPath, newName) =>
      canWrite ? vfs.rename(oldPath, newName) : denyWrite('rename files or folders'),
    move: (srcPath, destDir) =>
      canWrite ? vfs.move(srcPath, destDir) : denyWrite('move files or folders'),
    trash: (targetPath) => (canWrite ? vfs.trash(targetPath) : denyWrite('trash files or folders')),
    scanDirectory: (dir, opts) =>
      canRead ? vfs.scanDirectory(dir, opts) : denyRead('scan directories'),
    searchInDirectory: (dir, query, opts) =>
      canRead ? vfs.searchInDirectory(dir, query, opts) : denyRead('search directories'),
    watchFile: (p) => (canRead ? vfs.watchFile(p) : denyRead('watch files')),
    unwatchFile: (p) => (canRead ? vfs.unwatchFile(p) : denyRead('unwatch files')),
    releaseWatchersUnder: (p) =>
      canWrite ? vfs.releaseWatchersUnder(p) : denyWrite('release file watchers'),
    onExternalChange: (l) =>
      canRead ? vfs.onExternalChange(l) : denyRead('listen to external file changes'),
    getPortableInfo: () => vfs.getPortableInfo(),
  };
}

/**
 * Runtime manifest.capabilities enforcement for external plugins (V1.1 Marketplace Security).
 * - Built-in plugins receive the direct kernel context.
 * - External plugins receive capability-enforcing proxies that prevent undeclared VFS, Shell,
 *   Slot, Widget, Pipeline, View, Style, Index, or Deep-Link escalation and prevent pluginId spoofing.
 */
export function wrapContextWithCapabilities(base: PluginContext): PluginContext {
  const manifest: PluginManifest = base.manifest;
  if (manifest.kind !== 'external') return base;

  const pluginId = manifest.id;
  const caps = new Set<PluginCapability>(manifest.capabilities ?? []);
  const hasCap = (cap: PluginCapability): boolean => caps.has(cap);
  const requireCap = (cap: PluginCapability, action: string): void => {
    if (!caps.has(cap)) {
      throw new PluginCapabilityError(pluginId, cap, action);
    }
  };

  const guardServiceRegistration = (token: ServiceToken<unknown>): void => {
    if (RESTRICTED_SERVICE_TOKENS.has(token.id)) {
      throw new Error(
        `External plugin "${pluginId}" is not allowed to register, override, or decorate restricted host service "${token.id}"`,
      );
    }
    if (token.id === WorkbenchShellToken.id) {
      requireCap('ui.shell', 'register or override IWorkbenchShell');
    }
    if (token.id === PreviewPaneProviderToken.id || token.id === SplitScrollBridgeToken.id) {
      requireCap('view.provider', `register or override "${token.id}"`);
    }
  };

  const services: IServiceRegistry = {
    register(token, impl, options) {
      guardServiceRegistration(token);
      return base.services.register(token, impl, { ...options, pluginId });
    },
    override(token, impl, options) {
      guardServiceRegistration(token);
      return base.services.override(token, impl, { ...options, pluginId });
    },
    decorate(token, decorator, options) {
      guardServiceRegistration(token);
      return base.services.decorate(token, decorator, { ...options, pluginId });
    },
    pin(token, targetPluginId) {
      guardServiceRegistration(token);
      base.services.pin(token, targetPluginId);
    },
    getPinned: (token) => base.services.getPinned(token),
    has: (token) => {
      if (PRIVATE_HOST_TOKENS.has(token.id)) return false;
      if (token.id === VfsServiceToken.id && !hasCap('vfs.read') && !hasCap('vfs.write')) {
        return false;
      }
      return base.services.has(token);
    },
    get<T>(token: ServiceToken<T>): T {
      if (PRIVATE_HOST_TOKENS.has(token.id)) {
        throw new Error(
          `External plugin "${pluginId}" cannot access restricted host service "${token.id}" directly`,
        );
      }
      if (token.id === VfsServiceToken.id) {
        if (!hasCap('vfs.read') && !hasCap('vfs.write')) {
          throw new PluginCapabilityError(pluginId, 'vfs.read', 'access VfsServiceToken');
        }
        const raw = base.services.get(VfsServiceToken);
        return wrapVfsByCapabilities(raw, pluginId, hasCap('vfs.read'), hasCap('vfs.write')) as T;
      }
      return base.services.get(token);
    },
    tryGet<T>(token: ServiceToken<T>): T | undefined {
      if (PRIVATE_HOST_TOKENS.has(token.id)) return undefined;
      if (token.id === VfsServiceToken.id) {
        if (!hasCap('vfs.read') && !hasCap('vfs.write')) return undefined;
        const raw = base.services.tryGet(VfsServiceToken);
        return raw
          ? (wrapVfsByCapabilities(raw, pluginId, hasCap('vfs.read'), hasCap('vfs.write')) as T)
          : undefined;
      }
      return base.services.tryGet(token);
    },
    getAll<T>(token: ServiceToken<T>) {
      if (PRIVATE_HOST_TOKENS.has(token.id)) return [];
      if (token.id === VfsServiceToken.id) {
        if (!hasCap('vfs.read') && !hasCap('vfs.write')) return [];
        return base.services.getAll(VfsServiceToken).map((c) => ({
          ...c,
          impl: wrapVfsByCapabilities(c.impl, pluginId, hasCap('vfs.read'), hasCap('vfs.write')),
        })) as unknown as ReadonlyArray<{
          readonly pluginId: string;
          readonly priority: number;
          readonly impl: T;
        }>;
      }
      return base.services.getAll(token);
    },
    onDidChange: (token, listener) => {
      if (PRIVATE_HOST_TOKENS.has(token.id)) {
        return { dispose: () => {} };
      }
      if (token.id === VfsServiceToken.id && !hasCap('vfs.read') && !hasCap('vfs.write')) {
        return { dispose: () => {} };
      }
      return base.services.onDidChange(token, listener);
    },
  };

  const slots: ISlotRegistry = {
    register(contribution) {
      requireCap('ui.slot', `register slot contribution "${contribution.id}"`);
      return base.slots.register({ ...contribution, pluginId });
    },
    hide(contributionId) {
      requireCap('ui.slot', `hide slot contribution "${contributionId}"`);
      return base.slots.hide(contributionId, pluginId);
    },
    getItems: (slot) => base.slots.getItems(slot),
    onDidChange: (listener) => base.slots.onDidChange(listener),
  };

  const contextMenu: IContextMenuService = {
    registerItem(item) {
      requireCap('ui.slot', `register context menu item "${item.id}"`);
      return base.contextMenu.registerItem({ ...item, pluginId });
    },
    show: (menuId, target, pos) => base.contextMenu.show(menuId, target, pos),
    close: () => base.contextMenu.close(),
    getActiveSession: () => base.contextMenu.getActiveSession(),
    resolveItems: (menuId, target) => base.contextMenu.resolveItems(menuId, target),
    onDidChange: (listener) => base.contextMenu.onDidChange(listener),
  };

  const commands: ICommandRegistry = {
    register(descriptor, handler) {
      if (descriptor.allowExternalDeepLink) {
        requireCap('command.deeplink', `expose command "${descriptor.id}" to looma:// deep links`);
      }
      return base.commands.register(descriptor, handler, pluginId);
    },
    execute: (id, ...args) => base.commands.execute(id, ...args),
    canExecute: (id) => base.commands.canExecute(id),
    has: (id) => base.commands.has(id),
    get: (id) => base.commands.get(id),
    list: () => base.commands.list(),
    onDidChange: (listener) => base.commands.onDidChange(listener),
  };

  const keybindings: IKeybindingService = {
    registerDefault(commandId, combo, opts) {
      return base.keybindings.registerDefault(commandId, combo, { ...opts, pluginId });
    },
    setOverride: (cmdId, combo) => base.keybindings.setOverride(cmdId, combo),
    resetOverride: (cmdId) => base.keybindings.resetOverride(cmdId),
    resetAllOverrides: () => base.keybindings.resetAllOverrides(),
    getOverrides: () => base.keybindings.getOverrides(),
    loadOverrides: (overrides) => base.keybindings.loadOverrides(overrides),
    getEffectiveCombo: (cmdId) => base.keybindings.getEffectiveCombo(cmdId),
    isCustomized: (cmdId) => base.keybindings.isCustomized(cmdId),
    list: () => base.keybindings.list(),
    findConflicts: () => base.keybindings.findConflicts(),
    resolveCommandForCombo: (combo) => base.keybindings.resolveCommandForCombo(combo),
    onDidChange: (listener) => base.keybindings.onDidChange(listener),
  };

  const events: IEventBus = {
    onBefore: (eventName, handler, opts) =>
      base.events.onBefore(eventName, handler, { ...opts, pluginId }),
    onAfter: (eventName, handler, opts) =>
      base.events.onAfter(eventName, handler, { ...opts, pluginId }),
    emit: (eventName, payload) => base.events.emit(eventName, payload),
  };

  const docExtensions: IDocumentExtensionRegistry = {
    registerBlockWidget(provider) {
      requireCap('doc.widget', `register block widget "${provider.id}"`);
      return base.docExtensions.registerBlockWidget({ ...provider, pluginId });
    },
    registerInlineWidget(provider) {
      requireCap('doc.widget', `register inline widget "${provider.id}"`);
      return base.docExtensions.registerInlineWidget({ ...provider, pluginId });
    },
    registerSlashMenuItem(item) {
      requireCap('doc.widget', `register slash menu item "${item.id}"`);
      return base.docExtensions.registerSlashMenuItem({ ...item, pluginId });
    },
    registerSelectionBubbleItem(item) {
      requireCap('doc.widget', `register selection bubble item "${item.id}"`);
      return base.docExtensions.registerSelectionBubbleItem({ ...item, pluginId });
    },
    registerGutterActionProvider(provider) {
      requireCap('doc.widget', `register gutter action provider "${provider.id}"`);
      return base.docExtensions.registerGutterActionProvider({ ...provider, pluginId });
    },
    resolveBlockWidgets: (docText, docPath) =>
      base.docExtensions.resolveBlockWidgets(docText, docPath),
    resolveInlineWidgets: (lineText, lineFrom) =>
      base.docExtensions.resolveInlineWidgets(lineText, lineFrom),
    getSlashMenuItems: (q) => base.docExtensions.getSlashMenuItems(q),
    getSelectionBubbleItems: () => base.docExtensions.getSelectionBubbleItems(),
    getGutterActions: (lineNumber, lineText, docId) =>
      base.docExtensions.getGutterActions(lineNumber, lineText, docId),
    setTransactionDispatcher(dispatcher) {
      requireCap('view.provider', 'set custom editor transaction dispatcher');
      return base.docExtensions.setTransactionDispatcher(dispatcher);
    },
    dispatchTransaction: (tx) => base.docExtensions.dispatchTransaction(tx),
    onDidChange: (listener) => base.docExtensions.onDidChange(listener),
  };

  const markdownPipeline: IMarkdownPipeline = {
    registerHook(hook) {
      requireCap('doc.pipeline', `register markdown pipeline hook "${hook.id}"`);
      return base.markdownPipeline.registerHook({ ...hook, pluginId });
    },
    runStage: (stage, input, ctx) => base.markdownPipeline.runStage(stage, input, ctx),
    getHooks: (stage) => base.markdownPipeline.getHooks(stage),
    onDidChange: (listener) => base.markdownPipeline.onDidChange(listener),
  };

  const views: IViewRegistry = {
    register(provider) {
      requireCap('view.provider', `register document view provider "${provider.id}"`);
      return base.views.register({ ...provider, pluginId });
    },
    getProvidersForFile: (filePath, doc) => base.views.getProvidersForFile(filePath, doc),
    getDefaultProvider: (filePath, doc) => base.views.getDefaultProvider(filePath, doc),
    get: (id) => base.views.get(id),
    list: () => base.views.list(),
    onDidChange: (listener) => base.views.onDidChange(listener),
  };

  const styles: IStyleTokenService = {
    registerTokenLayer(id, layer, tokens) {
      requireCap('style.tokens', `register style token layer "${id}"`);
      return base.styles.registerTokenLayer(id, layer, tokens, pluginId);
    },
    registerThemePreset(preset) {
      requireCap('style.tokens', `register theme preset "${preset.id}"`);
      return base.styles.registerThemePreset(preset, pluginId);
    },
    getThemePresets: () => base.styles.getThemePresets(),
    setActiveTheme(themeId) {
      requireCap('style.tokens', `switch active theme to "${themeId}"`);
      return base.styles.setActiveTheme(themeId);
    },
    getActiveThemeId: () => base.styles.getActiveThemeId(),
    setUserOverride(token, value) {
      requireCap('style.tokens', `override style token "${token}"`);
      base.styles.setUserOverride(token, value);
    },
    setUserOverrides(overrides) {
      requireCap('style.tokens', 'override style tokens');
      base.styles.setUserOverrides(overrides);
    },
    resetUserOverrides() {
      requireCap('style.tokens', 'reset style token overrides');
      base.styles.resetUserOverrides();
    },
    getUserOverrides: () => base.styles.getUserOverrides(),
    registerScopedCss(id, css, _ignoredPluginId, layer) {
      requireCap('style.tokens', `inject scoped stylesheet "${id}"`);
      return base.styles.registerScopedCss(id, css, pluginId, layer);
    },
    getScopedStylesheets: () => base.styles.getScopedStylesheets(),
    resolveTokens: () => base.styles.resolveTokens(),
    getToken: (token) => base.styles.getToken(token),
    exportCssText: () => base.styles.exportCssText(),
    onDidChange: (listener) => base.styles.onDidChange(listener),
  };

  const workspaceIndex: IWorkspaceIndexService = {
    registerExtractor(extractor) {
      requireCap('index.extract', `register workspace index extractor "${extractor.namespace}"`);
      return base.workspaceIndex.registerExtractor(extractor);
    },
    indexDocument: (fp, name, content, mtime) =>
      base.workspaceIndex.indexDocument(fp, name, content, mtime),
    removeDocument: (fp) => base.workspaceIndex.removeDocument(fp),
    clear: () => base.workspaceIndex.clear(),
    getEntry: (fp) => base.workspaceIndex.getEntry(fp),
    listEntries: () => base.workspaceIndex.listEntries(),
    queryByNamespace: (ns) => base.workspaceIndex.queryByNamespace(ns),
    onDidChange: (listener) => base.workspaceIndex.onDidChange(listener),
  };

  const settings: ISettingsRegistry = {
    registerSection(section) {
      return base.settings.registerSection({ ...section, pluginId });
    },
    listSections: () => base.settings.listSections(),
    getValue: (pId, key, def) => base.settings.getValue(pId, key, def),
    setValue(pId, key, val) {
      if (pId !== pluginId) {
        throw new Error(
          `External plugin "${pluginId}" is not allowed to modify settings belonging to "${pId}"`,
        );
      }
      base.settings.setValue(pluginId, key, val);
    },
    onDidChange: (listener) => base.settings.onDidChange(listener),
  };

  const profiles = {
    captureCurrent: (meta: { id: string; name: string; description?: string }) =>
      base.profiles.captureCurrent(meta),
    getProfile: (id: string) => base.profiles.getProfile(id),
    listProfiles: () => base.profiles.listProfiles(),
    exportProfileJson: (id: string) => base.profiles.exportProfileJson(id),
    onDidChange: (listener: () => void) => base.profiles.onDidChange(listener),
    saveProfile(): never {
      throw new PluginCapabilityError(pluginId, 'ui.shell', 'mutate workspace profiles');
    },
    deleteProfile(): never {
      throw new PluginCapabilityError(pluginId, 'ui.shell', 'delete workspace profiles');
    },
    applyProfile(): never {
      throw new PluginCapabilityError(pluginId, 'ui.shell', 'apply workspace profiles');
    },
    importProfileJson(): never {
      throw new PluginCapabilityError(pluginId, 'ui.shell', 'import workspace profiles');
    },
  };

  const shellHost: IShellHost = {
    getActiveShell: () => base.shellHost.getActiveShell(),
    getFaultHistory: () => base.shellHost.getFaultHistory(),
    onDidChange: (listener) => base.shellHost.onDidChange(listener),
    reportShellCrash(targetPluginId, error) {
      requireCap('ui.shell', 'report workbench shell crash');
      if (targetPluginId !== pluginId) {
        throw new Error(
          `External plugin "${pluginId}" is not allowed to report shell crashes for "${targetPluginId}"`,
        );
      }
      return base.shellHost.reportShellCrash(targetPluginId, error);
    },
    clearShellFault(targetPluginId) {
      requireCap('ui.shell', 'clear workbench shell fault');
      if (targetPluginId !== pluginId) {
        throw new Error(
          `External plugin "${pluginId}" is not allowed to clear shell faults for "${targetPluginId}"`,
        );
      }
      base.shellHost.clearShellFault(targetPluginId);
    },
  };

  return {
    ...base,
    services,
    slots,
    contextMenu,
    commands,
    keybindings,
    events,
    shellHost,
    docExtensions,
    markdownPipeline,
    views,
    styles,
    workspaceIndex,
    settings,
    profiles,
  };
}
