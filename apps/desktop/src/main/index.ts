import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectPortableMode, NodeVfsService } from '@looma/kernel/node';
import type {
  DraftSnapshot,
  ExternalPluginScanItem,
  LineEnding,
  PluginManifest,
} from '@looma/plugin-sdk';

const mainDir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = app.isPackaged
  ? path.dirname(process.execPath)
  : path.resolve(mainDir, '..', '..', '..', '..');

const portableInfo = detectPortableMode(APP_DIR, app.getPath('userData'));
if (portableInfo.isPortable) {
  app.setPath('userData', portableInfo.userDataDir);
  app.setPath('sessionData', path.join(portableInfo.userDataDir, 'session'));
  app.setPath('crashDumps', path.join(portableInfo.userDataDir, 'crashes'));
}

const USER_DATA_DIR = portableInfo.userDataDir;
const STORAGE_FILE = path.join(USER_DATA_DIR, 'looma-state.json');
const DRAFTS_DIR = path.join(USER_DATA_DIR, 'drafts');
const WINDOW_STATE_FILE = path.join(USER_DATA_DIR, 'window-state.json');

const ICON_PATH = app.isPackaged
  ? path.join(
      process.resourcesPath,
      'icons',
      process.platform === 'win32' ? 'icon.ico' : 'icon.png',
    )
  : path.join(APP_DIR, 'assets', 'icons', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

app.setAppUserModelId('app.looma.editor');

if (process.env.LOOMA_DISABLE_GPU === '1') {
  app.disableHardwareAcceleration();
}

const vfs = new NodeVfsService({
  appDir: APP_DIR,
  systemUserDataDir: app.getPath('userData'),
  trashHandler: async (targetPath: string) => {
    await shell.trashItem(targetPath);
  },
});

let mainWindow: BrowserWindow | null = null;
let allowImmediateClose = false;
const pendingDeepLinks: string[] = [];
const pendingOpenFiles: string[] = [];

interface WindowBoundsState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
}

