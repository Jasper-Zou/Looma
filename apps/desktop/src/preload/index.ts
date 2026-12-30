import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  DraftSnapshot,
  ExternalPluginScanItem,
  LineEnding,
  LocalZipInspectResult,
  MarketplaceIndexFetchResult,
  MarketplaceInstallRequest,
  MarketplaceInstallResult,
  PluginCapability,
  PortableModeInfo,
  VfsExternalChangeEvent,
  VfsFilePayload,
  VfsScanOptions,
  VfsScanResult,
  VfsSearchHit,
} from '@looma/plugin-sdk';

export interface LoomaDesktopPreloadApi {
  readonly platform: string;
  win: {
    minimize(): Promise<void>;
    toggleMaximize(): Promise<boolean>;
    close(): Promise<void>;
    ackClose(): Promise<void>;
    cancelClose(): Promise<void>;
    confirmClose(): Promise<void>;
    isMaximized(): Promise<boolean>;
    toggleDevTools(): Promise<void>;
    syncNativeTheme(mode: 'light' | 'dark' | 'eyecare', backgroundColor: string): Promise<void>;
    onMaximizedChanged(cb: (maximized: boolean) => void): () => void;
    onBeforeClose(cb: () => void): () => void;
  };
  dialog: {
    openFiles(defaultDir?: string): Promise<ReadonlyArray<string> | null>;
    openFolder(defaultDir?: string): Promise<string | null>;
    saveAs(opts: { defaultName?: string; defaultDir?: string }): Promise<string | null>;
    pickImage(defaultDir?: string): Promise<string | null>;
    pickPluginDir(): Promise<string | null>;
  };
  shell: {
    reveal(targetPath: string): Promise<void>;
    openExternal(url: string): Promise<void>;
  };
  clipboard: {
    readText(): Promise<string>;
    writeText(text: string): Promise<void>;
  };
  vfs: {
    read(filePath: string): Promise<VfsFilePayload>;
    write(
      filePath: string,
      content: string,
      eol: LineEnding,
    ): Promise<{ path: string; mtime: number }>;
    createFile(
      dir: string,
      name?: string,
      content?: string,
      eol?: LineEnding,
    ): Promise<VfsFilePayload & { name: string }>;
    createFolder(dir: string, name?: string): Promise<{ path: string; name: string; dir: string }>;
    rename(
      oldPath: string,
      newName: string,
    ): Promise<{
      isDir: boolean;
      oldPath: string;
      newPath: string;
      name: string;
      unchanged?: boolean;
    }>;
    move(
      srcPath: string,
      destDir: string,
    ): Promise<{
      isDir: boolean;
      oldPath: string;
      newPath: string;
      name: string;
      unchanged?: boolean;
    }>;
    trash(targetPath: string): Promise<{ isDir: boolean; path: string }>;
    scanDir(dir: string, options?: VfsScanOptions): Promise<VfsScanResult>;
    searchDir(
      dir: string,
      query: string,
      options?: { caseSensitive?: boolean; regex?: boolean; maxHits?: number },
    ): Promise<ReadonlyArray<VfsSearchHit>>;
    watch(filePath: string): Promise<boolean>;
    unwatch(filePath: string): Promise<boolean>;
    releaseWatchersUnder(targetPath: string): Promise<ReadonlyArray<string>>;
    portableInfo(): Promise<PortableModeInfo>;
    onExternalChange(cb: (event: VfsExternalChangeEvent) => void): () => void;
  };
  assets: {
    readDataUrl(filePath: string): Promise<string | null>;
    saveImage(opts: {
      baseDir: string | null;
      fileName?: string;
      dataBase64?: string;
      svgText?: string;
      overwrite?: boolean;
    }): Promise<{ mdPath: string; absPath: string }>;
  };
  storage: {
    load(): Promise<Record<string, unknown>>;
    save(data: Record<string, unknown>): Promise<boolean>;
  };
  drafts: {
    save(draft: DraftSnapshot): Promise<boolean>;
    remove(id: string): Promise<boolean>;
    list(): Promise<ReadonlyArray<DraftSnapshot>>;
    clear(): Promise<boolean>;
  };
  plugins: {
    getDefaultDir(): Promise<string>;
    scanDir(dir: string): Promise<ReadonlyArray<ExternalPluginScanItem>>;
    readCode(entryPath: string): Promise<string>;
  };
  marketplace: {
    fetchIndex(urls: ReadonlyArray<string>): Promise<MarketplaceIndexFetchResult>;
    installZip(req: MarketplaceInstallRequest): Promise<MarketplaceInstallResult>;
    inspectLocalZip(zipPath?: string): Promise<LocalZipInspectResult | null>;
    confirmLocalZip(
      zipPath: string,
      expectedSha256: string,
      expectedCapabilities: ReadonlyArray<PluginCapability>,
    ): Promise<MarketplaceInstallResult>;
    installLocalZip(zipPath?: string): Promise<MarketplaceInstallResult | null>;
    rollback(pluginId: string, backupDir: string): Promise<boolean>;
    cleanupBackup(backupDir: string): Promise<void>;
    uninstall(pluginId: string): Promise<boolean>;
  };
  events: {
    onDeepLink(cb: (url: string) => void): () => void;
    onOpenFile(cb: (filePath: string) => void): () => void;
    notifyReady(): Promise<void>;
  };
  app: {
    isDebugMode(): Promise<boolean>;
    setLocale(locale: string): Promise<void>;
  };
  files: {
    getPathForFile(file: File): string;
  };
}

