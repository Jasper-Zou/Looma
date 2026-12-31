import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  protocol,
  screen,
  shell,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanupPluginBackup,
  computeSha256Hex,
  detectPortableMode,
  inspectPluginZipBuffer,
  installPluginZipBuffer,
  isLoopbackHost,
  isPrivateOrLoopbackHost,
  isValidRegistryIndex,
  MARKETPLACE_MAX_ZIP_BYTES,
  NodeVfsService,
  rollbackPluginInstall,
  sanitizePluginDirName,
  uninstallPluginFromDir,
  VfsPathAuthorizer,
} from '@looma/kernel/node';
import type {
  DraftSnapshot,
  ExternalPluginScanItem,
  LineEnding,
  LocalZipInspectResult,
  MarketplaceIndexFetchResult,
  MarketplaceInstallRequest,
  MarketplaceInstallResult,
  MarketplaceRegistryIndex,
  PluginCapability,
  PluginManifest,
  VfsScanOptions,
} from '@looma/plugin-sdk';

// Register `looma-plugin://` as a privileged secure ESM scheme BEFORE app.whenReady() (V1.1 multi-file plugins)
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'looma-plugin',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const mainDir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = process.env.PORTABLE_EXECUTABLE_DIR
  ? path.resolve(process.env.PORTABLE_EXECUTABLE_DIR)
  : app.isPackaged
    ? path.dirname(process.execPath)
    : path.resolve(mainDir, '..', '..', '..', '..');

const forcedUserData = process.env.LOOMA_USER_DATA_DIR?.trim();
if (forcedUserData) {
  fs.mkdirSync(forcedUserData, { recursive: true });
  app.setPath('userData', forcedUserData);
}

const portableInfo = forcedUserData
  ? {
      isPortable: false,
      appDir: APP_DIR,
      userDataDir: forcedUserData,
      reason: 'system-default' as const,
    }
  : detectPortableMode(APP_DIR, app.getPath('userData'));
if (portableInfo.isPortable) {
  app.setPath('userData', portableInfo.userDataDir);
  app.setPath('sessionData', path.join(portableInfo.userDataDir, 'session'));
  app.setPath('crashDumps', path.join(portableInfo.userDataDir, 'crashes'));
}

const USER_DATA_DIR = portableInfo.userDataDir;
const STORAGE_FILE = path.join(USER_DATA_DIR, 'looma-state.json');
const MARKETPLACE_CACHE_FILE = path.join(USER_DATA_DIR, 'marketplace-cache.json');
const DRAFTS_DIR = path.join(USER_DATA_DIR, 'drafts');
const PLUGINS_DIR = path.join(USER_DATA_DIR, 'plugins');
const WINDOW_STATE_FILE = path.join(USER_DATA_DIR, 'window-state.json');

