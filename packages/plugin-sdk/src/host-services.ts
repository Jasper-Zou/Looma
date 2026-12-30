import type { Disposable } from './disposable.ts';
import type { LineEnding } from './document.ts';
import type {
  LocalZipInspectResult,
  MarketplaceIndexFetchResult,
  MarketplaceInstallRequest,
  MarketplaceInstallResult,
} from './marketplace.ts';
import type { IPluginManager, PluginCapability, PluginManifest } from './plugin.ts';
import { createServiceToken } from './services.ts';
import type { VfsTreeNode } from './vfs.ts';

export interface DraftSnapshot {
  readonly id: string;
  readonly filePath: string | null;
  readonly name: string;
  readonly content: string;
  readonly eol: LineEnding;
  readonly updatedAt: number;
}

export interface ExternalPluginScanItem {
  readonly sourceDir: string;
  readonly manifest: PluginManifest;
  readonly entryPath: string;
  /** Optional `looma-plugin://` protocol URL enabling native multi-file ESM relative imports. */
  readonly entryUrl?: string;
  readonly stylePath?: string;
}

/**
 * Pure desktop host bridge exposed by Electron (or mocked in headless tests).
 * All plugins access native dialogs, window controls, drafts, and external plugin loading
 * exclusively via `services.tryGet(DesktopBridgeToken)`.
 */
export interface IDesktopHostBridge {
  readonly platform: string;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<boolean>;
  closeWindow(): Promise<void>;
  isWindowMaximized(): Promise<boolean>;
  onMaximizeChange(listener: (maximized: boolean) => void): Disposable;
  toggleDevTools(): Promise<void>;
  syncNativeTheme(mode: 'light' | 'dark' | 'eyecare', backgroundColor: string): Promise<void>;
  setLocale?(locale: string): Promise<void>;
  openFilesDialog(defaultDir?: string): Promise<ReadonlyArray<string> | null>;
  openFolderDialog(defaultDir?: string): Promise<string | null>;
  saveFileAsDialog(options: { defaultName?: string; defaultDir?: string }): Promise<string | null>;
  pickImageDialog(defaultDir?: string): Promise<string | null>;
  pickPluginDirectoryDialog(): Promise<string | null>;
  revealInExplorer(targetPath: string): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  readClipboardText(): Promise<string>;
  writeClipboardText(text: string): Promise<void>;
  readImageAsDataUrl(filePath: string): Promise<string | null>;
  saveImageAsset(options: {
    baseDir: string | null;
    fileName?: string;
    dataBase64?: string;
    svgText?: string;
    overwrite?: boolean;
  }): Promise<{ mdPath: string; absPath: string }>;
  saveDraft(draft: DraftSnapshot): Promise<void>;
  removeDraft(id: string): Promise<void>;
  listDrafts(): Promise<ReadonlyArray<DraftSnapshot>>;
  clearDrafts(): Promise<void>;
  getDefaultPluginsDir(): Promise<string>;
  scanExternalPluginDir(dir: string): Promise<ReadonlyArray<ExternalPluginScanItem>>;
  readExternalPluginCode(entryPath: string): Promise<string>;
  fetchMarketplaceIndex?(urls: ReadonlyArray<string>): Promise<MarketplaceIndexFetchResult>;
  installMarketplacePlugin?(req: MarketplaceInstallRequest): Promise<MarketplaceInstallResult>;
  inspectLocalPluginZip?(zipPath?: string): Promise<LocalZipInspectResult | null>;
  confirmInstallLocalZip?(
    zipPath: string,
    expectedSha256: string,
    expectedCapabilities: ReadonlyArray<PluginCapability>,
  ): Promise<MarketplaceInstallResult>;
  installPluginFromLocalZip?(zipPath?: string): Promise<MarketplaceInstallResult | null>;
  rollbackMarketplacePlugin?(pluginId: string, backupDir: string): Promise<boolean>;
  cleanupMarketplaceBackup?(backupDir: string): Promise<void>;
  uninstallMarketplacePlugin?(pluginId: string): Promise<boolean>;
  onDeepLink(listener: (url: string) => void): Disposable;
  onOpenFileRequest(listener: (filePath: string) => void): Disposable;
  onWindowBeforeClose(listener: () => void): Disposable;
  ackWindowClose(): Promise<void>;
  cancelWindowClose(): Promise<void>;
  confirmWindowClose(): Promise<void>;
  notifyRendererReady(): Promise<void>;
  getPathForFile?(file: File): string;
}

/**
 * Shared Workspace Folder Service coordinating open folder tree & file operations.
 */
export interface IWorkspaceService {
  getRootDir(): string | null;
  getRootName(): string | null;
  getTree(): ReadonlyArray<VfsTreeNode>;
  isTruncated(): boolean;
  setRootDir(dir: string | null): Promise<void>;
  refresh(): Promise<void>;
  onDidChange(listener: () => void): Disposable;
}

/**
 * Unified Modal Host so any plugin (Command Palette, Settings, Plugin Manager,
 * or third-party plugins) can open declarative modals while syncing `modalOpen` context key.
 */
export interface ModalDescriptor {
  readonly id: string;
  readonly title?: string;
  readonly width?: 'sm' | 'md' | 'lg' | 'xl';
  readonly bare?: boolean;
  readonly render: (close: () => void) => unknown;
}

export interface IModalHostService {
  open(modal: ModalDescriptor): void;
  close(modalId?: string): void;
  getActiveModal(): ModalDescriptor | null;
  onDidChange(listener: (modal: ModalDescriptor | null) => void): Disposable;
}

export const PluginManagerToken = createServiceToken<IPluginManager>('looma.plugin.manager');
export const DesktopBridgeToken = createServiceToken<IDesktopHostBridge>('looma.desktop.host');
export const WorkspaceServiceToken = createServiceToken<IWorkspaceService>('looma.workspace');
export const ModalHostToken = createServiceToken<IModalHostService>('looma.ui.modal-host');