function listen<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_e: Electron.IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: LoomaDesktopPreloadApi = {
  platform: process.platform,
  win: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('win:toggle-maximize'),
    close: () => ipcRenderer.invoke('win:close'),
    ackClose: () => ipcRenderer.invoke('win:ack-close'),
    cancelClose: () => ipcRenderer.invoke('win:cancel-close'),
    confirmClose: () => ipcRenderer.invoke('win:confirm-close'),
    isMaximized: () => ipcRenderer.invoke('win:is-maximized'),
    toggleDevTools: () => ipcRenderer.invoke('win:toggle-devtools'),
    syncNativeTheme: (mode, bg) => ipcRenderer.invoke('win:sync-native-theme', mode, bg),
    onMaximizedChanged: (cb) => listen<boolean>('win:maximized-changed', cb),
    onBeforeClose: (cb) => {
      const handler = (): void => cb();
      ipcRenderer.on('win:before-close', handler);
      return () => ipcRenderer.removeListener('win:before-close', handler);
    },
  },
  dialog: {
    openFiles: (dir) => ipcRenderer.invoke('dialog:open-files', dir),
    openFolder: (dir) => ipcRenderer.invoke('dialog:open-folder', dir),
    saveAs: (opts) => ipcRenderer.invoke('dialog:save-as', opts),
    pickImage: (dir) => ipcRenderer.invoke('dialog:pick-image', dir),
    pickPluginDir: () => ipcRenderer.invoke('dialog:pick-plugin-dir'),
  },
  shell: {
    reveal: (targetPath) => ipcRenderer.invoke('shell:reveal', targetPath),
    openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  },
  clipboard: {
    readText: () => ipcRenderer.invoke('clipboard:read-text'),
    writeText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
  },
  vfs: {
    read: (p) => ipcRenderer.invoke('vfs:read', p),
    write: (p, c, eol) => ipcRenderer.invoke('vfs:write', p, c, eol),
    createFile: (dir, name, content, eol) =>
      ipcRenderer.invoke('vfs:create-file', dir, name, content, eol),
    createFolder: (dir, name) => ipcRenderer.invoke('vfs:create-folder', dir, name),
    rename: (oldPath, newName) => ipcRenderer.invoke('vfs:rename', oldPath, newName),
    move: (srcPath, destDir) => ipcRenderer.invoke('vfs:move', srcPath, destDir),
    trash: (targetPath) => ipcRenderer.invoke('vfs:trash', targetPath),
    scanDir: (dir, opts) => ipcRenderer.invoke('vfs:scan-dir', dir, opts),
    searchDir: (dir, query, opts) => ipcRenderer.invoke('vfs:search-dir', dir, query, opts),
    watch: (p) => ipcRenderer.invoke('vfs:watch', p),
    unwatch: (p) => ipcRenderer.invoke('vfs:unwatch', p),
    releaseWatchersUnder: (p) => ipcRenderer.invoke('vfs:release-watchers-under', p),
    portableInfo: () => ipcRenderer.invoke('vfs:portable-info'),
    onExternalChange: (cb) => listen<VfsExternalChangeEvent>('vfs:external-change', cb),
  },
  assets: {
    readDataUrl: (p) => ipcRenderer.invoke('asset:read-data-url', p),
    saveImage: (opts) => ipcRenderer.invoke('asset:save-image', opts),
  },
  storage: {
    load: () => ipcRenderer.invoke('storage:load'),
    save: (data) => ipcRenderer.invoke('storage:save', data),
  },
  drafts: {
    save: (d) => ipcRenderer.invoke('draft:save', d),
    remove: (id) => ipcRenderer.invoke('draft:remove', id),
    list: () => ipcRenderer.invoke('draft:list'),
    clear: () => ipcRenderer.invoke('draft:clear'),
  },
  plugins: {
    getDefaultDir: () => ipcRenderer.invoke('plugins:get-default-dir'),
    scanDir: (dir) => ipcRenderer.invoke('plugins:scan-dir', dir),
    readCode: (entryPath) => ipcRenderer.invoke('plugins:read-code', entryPath),
  },
  marketplace: {
    fetchIndex: (urls) => ipcRenderer.invoke('marketplace:fetch-index', urls),
    installZip: (req) => ipcRenderer.invoke('marketplace:install-zip', req),
    inspectLocalZip: (zipPath) => ipcRenderer.invoke('marketplace:inspect-local-zip', zipPath),
    confirmLocalZip: (zipPath, expectedSha256, expectedCapabilities) =>
      ipcRenderer.invoke(
        'marketplace:confirm-local-zip',
        zipPath,
        expectedSha256,
        expectedCapabilities,
      ),
    installLocalZip: (zipPath) => ipcRenderer.invoke('marketplace:install-local-zip', zipPath),
    rollback: (pluginId, backupDir) =>
      ipcRenderer.invoke('marketplace:rollback', pluginId, backupDir),
    cleanupBackup: (backupDir) => ipcRenderer.invoke('marketplace:cleanup-backup', backupDir),
    uninstall: (pluginId) => ipcRenderer.invoke('marketplace:uninstall', pluginId),
  },
  events: {
    onDeepLink: (cb) => listen<string>('looma:deep-link', cb),
    onOpenFile: (cb) => listen<string>('looma:open-file', cb),
    notifyReady: () => ipcRenderer.invoke('app:renderer-ready'),
  },
  app: {
    isDebugMode: () => ipcRenderer.invoke('app:is-debug-mode'),
    setLocale: (locale: string) => ipcRenderer.invoke('app:set-locale', locale),
  },
  files: {
    getPathForFile: (file: File) => {
      try {
        const resolved = webUtils.getPathForFile(file);
        if (resolved) {
          ipcRenderer.sendSync('vfs:authorize-dropped-file', resolved);
        }
        return resolved;
      } catch {
        return '';
      }
    },
  },
};

// One-shot bridge claim: renderer bootstrap claims full IPC API once BEFORE any plugin activates.
// External ESM plugins running in the same window cannot retrieve raw IPC handles from `window.loomaDesktop` (S-02).
let desktopBridgeClaimed = false;
contextBridge.exposeInMainWorld('__loomaClaimDesktopBridge', (): LoomaDesktopPreloadApi | null => {
  if (desktopBridgeClaimed) return null;
  desktopBridgeClaimed = true;
  return api;
});
contextBridge.exposeInMainWorld('loomaDesktop', {
  platform: process.platform,
  isolated: true,
});