const ICON_PATH = app.isPackaged
  ? path.join(
      process.resourcesPath,
      'icons',
      process.platform === 'win32' ? 'icon.ico' : 'icon.png',
    )
  : path.join(APP_DIR, 'assets', 'icons', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

const FALLBACK_PNG_ICON_PATH = app.isPackaged
  ? path.join(process.resourcesPath, 'icons', 'icon.png')
  : path.join(APP_DIR, 'assets', 'icons', 'icon.png');

// Separate Windows AppUserModelID for installed vs portable/unpacked vs dev builds:
// prevents a stale/deleted NSIS Start Menu or Desktop shortcut bound to `app.looma.editor`
// from hijacking the taskbar icon of portable, unpacked, or dev runs into a blank white page.
if (process.platform === 'win32') {
  const isNsisInstalled =
    app.isPackaged &&
    !portableInfo.isPortable &&
    fs.existsSync(path.join(APP_DIR, 'Uninstall Looma.exe'));
  app.setAppUserModelId(
    isNsisInstalled
      ? 'app.looma.editor'
      : app.isPackaged
        ? 'app.looma.editor.portable'
        : 'app.looma.editor.dev',
  );
} else {
  app.setAppUserModelId('app.looma.editor');
}

if (process.env.LOOMA_DISABLE_GPU === '1') {
  app.disableHardwareAcceleration();
}

const vfs = new NodeVfsService({
  appDir: APP_DIR,
  systemUserDataDir: USER_DATA_DIR,
  portableInfo,
  trashHandler: async (targetPath: string) => {
    await shell.trashItem(targetPath);
  },
});

let mainWindow: BrowserWindow | null = null;
let allowImmediateClose = false;
let rendererReady = false;
let closeAckTimer: ReturnType<typeof setTimeout> | null = null;
const pendingDeepLinks: string[] = [];
const pendingOpenFiles: string[] = [];
const allowedPluginRoots = new Set<string>();
const pluginRootById = new Map<string, string>();
let activeLocale = 'zh-CN';

const dialogTitle = (zh: string, en: string): string => (activeLocale.startsWith('en') ? en : zh);

// Main-process VFS Authorized Path Boundary (enforced in packaged production builds or explicit LOOMA_ENFORCE_VFS_BOUNDARY=1)
const ENFORCE_VFS_BOUNDARY =
  (app.isPackaged && process.env.LOOMA_E2E !== '1') ||
  process.env.LOOMA_ENFORCE_VFS_BOUNDARY === '1';
const vfsAuth = new VfsPathAuthorizer();
const pluginDirAuth = new VfsPathAuthorizer();
vfsAuth.authorizeRoot(USER_DATA_DIR);
pluginDirAuth.authorizeRoot(PLUGINS_DIR);

function authorizeStandaloneDocFile(filePath: string): void {
  vfsAuth.authorizeFile(filePath);
  const dir = path.dirname(filePath);
  vfsAuth.authorizeRoot(path.join(dir, 'assets'));
  // Grant read-only access to the standalone document's folder so sibling images (`./pic.png`, `./images/...`) render in packaged builds (S-03)
  vfsAuth.authorizeReadRoot(dir);
}

// Seed VFS & plugin dir authorizers with previously saved paths from trusted state file
(function seedAuthorizedPathsFromState(): void {
  try {
    const raw = fs.readFileSync(STORAGE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as {
      config?: Record<string, Record<string, unknown>>;
    };
    const locale = parsed.config?.['builtin.i18n']?.locale;
    if (typeof locale === 'string' && locale) activeLocale = locale;
    const wsDir = parsed.config?.['builtin.sidebar-explorer']?.workspaceDir;
    if (typeof wsDir === 'string' && wsDir) vfsAuth.authorizeRoot(wsDir);
    const lastSession = parsed.config?.['builtin.session-guard']?.lastSession as
      { openPaths?: unknown } | undefined;
    if (Array.isArray(lastSession?.openPaths)) {
      for (const p of lastSession.openPaths) {
        if (typeof p === 'string' && p) {
          authorizeStandaloneDocFile(p);
        }
      }
    }
    const extDirs = parsed.config?.['builtin.plugin-manager']?.externalDirs;
    if (Array.isArray(extDirs)) {
      for (const d of extDirs) {
        if (typeof d === 'string' && d) pluginDirAuth.authorizeRoot(d);
      }
    }
  } catch {
    // First launch or no saved state yet
  }
})();

function assertVfsAllowed(targetPath: string, operation: string): void {
  if (!ENFORCE_VFS_BOUNDARY) return;
  vfsAuth.assertAllowed(targetPath, operation);
}

function assertVfsReadAllowed(targetPath: string, operation: string): void {
  if (!ENFORCE_VFS_BOUNDARY) return;
  vfsAuth.assertReadAllowed(targetPath, operation);
}

function assertPluginScanAllowed(dirPath: string): void {
  if (!ENFORCE_VFS_BOUNDARY) return;
  pluginDirAuth.assertAllowed(dirPath, 'scan-plugin-dir');
}

function sanitizePersistedStateForBoundary(data: Record<string, unknown>): Record<string, unknown> {
  if (!ENFORCE_VFS_BOUNDARY) return data;
  const cloned = structuredClone(data);
  const cfg = cloned.config as Record<string, Record<string, unknown>> | undefined;
  if (!cfg || typeof cfg !== 'object') return cloned;

  const sidebarCfg = cfg['builtin.sidebar-explorer'];
  if (sidebarCfg && typeof sidebarCfg.workspaceDir === 'string' && sidebarCfg.workspaceDir) {
    if (!vfsAuth.isAllowed(sidebarCfg.workspaceDir)) {
      sidebarCfg.workspaceDir = null;
    }
  }

  const sessionCfg = cfg['builtin.session-guard'];
  const lastSession = sessionCfg?.lastSession as { openPaths?: unknown } | undefined;
  if (lastSession && Array.isArray(lastSession.openPaths)) {
    lastSession.openPaths = lastSession.openPaths.filter(
      (p) => typeof p === 'string' && vfsAuth.isAllowed(p),
    );
  }

  const pmCfg = cfg['builtin.plugin-manager'];
  if (pmCfg && Array.isArray(pmCfg.externalDirs)) {
    pmCfg.externalDirs = pmCfg.externalDirs.filter(
      (d) => typeof d === 'string' && pluginDirAuth.isAllowed(d),
    );
  }
  return cloned;
}

const mainImageDataUrlCache = new Map<
  string,
  { readonly mtimeMs: number; readonly size: number; readonly dataUrl: string }
>();

function isRealPathInside(parent: string, child: string): boolean {
  try {
    const realParent = fs.realpathSync(parent);
    const realChild = fs.realpathSync(child);
    const rel = path.relative(realParent, realChild);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

const PLUGIN_ASSET_MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

interface WindowBoundsState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
  backgroundColor?: string;
  themeMode?: 'light' | 'dark' | 'eyecare';
}

let lastThemeBackground = '#FAFAFB';
let lastThemeMode: 'light' | 'dark' | 'eyecare' = 'light';

function isRectVisibleOnAnyDisplay(rect: {
  x: number;
  y: number;
  width: number;
  height: number;
}): boolean {
  try {
    const displays = screen.getAllDisplays();
    if (displays.length === 0) return true;
    return displays.some((d) => {
      const area = d.workArea;
      const overlapX =
        Math.min(rect.x + rect.width, area.x + area.width) - Math.max(rect.x, area.x);
      const overlapY =
        Math.min(rect.y + rect.height, area.y + area.height) - Math.max(rect.y, area.y);
      return overlapX >= 100 && overlapY >= 60;
    });
  } catch {
    return true;
  }
}

function loadWindowState(): WindowBoundsState {
  try {
    const raw = fs.readFileSync(WINDOW_STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WindowBoundsState>;
    const width = Math.max(920, parsed.width ?? 1320);
    const height = Math.max(620, parsed.height ?? 840);
    let x = typeof parsed.x === 'number' ? parsed.x : undefined;
    let y = typeof parsed.y === 'number' ? parsed.y : undefined;
    if (
      typeof x === 'number' &&
      typeof y === 'number' &&
      !isRectVisibleOnAnyDisplay({ x, y, width, height })
    ) {
      x = undefined;
      y = undefined;
    }
    const backgroundColor =
      typeof parsed.backgroundColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.backgroundColor)
        ? parsed.backgroundColor
        : undefined;
    const themeMode =
      parsed.themeMode === 'light' || parsed.themeMode === 'dark' || parsed.themeMode === 'eyecare'
        ? parsed.themeMode
        : undefined;
    return {
      width,
      height,
      x,
      y,
      maximized: Boolean(parsed.maximized),
      backgroundColor,
      themeMode,
    };
  } catch {
    return { width: 1320, height: 840 };
  }
}

function saveWindowState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    fs.mkdirSync(USER_DATA_DIR, { recursive: true });
    const bounds = mainWindow.getNormalBounds();
    const state: WindowBoundsState = {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      maximized: mainWindow.isMaximized(),
      backgroundColor: lastThemeBackground,
      themeMode: lastThemeMode,
    };
    fs.writeFileSync(WINDOW_STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // Non-fatal
  }
}

function extractCliArgs(argv: ReadonlyArray<string>): void {
  // In dev/unpacked mode argv[1] is Electron's main entry script (e.g. out/main/index.js)
  const startIdx = app.isPackaged ? 1 : 2;
  const selfEntry = path.resolve(mainDir, 'index.js').toLowerCase();
  for (const arg of argv.slice(startIdx)) {
    if (!arg) continue;
    if (arg.startsWith('looma://')) {
      pendingDeepLinks.push(arg);
    } else if (!arg.startsWith('-') && fs.existsSync(arg)) {
      try {
        const resolved = path.resolve(arg);
        if (resolved.toLowerCase() === selfEntry) continue;
        if (fs.statSync(resolved).isFile()) {
          authorizeStandaloneDocFile(resolved);
          pendingOpenFiles.push(resolved);
        }
      } catch {
        // ignore
      }
    }
  }
}

function flushPendingRequests(): void {
  if (!rendererReady || !mainWindow || mainWindow.isDestroyed()) return;
  while (pendingDeepLinks.length > 0) {
    const url = pendingDeepLinks.shift();
    if (url) mainWindow.webContents.send('looma:deep-link', url);
  }
  while (pendingOpenFiles.length > 0) {
    const filePath = pendingOpenFiles.shift();
    if (filePath) mainWindow.webContents.send('looma:open-file', filePath);
  }
}

function resolveWindowIcon(): Electron.NativeImage | string | undefined {
  if (fs.existsSync(ICON_PATH)) {
    const img = nativeImage.createFromPath(ICON_PATH);
    if (!img.isEmpty()) return img;
    return ICON_PATH;
  }
  if (fs.existsSync(FALLBACK_PNG_ICON_PATH)) {
    const img = nativeImage.createFromPath(FALLBACK_PNG_ICON_PATH);
    if (!img.isEmpty()) return img;
  }
  return undefined;
}

function createMainWindow(): void {
  const winState = loadWindowState();
  const isMac = process.platform === 'darwin';
  const windowIcon = resolveWindowIcon();
  if (winState.backgroundColor) lastThemeBackground = winState.backgroundColor;
  if (winState.themeMode) lastThemeMode = winState.themeMode;
  nativeTheme.themeSource = lastThemeMode === 'dark' ? 'dark' : 'light';

  mainWindow = new BrowserWindow({
    width: winState.width,
    height: winState.height,
    x: winState.x,
    y: winState.y,
    minWidth: 840,
    minHeight: 540,
    show: false,
    title: 'Looma',
    backgroundColor: lastThemeBackground,
    icon: windowIcon,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(mainDir, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: false,
    },
  });

  if (process.platform === 'win32' && windowIcon && typeof windowIcon !== 'string') {
    mainWindow.setIcon(windowIcon);
  }

  mainWindow.setMenuBarVisibility(false);

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('win:maximized-changed', true);
    }
  });
  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('win:maximized-changed', false);
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (winState.maximized) mainWindow.maximize();
    mainWindow.show();
  });

  mainWindow.webContents.once('did-finish-load', () => {
    flushPendingRequests();
  });

  mainWindow.on('close', (e) => {
    saveWindowState();
    if (allowImmediateClose) return;
    e.preventDefault();
    if (closeAckTimer) {
      clearTimeout(closeAckTimer);
      closeAckTimer = null;
    }
    mainWindow?.webContents.send('win:before-close');
    // Only force-close if the renderer fails to ACK within 1500ms (frozen/crashed).
    // Once ACKed, renderer owns the unsaved confirmation modal lifecycle.
    closeAckTimer = setTimeout(() => {
      closeAckTimer = null;
      if (mainWindow && !mainWindow.isDestroyed() && !allowImmediateClose) {
        allowImmediateClose = true;
        mainWindow.close();
      }
    }, 1500);
  });

  mainWindow.on('closed', () => {
    if (closeAckTimer) {
      clearTimeout(closeAckTimer);
      closeAckTimer = null;
    }
    vfs.clearAllWatchers();
    mainWindow = null;
    allowImmediateClose = false;
    rendererReady = false;
  });

  // MarkPad Invariant #20: never let dropped files navigate the Electron webview away
  mainWindow.webContents.on('will-navigate', (e) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL;
    if (devUrl && e.url.startsWith(devUrl)) return;
    e.preventDefault();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(path.join(mainDir, '../renderer/index.html'));
  }
}

