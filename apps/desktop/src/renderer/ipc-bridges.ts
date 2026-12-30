import {
  toDisposable,
  type Disposable,
  type IDesktopHostBridge,
  type IVfsService,
  type LineEnding,
  type PortableModeInfo,
  type VfsExternalChangeEvent,
} from '@looma/plugin-sdk';
import type { LoomaDesktopPreloadApi } from '../preload/index.ts';

declare global {
  interface Window {
    loomaDesktop?: { readonly platform: string; readonly isolated: boolean };
    __loomaClaimDesktopBridge?: () => LoomaDesktopPreloadApi | null;
  }
}

export function createIpcVfsProxy(
  api: LoomaDesktopPreloadApi,
  portableInfo: PortableModeInfo,
): IVfsService {
  return {
    readFile: (p) => api.vfs.read(p),
    writeFile: (p, c, eol: LineEnding) => api.vfs.write(p, c, eol),
    createFileInDir: (dir, name, content, eol) => api.vfs.createFile(dir, name, content, eol),
    createFolder: (dir, name) => api.vfs.createFolder(dir, name),
    rename: (oldPath, newName) => api.vfs.rename(oldPath, newName),
    move: (srcPath, destDir) => api.vfs.move(srcPath, destDir),
    trash: (targetPath) => api.vfs.trash(targetPath),
    scanDirectory: (dir, opts) => api.vfs.scanDir(dir, opts),
    searchInDirectory: (dir, query, opts) => api.vfs.searchDir(dir, query, opts),
    watchFile: (p): Disposable => {
      void api.vfs.watch(p);
      return toDisposable(() => {
        void api.vfs.unwatch(p);
      });
    },
    unwatchFile: (p) => {
      void api.vfs.unwatch(p);
    },
    releaseWatchersUnder: (p) => {
      void api.vfs.releaseWatchersUnder(p);
      return [];
    },
    onExternalChange: (listener: (ev: VfsExternalChangeEvent) => void) =>
      toDisposable(api.vfs.onExternalChange(listener)),
    getPortableInfo: () => portableInfo,
  };
}

export function createDesktopHostBridge(api: LoomaDesktopPreloadApi): IDesktopHostBridge {
  return {
    platform: api.platform,
    minimizeWindow: () => api.win.minimize(),
    toggleMaximizeWindow: () => api.win.toggleMaximize(),
    closeWindow: () => api.win.close(),
    isWindowMaximized: () => api.win.isMaximized(),
    onMaximizeChange: (listener) => toDisposable(api.win.onMaximizedChanged(listener)),
    toggleDevTools: () => api.win.toggleDevTools(),
    syncNativeTheme: (mode, bg) => api.win.syncNativeTheme(mode, bg),
    setLocale: (locale) => api.app.setLocale(locale),
    openFilesDialog: (dir) => api.dialog.openFiles(dir),
    openFolderDialog: (dir) => api.dialog.openFolder(dir),
    saveFileAsDialog: (opts) => api.dialog.saveAs(opts),
    pickImageDialog: (dir) => api.dialog.pickImage(dir),
    pickPluginDirectoryDialog: () => api.dialog.pickPluginDir(),
    revealInExplorer: (p) => api.shell.reveal(p),
    openExternalUrl: (url) => api.shell.openExternal(url),
    readClipboardText: () => api.clipboard.readText(),
    writeClipboardText: (text) => api.clipboard.writeText(text),
    readImageAsDataUrl: (p) => api.assets.readDataUrl(p),
    saveImageAsset: (opts) => api.assets.saveImage(opts),
    saveDraft: async (d) => {
      await api.drafts.save(d);
    },
    removeDraft: async (id) => {
      await api.drafts.remove(id);
    },
    listDrafts: () => api.drafts.list(),
    clearDrafts: async () => {
      await api.drafts.clear();
    },
    getDefaultPluginsDir: () => api.plugins.getDefaultDir(),
    scanExternalPluginDir: (dir) => api.plugins.scanDir(dir),
    readExternalPluginCode: (entryPath) => api.plugins.readCode(entryPath),
    fetchMarketplaceIndex: (urls) => api.marketplace.fetchIndex(urls),
    installMarketplacePlugin: (req) => api.marketplace.installZip(req),
    inspectLocalPluginZip: (zipPath) => api.marketplace.inspectLocalZip(zipPath),
    confirmInstallLocalZip: (zipPath, expectedSha256, expectedCapabilities) =>
      api.marketplace.confirmLocalZip(zipPath, expectedSha256, expectedCapabilities),
    installPluginFromLocalZip: (zipPath) => api.marketplace.installLocalZip(zipPath),
    rollbackMarketplacePlugin: (pluginId, backupDir) =>
      api.marketplace.rollback(pluginId, backupDir),
    cleanupMarketplaceBackup: (backupDir) => api.marketplace.cleanupBackup(backupDir),
    uninstallMarketplacePlugin: (pluginId) => api.marketplace.uninstall(pluginId),
    onDeepLink: (listener) => toDisposable(api.events.onDeepLink(listener)),
    onOpenFileRequest: (listener) => toDisposable(api.events.onOpenFile(listener)),
    onWindowBeforeClose: (listener) => toDisposable(api.win.onBeforeClose(listener)),
    ackWindowClose: () => api.win.ackClose(),
    cancelWindowClose: () => api.win.cancelClose(),
    confirmWindowClose: () => api.win.confirmClose(),
    notifyRendererReady: () => api.events.notifyReady(),
    getPathForFile: (file) => api.files.getPathForFile(file),
  };
}