function loadWindowState(): WindowBoundsState {
  try {
    const raw = fs.readFileSync(WINDOW_STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WindowBoundsState>;
    return {
      width: Math.max(920, parsed.width ?? 1320),
      height: Math.max(620, parsed.height ?? 840),
      x: typeof parsed.x === 'number' ? parsed.x : undefined,
      y: typeof parsed.y === 'number' ? parsed.y : undefined,
      maximized: Boolean(parsed.maximized),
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
    };
    fs.writeFileSync(WINDOW_STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // Non-fatal
  }
}

function extractCliArgs(argv: ReadonlyArray<string>): void {
  for (const arg of argv.slice(1)) {
    if (arg.startsWith('looma://')) {
      pendingDeepLinks.push(arg);
    } else if (!arg.startsWith('-') && fs.existsSync(arg)) {
      try {
        if (fs.statSync(arg).isFile()) pendingOpenFiles.push(path.resolve(arg));
      } catch {
        // ignore
      }
    }
  }
}

function flushPendingRequests(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  while (pendingDeepLinks.length > 0) {
    const url = pendingDeepLinks.shift();
    if (url) mainWindow.webContents.send('looma:deep-link', url);
  }
  while (pendingOpenFiles.length > 0) {
    const filePath = pendingOpenFiles.shift();
    if (filePath) mainWindow.webContents.send('looma:open-file', filePath);
  }
}

function createMainWindow(): void {
  const winState = loadWindowState();
  const isMac = process.platform === 'darwin';

  mainWindow = new BrowserWindow({
    width: winState.width,
    height: winState.height,
    x: winState.x,
    y: winState.y,
    minWidth: 840,
    minHeight: 540,
    show: false,
    title: 'Looma',
    backgroundColor: '#FAFAFB',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(mainDir, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      webviewTag: false,
    },
  });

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
    if (process.env.LOOMA_SMOKE_EXIT_MS) {
      const ms = Number(process.env.LOOMA_SMOKE_EXIT_MS);
      const shotPath = process.env.LOOMA_SMOKE_SHOT;
      if (Number.isFinite(ms) && ms > 0) {
        setTimeout(async () => {
          try {
            if (mainWindow && !mainWindow.isDestroyed()) {
              const info = await mainWindow.webContents.executeJavaScript(`(() => {
                const k = window.__loomaKernel;
                const activeCount = k ? k.plugins.listPlugins().filter(p => p.status === 'active').length : -1;
                const shellEl = document.querySelector('[data-looma-shell]');
                return {
                  hasPreloadBridge: Boolean(window.loomaDesktop),
                  activePlugins: activeCount,
                  shellAttr: shellEl ? shellEl.getAttribute('data-looma-shell') : null,
                  hasSidebar: Boolean(document.querySelector('[data-looma-sidebar-explorer]')),
                  hasWelcome: Boolean(document.querySelector('[data-looma-welcome]'))
                };
              })()`);
              console.log('[LOOMA_SMOKE_RESULT]', JSON.stringify(info));
              if (shotPath) {
                const img = await mainWindow.webContents.capturePage();
                fs.writeFileSync(shotPath, img.toPNG());

                // Also verify outline stability when toggling folder collapse + dark editor preview
                const stability = await mainWindow.webContents.executeJavaScript(`(async () => {
                  const k = window.__loomaKernel;
                  const outlineEl = document.querySelector('[data-looma-sidebar-outline]');
                  const topBefore = outlineEl ? Math.round(outlineEl.getBoundingClientRect().top) : -1;
                  k.layout.updateRegion('sidebar.folder', { collapsed: true });
                  await new Promise(r => setTimeout(r, 120));
                  const topAfterCollapse = outlineEl ? Math.round(outlineEl.getBoundingClientRect().top) : -1;
                  k.layout.updateRegion('sidebar.folder', { collapsed: false });

                  // Verify real sidebar toggle button works even when folder is open & no doc is open
                  await k.commands.execute('view.toggleSidebar');
                  await new Promise(r => setTimeout(r, 120));
                  const sidebarHiddenWorked = !document.querySelector('[data-looma-region="sidebar"]');
                  await k.commands.execute('view.toggleSidebar');
                  await new Promise(r => setTimeout(r, 120));
                  const sidebarRestoreWorked = Boolean(document.querySelector('[data-looma-region="sidebar"]'));

                  return { topBefore, topAfterCollapse, outlineDriftPx: Math.abs(topAfterCollapse - topBefore), sidebarHiddenWorked, sidebarRestoreWorked };
                })()`);
                console.log('[LOOMA_STABILITY_RESULT]', JSON.stringify(stability));
                const darkShot = shotPath.replace(/\.png$/i, '_dark_editor.png');
                const img2 = await mainWindow.webContents.capturePage();
                fs.writeFileSync(darkShot, img2.toPNG());
              }
            }
          } catch (err) {
            console.error('[LOOMA_SMOKE_ERR]', err);
          } finally {
            allowImmediateClose = true;
            app.quit();
          }
        }, ms);
      }
    }
  });

  mainWindow.webContents.once('did-finish-load', () => {
    flushPendingRequests();
  });

  mainWindow.on('close', (e) => {
    saveWindowState();
    if (allowImmediateClose) return;
    e.preventDefault();
    mainWindow?.webContents.send('win:before-close');
    // Safety fallback: never trap the user unable to close window if a plugin is disabled or renderer hangs
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !allowImmediateClose) {
        allowImmediateClose = true;
        mainWindow.close();
      }
    }, 800);
  });

  mainWindow.on('closed', () => {
    vfs.clearAllWatchers();
    mainWindow = null;
    allowImmediateClose = false;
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
  ipcMain.handle('win:confirm-close', () => {
    allowImmediateClose = true;
    mainWindow?.close();
  });
  ipcMain.handle('win:is-maximized', () => Boolean(mainWindow?.isMaximized()));
  ipcMain.handle('win:toggle-devtools', () => mainWindow?.webContents.toggleDevTools());
  ipcMain.handle(
    'win:sync-native-theme',
    (_e, mode: 'light' | 'dark' | 'eyecare', backgroundColor: string) => {
      nativeTheme.themeSource = mode === 'dark' ? 'dark' : 'light';
      if (mainWindow && !mainWindow.isDestroyed() && /^#[0-9a-fA-F]{6}$/.test(backgroundColor)) {
        mainWindow.setBackgroundColor(backgroundColor);
      }
    },
  );

  // Dialogs & Shell
  ipcMain.handle('dialog:open-files', async (_e, defaultDir?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '打开文件',
      defaultPath: defaultDir && fs.existsSync(defaultDir) ? defaultDir : app.getPath('documents'),
      filters: MD_FILTERS,
      properties: ['openFile', 'multiSelections'],
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths;
  });

  ipcMain.handle('dialog:open-folder', async (_e, defaultDir?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '打开工作区文件夹',
      defaultPath: defaultDir && fs.existsSync(defaultDir) ? defaultDir : app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled || res.filePaths.length === 0 ? null : (res.filePaths[0] ?? null);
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
        title: '另存为',
        defaultPath: path.join(dir, opts.defaultName || '未命名.md'),
        filters: MD_FILTERS,
      });
      return res.canceled || !res.filePath ? null : res.filePath;
    },
  );

  ipcMain.handle('dialog:pick-image', async (_e, defaultDir?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择图片',
      defaultPath: defaultDir && fs.existsSync(defaultDir) ? defaultDir : app.getPath('pictures'),
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'] },
      ],
      properties: ['openFile'],
    });
    return res.canceled || res.filePaths.length === 0 ? null : (res.filePaths[0] ?? null);
  });

  ipcMain.handle('dialog:pick-plugin-dir', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择外部插件目录',
      properties: ['openDirectory'],
    });
    return res.canceled || res.filePaths.length === 0 ? null : (res.filePaths[0] ?? null);
  });

  ipcMain.handle('shell:reveal', (_e, targetPath: string) => {
    if (fs.existsSync(targetPath)) {
      shell.showItemInFolder(path.resolve(targetPath));
    }
  });
  ipcMain.handle('shell:open-external', async (_e, url: string) => {
    if (/^https?:/i.test(url)) await shell.openExternal(url);
  });

  // VFS Operations (backed directly by @looma/kernel NodeVfsService)
  ipcMain.handle('vfs:read', (_e, filePath: string) => vfs.readFile(filePath));
  ipcMain.handle('vfs:write', (_e, filePath: string, content: string, eol: LineEnding) =>
    vfs.writeFile(filePath, content, eol),
  );
  ipcMain.handle(
    'vfs:create-file',
    (_e, dir: string, name?: string, content?: string, eol?: LineEnding) =>
      vfs.createFileInDir(dir, name, content, eol),
  );
  ipcMain.handle('vfs:create-folder', (_e, dir: string, name?: string) =>
    vfs.createFolder(dir, name),
  );
  ipcMain.handle('vfs:rename', (_e, oldPath: string, newName: string) =>
    vfs.rename(oldPath, newName),
  );
  ipcMain.handle('vfs:move', (_e, srcPath: string, destDir: string) => vfs.move(srcPath, destDir));
  ipcMain.handle('vfs:trash', (_e, targetPath: string) => vfs.trash(targetPath));
  ipcMain.handle('vfs:scan-dir', (_e, dir: string) => vfs.scanDirectory(dir));
  ipcMain.handle(
    'vfs:search-dir',
    (
      _e,
      dir: string,
      query: string,
      options?: { caseSensitive?: boolean; regex?: boolean; maxHits?: number },
    ) => vfs.searchInDirectory(dir, query, options),
  );
  ipcMain.handle('vfs:watch', (_e, filePath: string) => {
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

  // Images & .draw.svg assets
  ipcMain.handle('asset:read-data-url', (_e, filePath: string) => {
    try {
      const abs = path.resolve(filePath);
      const ext = path.extname(abs).toLowerCase();
      const mime = IMAGE_MIME[ext];
      if (!mime) return null;
      const stat = fs.statSync(abs);
      if (!stat.isFile() || stat.size > 20 * 1024 * 1024) return null;
      const buf = fs.readFileSync(abs);
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  });

  ipcMain.handle(
    'asset:save-image',
    (
      _e,
      opts: { baseDir: string | null; fileName?: string; dataBase64?: string; svgText?: string },
    ) => {
      const hasBase = Boolean(opts.baseDir && fs.existsSync(opts.baseDir));
      const targetDir = hasBase
        ? path.join(opts.baseDir!, 'assets')
        : path.join(USER_DATA_DIR, 'draft-assets');
      fs.mkdirSync(targetDir, { recursive: true });

      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const rawName = (
        opts.fileName || (opts.svgText ? `sketch-${stamp}.draw.svg` : `img-${stamp}.png`)
      ).replace(/[\\/:*?"<>|]/g, '_');

      let dest = path.join(targetDir, rawName);
      if (!opts.fileName) {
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

  ipcMain.handle('storage:save', (_e, data: Record<string, unknown>) => {
    try {
      fs.mkdirSync(USER_DATA_DIR, { recursive: true });
      fs.writeFileSync(STORAGE_FILE, JSON.stringify(data, null, 2), 'utf8');
      return true;
    } catch {
      return false;
    }
  });

  // Crash Recovery Drafts
  const draftPathOf = (id: string): string =>
    path.join(DRAFTS_DIR, `draft-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);

  ipcMain.handle('draft:save', (_e, draft: DraftSnapshot) => {
    fs.mkdirSync(DRAFTS_DIR, { recursive: true });
    fs.writeFileSync(draftPathOf(draft.id), JSON.stringify(draft), 'utf8');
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

  // F8: External Local Plugin Discovery & Module Reader
  ipcMain.handle('plugins:scan-dir', (_e, dir: string): ExternalPluginScanItem[] => {
    const absDir = path.resolve(dir);
    if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) return [];

    const tryReadPluginDir = (candidateDir: string): ExternalPluginScanItem | null => {
      const manifestPath = path.join(candidateDir, 'manifest.json');
      if (!fs.existsSync(manifestPath)) return null;
      try {
        const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PluginManifest;
        if (!raw.id || !raw.name || !raw.main) return null;
        const entryPath = path.resolve(candidateDir, raw.main);
        if (!fs.existsSync(entryPath)) return null;
        return {
          sourceDir: candidateDir,
          manifest: { ...raw, kind: 'external' },
          entryPath,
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
    return fs.readFileSync(path.resolve(entryPath), 'utf8');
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
    pendingOpenFiles.push(filePath);
    flushPendingRequests();
  });

  extractCliArgs(process.argv);

  void app.whenReady().then(() => {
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