// Forward VFS external file changes to renderer
vfs.onExternalChange((event) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('vfs:external-change', event);
  }
});

// ---------------------------------------------------------------- IPC Handlers

const MD_FILTERS = [
  { name: 'Markdown & Text', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdx', 'txt'] },
  { name: 'Looma Sketch SVG', extensions: ['svg'] },
  { name: 'All Files', extensions: ['*'] },
];

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};

function registerIpcHandlers(): void {
  // Window controls
  ipcMain.handle('win:minimize', () => mainWindow?.minimize());
  ipcMain.handle('win:toggle-maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('win:close', () => mainWindow?.close());
  ipcMain.handle('win:ack-close', () => {
    if (closeAckTimer) {
      clearTimeout(closeAckTimer);
      closeAckTimer = null;
    }
  });
  ipcMain.handle('win:cancel-close', () => {
    if (closeAckTimer) {
      clearTimeout(closeAckTimer);
      closeAckTimer = null;
    }
    allowImmediateClose = false;
  });
  ipcMain.handle('win:confirm-close', () => {
    if (closeAckTimer) {
      clearTimeout(closeAckTimer);
      closeAckTimer = null;
    }
    allowImmediateClose = true;
    mainWindow?.close();
  });
  ipcMain.handle('app:renderer-ready', () => {
    rendererReady = true;
    flushPendingRequests();
  });
  ipcMain.handle('win:is-maximized', () => Boolean(mainWindow?.isMaximized()));
  ipcMain.handle('win:toggle-devtools', () => mainWindow?.webContents.toggleDevTools());
  ipcMain.handle(
    'win:sync-native-theme',
    (_e, mode: 'light' | 'dark' | 'eyecare', backgroundColor: string) => {
      const validMode = mode === 'light' || mode === 'dark' || mode === 'eyecare' ? mode : 'light';
      const validBg = /^#[0-9a-fA-F]{6}$/.test(backgroundColor) ? backgroundColor : null;
      const changed =
        validMode !== lastThemeMode || (validBg !== null && validBg !== lastThemeBackground);
      lastThemeMode = validMode;
      nativeTheme.themeSource = validMode === 'dark' ? 'dark' : 'light';
      if (validBg) {
        lastThemeBackground = validBg;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setBackgroundColor(validBg);
        }
      }
      if (changed) saveWindowState();
    },
  );

  // Dialogs & Shell
  ipcMain.handle('dialog:open-files', async (_e, defaultDir?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: dialogTitle('打开文件', 'Open Files'),
      defaultPath: defaultDir && fs.existsSync(defaultDir) ? defaultDir : app.getPath('documents'),
      filters: MD_FILTERS,
      properties: ['openFile', 'multiSelections'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    for (const p of res.filePaths) {
      authorizeStandaloneDocFile(p);
    }
    return res.filePaths;
  });

  ipcMain.handle('dialog:open-folder', async (_e, defaultDir?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: dialogTitle('打开工作区文件夹', 'Open Workspace Folder'),
      defaultPath: defaultDir && fs.existsSync(defaultDir) ? defaultDir : app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const folder = res.filePaths[0] ?? null;
    if (folder) vfsAuth.authorizeRoot(folder);
    return folder;
  });

  ipcMain.handle(
    'dialog:save-as',
    async (_e, opts: { defaultName?: string; defaultDir?: string }) => {
      if (!mainWindow) return null;
      const dir =
        opts.defaultDir && fs.existsSync(opts.defaultDir)
          ? opts.defaultDir
          : app.getPath('documents');
      const res = await dialog.showSaveDialog(mainWindow, {
        title: dialogTitle('另存为', 'Save As'),
        defaultPath: path.join(dir, opts.defaultName || '未命名.md'),
        filters: MD_FILTERS,
      });
      if (res.canceled || !res.filePath) return null;
      authorizeStandaloneDocFile(res.filePath);
      return res.filePath;
    },
  );

  ipcMain.handle('dialog:pick-image', async (_e, defaultDir?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: dialogTitle('选择图片', 'Choose Image'),
      defaultPath: defaultDir && fs.existsSync(defaultDir) ? defaultDir : app.getPath('pictures'),
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'] },
      ],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const imgPath = res.filePaths[0] ?? null;
    if (imgPath) vfsAuth.authorizeFile(imgPath);
    return imgPath;
  });

  ipcMain.handle('dialog:pick-plugin-dir', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: dialogTitle('选择外部插件目录', 'Select External Plugin Directory'),
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const picked = res.filePaths[0] ?? null;
    if (picked) pluginDirAuth.authorizeRoot(picked);
    return picked;
  });

  ipcMain.on('vfs:authorize-dropped-file', (event, droppedPath: unknown) => {
    if (typeof droppedPath === 'string' && droppedPath) {
      try {
        const resolved = path.resolve(droppedPath);
        if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
          authorizeStandaloneDocFile(resolved);
        }
      } catch {
        // Ignore invalid dropped path
      }
    }
    event.returnValue = true;
  });

  ipcMain.handle('shell:reveal', (_e, targetPath: string) => {
    if (fs.existsSync(targetPath)) {
      shell.showItemInFolder(path.resolve(targetPath));
    }
  });
  ipcMain.handle('shell:open-external', async (_e, url: string) => {
    if (/^(https?|mailto):/i.test(url)) await shell.openExternal(url);
  });
  ipcMain.handle('clipboard:read-text', () => clipboard.readText());
  ipcMain.handle('clipboard:write-text', (_e, text: string) => {
    clipboard.writeText(typeof text === 'string' ? text : '');
  });

  // VFS Operations (backed directly by @looma/kernel NodeVfsService + authorized path boundary)
  ipcMain.handle('vfs:read', (_e, filePath: string) => {
    assertVfsAllowed(filePath, 'read');
    return vfs.readFile(filePath);
  });
  ipcMain.handle('vfs:write', (_e, filePath: string, content: string, eol: LineEnding) => {
    assertVfsAllowed(filePath, 'write');
    return vfs.writeFile(filePath, content, eol);
  });
  ipcMain.handle(
    'vfs:create-file',
    (_e, dir: string, name?: string, content?: string, eol?: LineEnding) => {
      assertVfsAllowed(dir, 'create-file');
      return vfs.createFileInDir(dir, name, content, eol);
    },
  );
  ipcMain.handle('vfs:create-folder', (_e, dir: string, name?: string) => {
    assertVfsAllowed(dir, 'create-folder');
    return vfs.createFolder(dir, name);
  });
  ipcMain.handle('vfs:rename', async (_e, oldPath: string, newName: string) => {
    assertVfsAllowed(oldPath, 'rename');
    const res = await vfs.rename(oldPath, newName);
    if (!res.unchanged) {
      if (res.isDir) vfsAuth.authorizeRoot(res.newPath);
      else authorizeStandaloneDocFile(res.newPath);
    }
    return res;
  });
  ipcMain.handle('vfs:move', async (_e, srcPath: string, destDir: string) => {
    assertVfsAllowed(srcPath, 'move');
    assertVfsAllowed(destDir, 'move');
    const res = await vfs.move(srcPath, destDir);
    if (!res.unchanged) {
      if (res.isDir) vfsAuth.authorizeRoot(res.newPath);
      else authorizeStandaloneDocFile(res.newPath);
    }
    return res;
  });
  ipcMain.handle('vfs:trash', (_e, targetPath: string) => {
    assertVfsAllowed(targetPath, 'trash');
    return vfs.trash(targetPath);
  });
  ipcMain.handle('vfs:scan-dir', (_e, dir: string, options?: VfsScanOptions) => {
    assertVfsAllowed(dir, 'scan-dir');
    return vfs.scanDirectory(dir, options);
  });
  ipcMain.handle(
    'vfs:search-dir',
    (
      _e,
      dir: string,
      query: string,
      options?: { caseSensitive?: boolean; regex?: boolean; maxHits?: number },
    ) => {
      assertVfsAllowed(dir, 'search-dir');
      return vfs.searchInDirectory(dir, query, options);
    },
  );
  ipcMain.handle('vfs:watch', (_e, filePath: string) => {
    assertVfsAllowed(filePath, 'watch');
    vfs.watchFile(filePath);
    return true;
  });
  ipcMain.handle('vfs:unwatch', (_e, filePath: string) => {
    vfs.unwatchFile(filePath);
    return true;
  });
  ipcMain.handle('vfs:release-watchers-under', (_e, targetPath: string) =>
    vfs.releaseWatchersUnder(targetPath),
  );
  ipcMain.handle('vfs:portable-info', () => vfs.getPortableInfo());

  // Images & .draw.svg assets (mtime+size validated cache avoids redundant disk reads AND never serves stale edits — Fixes R-01)
  ipcMain.handle('asset:read-data-url', (_e, filePath: string) => {
    try {
      const localPath = filePath.startsWith('file://') ? fileURLToPath(filePath) : filePath;
      const abs = path.resolve(localPath);
      assertVfsReadAllowed(abs, 'read-asset');
      const ext = path.extname(abs).toLowerCase();
      const mime = IMAGE_MIME[ext];
      if (!mime) return null;
      const stat = fs.statSync(abs);
      if (!stat.isFile() || stat.size > 20 * 1024 * 1024) return null;
      const cached = mainImageDataUrlCache.get(abs);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        return cached.dataUrl;
      }
      const buf = fs.readFileSync(abs);
      const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
      if (mainImageDataUrlCache.size >= 150) {
        const oldest = mainImageDataUrlCache.keys().next().value;
        if (oldest !== undefined) mainImageDataUrlCache.delete(oldest);
      }
      mainImageDataUrlCache.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size, dataUrl });
      return dataUrl;
    } catch {
      return null;
    }
  });

  ipcMain.handle(
    'asset:save-image',
    (
      _e,
      opts: {
        baseDir: string | null;
        fileName?: string;
        dataBase64?: string;
        svgText?: string;
        overwrite?: boolean;
      },
    ) => {
      const hasBase = Boolean(opts.baseDir && fs.existsSync(opts.baseDir));
      const targetDir = hasBase
        ? path.join(opts.baseDir!, 'assets')
        : path.join(USER_DATA_DIR, 'draft-assets');
      assertVfsAllowed(targetDir, 'save-asset');
      fs.mkdirSync(targetDir, { recursive: true });

      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const rawName = (
        opts.fileName || (opts.svgText ? `sketch-${stamp}.draw.svg` : `img-${stamp}.png`)
      ).replace(/[\\/:*?"<>|]/g, '_');

      let dest = path.join(targetDir, rawName);
      // Always deduplicate colliding asset filenames unless `overwrite: true` is explicitly requested (Fixes L4-4)
      if (!opts.overwrite) {
        let i = 1;
        while (fs.existsSync(dest)) {
          const ext = rawName.endsWith('.draw.svg') ? '.draw.svg' : path.extname(rawName);
          const stem = rawName.slice(0, rawName.length - ext.length);
          dest = path.join(targetDir, `${stem}-${i++}${ext}`);
        }
      }

      if (opts.svgText !== undefined) {
        fs.writeFileSync(dest, opts.svgText, 'utf8');
      } else if (opts.dataBase64) {
        fs.writeFileSync(dest, Buffer.from(opts.dataBase64, 'base64'));
      }

      const mdPath = hasBase
        ? `./assets/${path.basename(dest)}`
        : `file:///${dest.replace(/\\/g, '/')}`;
      return { mdPath, absPath: dest };
    },
  );

  // Persistent JSON State Storage
  ipcMain.handle('storage:load', () => {
    try {
      const raw = fs.readFileSync(STORAGE_FILE, 'utf8');
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  });

  const atomicWriteJson = (filePath: string, payload: unknown): void => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  };

  ipcMain.handle('storage:save', (_e, data: Record<string, unknown>) => {
    try {
      atomicWriteJson(STORAGE_FILE, sanitizePersistedStateForBoundary(data));
      return true;
    } catch {
      return false;
    }
  });

  // Crash Recovery Drafts
  const draftPathOf = (id: string): string =>
    path.join(DRAFTS_DIR, `draft-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);

  ipcMain.handle('draft:save', (_e, draft: DraftSnapshot) => {
    atomicWriteJson(draftPathOf(draft.id), draft);
    return true;
  });

  ipcMain.handle('draft:remove', (_e, id: string) => {
    const file = draftPathOf(id);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return true;
  });

  ipcMain.handle('draft:list', () => {
    if (!fs.existsSync(DRAFTS_DIR)) return [];
    const results: DraftSnapshot[] = [];
    for (const name of fs.readdirSync(DRAFTS_DIR)) {
      if (!/^draft-.*\.json$/i.test(name)) continue;
      try {
        const parsed = JSON.parse(
          fs.readFileSync(path.join(DRAFTS_DIR, name), 'utf8'),
        ) as DraftSnapshot;
        if (parsed && typeof parsed.content === 'string') results.push(parsed);
      } catch {
        // ignore corrupt draft
      }
    }
    return results.sort((a, b) => b.updatedAt - a.updatedAt);
  });

  ipcMain.handle('draft:clear', () => {
    if (fs.existsSync(DRAFTS_DIR)) {
      for (const name of fs.readdirSync(DRAFTS_DIR)) {
        if (/^draft-.*\.json$/i.test(name)) {
          fs.unlinkSync(path.join(DRAFTS_DIR, name));
        }
      }
    }
    return true;
  });

  ipcMain.handle('app:is-debug-mode', () => !app.isPackaged || process.env.LOOMA_E2E === '1');
  ipcMain.handle('app:set-locale', (_e, locale: string) => {
    if (typeof locale === 'string' && locale) activeLocale = locale;
  });

  // F8: External Local Plugin Discovery & Marketplace-Ready Package Reader
  let pluginLoadGen = 0;

  ipcMain.handle('plugins:get-default-dir', () => {
    fs.mkdirSync(PLUGINS_DIR, { recursive: true });
    pluginDirAuth.authorizeRoot(PLUGINS_DIR);
    return PLUGINS_DIR;
  });

  ipcMain.handle('plugins:scan-dir', (_e, dir: string): ExternalPluginScanItem[] => {
    const absDir = path.resolve(dir);
    assertPluginScanAllowed(absDir);
    if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) return [];

    const tryReadPluginDir = (candidateDir: string): ExternalPluginScanItem | null => {
      const manifestPath = path.join(candidateDir, 'manifest.json');
      if (!fs.existsSync(manifestPath)) return null;
      try {
        const realCandidate = fs.realpathSync(candidateDir);
        const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PluginManifest;
        if (!raw.id || !raw.name || !raw.main) return null;
        sanitizePluginDirName(raw.id);
        const entryPath = path.resolve(realCandidate, raw.main);
        if (!isRealPathInside(realCandidate, entryPath)) return null;

        let stylePath: string | undefined;
        if (raw.styles) {
          const candStyle = path.resolve(realCandidate, raw.styles);
          if (isRealPathInside(realCandidate, candStyle)) {
            stylePath = candStyle;
          }
        }

        const apiVersion = raw.apiVersion || raw.engines?.looma || '^1.0.0';
        allowedPluginRoots.add(realCandidate);
        pluginRootById.set(raw.id, realCandidate);
        const relMain = path
          .relative(realCandidate, fs.realpathSync(entryPath))
          .replace(/\\/g, '/');
        const entryUrl = `looma-plugin://local/${encodeURIComponent(raw.id)}/~g${++pluginLoadGen}/${relMain
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`;
        return {
          sourceDir: realCandidate,
          manifest: { ...raw, apiVersion, kind: 'external' },
          entryPath,
          entryUrl,
          stylePath,
        };
      } catch {
        return null;
      }
    };

    const direct = tryReadPluginDir(absDir);
    if (direct) return [direct];

    const found: ExternalPluginScanItem[] = [];
    for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const item = tryReadPluginDir(path.join(absDir, ent.name));
      if (item) found.push(item);
    }
    return found;
  });

  ipcMain.handle('plugins:read-code', (_e, entryPath: string) => {
    const absTarget = path.resolve(entryPath);
    const allowed = Array.from(allowedPluginRoots).some((root) =>
      isRealPathInside(root, absTarget),
    );
    if (!allowed) {
      throw new Error('Blocked reading external plugin file outside scanned plugin directories');
    }
    return fs.readFileSync(fs.realpathSync(absTarget), 'utf8');
  });

  // V1.1 Official Marketplace Secure Host Primitives (HTTPS + per-hop redirect guard + SHA-256 + Atomic Swap)
  const allowLocalMarketplaceHttp = !app.isPackaged || process.env.LOOMA_E2E === '1';
  const approvedLocalZipPaths = new Set<string>();

  const assertAllowedMarketplaceUrl = (rawUrl: string): URL => {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') {
      if (isPrivateOrLoopbackHost(parsed.hostname)) {
        if (!(allowLocalMarketplaceHttp && isLoopbackHost(parsed.hostname))) {
          throw new Error(`Blocked private/loopback marketplace host: "${parsed.hostname}"`);
        }
      }
      return parsed;
    }
    if (
      allowLocalMarketplaceHttp &&
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return parsed;
    }
    throw new Error(`Blocked insecure marketplace URL protocol: "${parsed.protocol}"`);
  };

  const MAX_REDIRECT_HOPS = 5;

  const downloadBoundedBuffer = async (
    rawUrl: string,
    maxBytes: number,
    timeoutMs: number,
  ): Promise<Buffer> => {
    let currentUrl = assertAllowedMarketplaceUrl(rawUrl);
    let res: Response | null = null;

    // M1-S1: Manual redirect loop re-validating protocol & host on EVERY hop (blocks HTTPS->HTTP & SSRF)
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': `Looma/${app.getVersion()}`,
          Accept: 'application/octet-stream, application/json, */*',
        },
      });
      if (
        res.status === 301 ||
        res.status === 302 ||
        res.status === 303 ||
        res.status === 307 ||
        res.status === 308
      ) {
        const location = res.headers.get('location');
        if (!location) {
          throw new Error(`HTTP ${res.status} redirect missing Location header`);
        }
        if (hop === MAX_REDIRECT_HOPS) {
          throw new Error('Too many HTTP redirects (> 5 hops)');
        }
        const resolvedNext = new URL(location, currentUrl.toString()).toString();
        currentUrl = assertAllowedMarketplaceUrl(resolvedNext);
        continue;
      }
      break;
    }

    if (!res || !res.ok) {
      throw new Error(`HTTP ${res?.status ?? 0} ${res?.statusText ?? 'Request failed'}`);
    }
    const contentLen = Number(res.headers.get('content-length') ?? '0');
    if (Number.isFinite(contentLen) && contentLen > maxBytes) {
      throw new Error(`下载体积超过安全上限 (${Math.round(maxBytes / (1024 * 1024))} MB)`);
    }
    if (!res.body) {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > maxBytes) {
        throw new Error(`下载体积超过安全上限 (${Math.round(maxBytes / (1024 * 1024))} MB)`);
      }
      return Buffer.from(ab);
    }
    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(`下载体积超过安全上限 (${Math.round(maxBytes / (1024 * 1024))} MB)`);
        }
        chunks.push(Buffer.from(value));
      }
    }
    return Buffer.concat(chunks, total);
  };

  ipcMain.handle(
    'marketplace:fetch-index',
    async (_e, urls: ReadonlyArray<string>): Promise<MarketplaceIndexFetchResult> => {
      const list = Array.isArray(urls) ? urls.filter((u) => typeof u === 'string' && u.trim()) : [];
      const errors: string[] = [];

      for (const rawUrl of list) {
        try {
          const buf = await downloadBoundedBuffer(rawUrl.trim(), 4 * 1024 * 1024, 10_000);
          const parsed = JSON.parse(buf.toString('utf8')) as unknown;
          if (!isValidRegistryIndex(parsed)) {
            throw new Error('Registry JSON schema validation failed');
          }
          atomicWriteJson(MARKETPLACE_CACHE_FILE, {
            index: parsed,
            sourceUrl: rawUrl.trim(),
            cachedAt: Date.now(),
          });
          return { index: parsed, sourceUrl: rawUrl.trim(), fromCache: false };
        } catch (err) {
          errors.push(`${rawUrl}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // Offline graceful fallback to last cached index on disk
      try {
        const cachedRaw = JSON.parse(fs.readFileSync(MARKETPLACE_CACHE_FILE, 'utf8')) as {
          index?: MarketplaceRegistryIndex;
          sourceUrl?: string;
        };
        if (cachedRaw.index && isValidRegistryIndex(cachedRaw.index)) {
          return {
            index: cachedRaw.index,
            sourceUrl: cachedRaw.sourceUrl ?? 'cache',
            fromCache: true,
          };
        }
      } catch {
        // No cache yet
      }

      throw new Error(`无法拉取插件市场索引：${errors.join(' | ') || '未配置有效索引源'}`);
    },
  );

  ipcMain.handle(
    'marketplace:install-zip',
    async (_e, req: MarketplaceInstallRequest): Promise<MarketplaceInstallResult> => {
      if (!req || !req.pluginId || !req.downloadUrl || !req.expectedSha256) {
        throw new Error('无效的插件安装请求（缺少 pluginId / downloadUrl / sha256）');
      }
      sanitizePluginDirName(req.pluginId);
      const expectedHex = req.expectedSha256.trim().toLowerCase();

      const candidates: string[] = [];
      const mirror = req.mirrorPrefix?.trim();
      if (mirror) {
        assertAllowedMarketplaceUrl(mirror);
        const cleanPrefix = mirror.endsWith('/') ? mirror : `${mirror}/`;
        candidates.push(`${cleanPrefix}${req.downloadUrl}`);
      }
      candidates.push(req.downloadUrl);

      // M1-B3: Verify SHA-256 INSIDE candidate loop so a tampered/HTML mirror auto-falls back to direct GitHub!
      let zipBuf: Buffer | null = null;
      let lastErr: unknown;
      for (const candidateUrl of candidates) {
        try {
          const buf = await downloadBoundedBuffer(candidateUrl, MARKETPLACE_MAX_ZIP_BYTES, 30_000);
          const actualSha = computeSha256Hex(buf);
          if (actualSha !== expectedHex) {
            throw new Error(
              `SHA-256 校验失败 (${candidateUrl})：期望 ${expectedHex.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…`,
            );
          }
          zipBuf = buf;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!zipBuf) {
        throw lastErr instanceof Error ? lastErr : new Error('下载插件包失败');
      }

      fs.mkdirSync(PLUGINS_DIR, { recursive: true });
      pluginDirAuth.authorizeRoot(PLUGINS_DIR);
      const installed = installPluginZipBuffer({
        zipBuffer: zipBuf,
        pluginsDir: PLUGINS_DIR,
        expectedPluginId: req.pluginId,
        expectedSha256: expectedHex,
        expectedVersion: req.expectedVersion,
        expectedCapabilities: req.expectedCapabilities,
      });
      allowedPluginRoots.add(installed.installDir);
      pluginRootById.set(installed.pluginId, installed.installDir);
      return installed;
    },
  );

  // M1-S2: Step 1 of safe local `.zip` import — inspect manifest & capabilities in memory BEFORE extracting
  ipcMain.handle(
    'marketplace:inspect-local-zip',
    async (_e, explicitZipPath?: string): Promise<LocalZipInspectResult | null> => {
      let targetZip =
        typeof explicitZipPath === 'string' && explicitZipPath && allowLocalMarketplaceHttp
          ? explicitZipPath
          : null;

      if (!targetZip) {
        if (!mainWindow) return null;
        const res = await dialog.showOpenDialog(mainWindow, {
          title: dialogTitle('选择本地插件压缩包 (.zip)', 'Select Local Plugin Archive (.zip)'),
          filters: [{ name: 'Looma Plugin ZIP', extensions: ['zip'] }],
          properties: ['openFile'],
        });
        if (res.canceled || res.filePaths.length === 0) return null;
        targetZip = res.filePaths[0] ?? null;
      }
      if (!targetZip) return null;

      const absZip = path.resolve(targetZip);
      const stat = fs.statSync(absZip);
      if (!stat.isFile() || stat.size > MARKETPLACE_MAX_ZIP_BYTES) {
        throw new Error('插件包文件无效或超过 20 MB 限制');
      }
      const zipBuf = fs.readFileSync(absZip);
      const inspected = inspectPluginZipBuffer(zipBuf);
      approvedLocalZipPaths.add(absZip);
      return {
        zipPath: absZip,
        sha256: inspected.sha256,
        sizeBytes: inspected.sizeBytes,
        manifest: inspected.manifest,
      };
    },
  );

  // M1-S2: Step 2 of safe local `.zip` import — install ONLY after user consents to exact SHA-256 + capabilities
  ipcMain.handle(
    'marketplace:confirm-local-zip',
    async (
      _e,
      zipPath: string,
      expectedSha256: string,
      expectedCapabilities: ReadonlyArray<PluginCapability>,
    ): Promise<MarketplaceInstallResult> => {
      const absZip = path.resolve(zipPath);
      if (!allowLocalMarketplaceHttp && !approvedLocalZipPaths.has(absZip)) {
        throw new Error('Blocked unapproved local ZIP path outside OS file picker');
      }
      approvedLocalZipPaths.delete(absZip);
      const stat = fs.statSync(absZip);
      if (!stat.isFile() || stat.size > MARKETPLACE_MAX_ZIP_BYTES) {
        throw new Error('插件包文件无效或超过 20 MB 限制');
      }
      const zipBuf = fs.readFileSync(absZip);
      fs.mkdirSync(PLUGINS_DIR, { recursive: true });
      pluginDirAuth.authorizeRoot(PLUGINS_DIR);
      const installed = installPluginZipBuffer({
        zipBuffer: zipBuf,
        pluginsDir: PLUGINS_DIR,
        expectedSha256,
        expectedCapabilities,
      });
      allowedPluginRoots.add(installed.installDir);
      pluginRootById.set(installed.pluginId, installed.installDir);
      return installed;
    },
  );

  ipcMain.handle(
    'marketplace:install-local-zip',
    async (_e, explicitZipPath?: string): Promise<MarketplaceInstallResult | null> => {
      // M1-S2: Production MUST use the 2-step `inspect-local-zip` + `confirm-local-zip` consent flow!
      if (!allowLocalMarketplaceHttp) {
        throw new Error(
          'Blocked direct local ZIP install without permission consent; use inspect-local-zip + confirm-local-zip.',
        );
      }
      if (typeof explicitZipPath !== 'string' || !explicitZipPath) return null;
      const absZip = path.resolve(explicitZipPath);
      const stat = fs.statSync(absZip);
      if (!stat.isFile() || stat.size > MARKETPLACE_MAX_ZIP_BYTES) {
        throw new Error('插件包文件无效或超过 20 MB 限制');
      }
      const zipBuf = fs.readFileSync(absZip);
      fs.mkdirSync(PLUGINS_DIR, { recursive: true });
      pluginDirAuth.authorizeRoot(PLUGINS_DIR);
      const installed = installPluginZipBuffer({
        zipBuffer: zipBuf,
        pluginsDir: PLUGINS_DIR,
      });
      allowedPluginRoots.add(installed.installDir);
      pluginRootById.set(installed.pluginId, installed.installDir);
      return installed;
    },
  );

  ipcMain.handle('marketplace:rollback', (_e, pluginId: string, backupDir: string) => {
    const safeName = sanitizePluginDirName(pluginId);
    const ok = rollbackPluginInstall(PLUGINS_DIR, safeName, backupDir);
    if (ok) {
      const safeDir = path.join(PLUGINS_DIR, safeName);
      if (fs.existsSync(safeDir)) {
        const real = fs.realpathSync(safeDir);
        allowedPluginRoots.add(real);
        pluginRootById.set(pluginId, real);
      }
    }
    return ok;
  });

  ipcMain.handle('marketplace:cleanup-backup', (_e, backupDir: string) => {
    cleanupPluginBackup(PLUGINS_DIR, backupDir);
  });

  ipcMain.handle('marketplace:uninstall', (_e, pluginId: string) => {
    sanitizePluginDirName(pluginId);
    pluginRootById.delete(pluginId);
    return uninstallPluginFromDir(PLUGINS_DIR, pluginId);
  });
}

// ---------------------------------------------------------------- Lifecycle & Deep Links

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    extractCliArgs(argv);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      flushPendingRequests();
    }
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    pendingDeepLinks.push(url);
    flushPendingRequests();
  });

  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    authorizeStandaloneDocFile(filePath);
    pendingOpenFiles.push(filePath);
    flushPendingRequests();
  });

  extractCliArgs(process.argv);

  void app.whenReady().then(() => {
    // Serve scanned external plugin modules & sibling ESM files strictly within their realpath root
    protocol.handle('looma-plugin', (request) => {
      try {
        const parsed = new URL(request.url);
        if (parsed.hostname !== 'local') {
          return new Response('Forbidden', { status: 403 });
        }
        const segments = parsed.pathname.replace(/^\/+/, '').split('/').filter(Boolean);
        if (segments.length < 2) {
          return new Response('Not Found', { status: 404 });
        }
        const pluginId = decodeURIComponent(segments[0]!);
        const pathStart = /^~g\d+$/.test(segments[1] ?? '') ? 2 : 1;
        if (segments.length <= pathStart) {
          return new Response('Not Found', { status: 404 });
        }
        const relPath = segments.slice(pathStart).map(decodeURIComponent).join('/');
        const rootDir = pluginRootById.get(pluginId);
        if (!rootDir) {
          return new Response('Forbidden', { status: 403 });
        }
        const candidate = path.resolve(rootDir, relPath);
        if (!isRealPathInside(rootDir, candidate)) {
          return new Response('Forbidden', { status: 403 });
        }
        const realFile = fs.realpathSync(candidate);
        if (!fs.statSync(realFile).isFile()) {
          return new Response('Not Found', { status: 404 });
        }
        const ext = path.extname(realFile).toLowerCase();
        const mime = PLUGIN_ASSET_MIME[ext] ?? 'application/octet-stream';
        const data = fs.readFileSync(realFile);
        return new Response(data, {
          status: 200,
          headers: {
            'Content-Type': mime,
            'Cache-Control': 'no-store',
          },
        });
      } catch {
        return new Response('Not Found', { status: 404 });
      }
    });

    if (!app.isDefaultProtocolClient('looma')) {
      try {
        app.setAsDefaultProtocolClient('looma');
      } catch {
        // Non-fatal in dev mode
      }
    }

    registerIpcHandlers();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
