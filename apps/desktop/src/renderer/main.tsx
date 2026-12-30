import { createRoot } from 'react-dom/client';
import {
  DesktopBridgeToken,
  WorkbenchShellToken,
  type IPlugin,
  type LayoutBlueprint,
  type PluginManifest,
  type PortableModeInfo,
} from '@looma/plugin-sdk';
import { createKernel, DEFAULT_LAYOUT_BLUEPRINT } from '@looma/kernel';
import { createDesktopHostBridge, createIpcVfsProxy } from './ipc-bridges.ts';
import { KernelRoot } from './KernelRoot.tsx';
import './styles/app.css';

// All 12 built-in plugins registered purely via public @looma/plugin-sdk contract
import * as builtinI18n from '@looma/plugins/builtin-i18n/src/index.ts';
import * as builtinThemeSystem from '@looma/plugins/builtin-theme-system/src/index.tsx';
import * as builtinDocumentCommands from '@looma/plugins/builtin-document-commands/src/index.tsx';
import * as builtinWorkbenchShell from '@looma/plugins/builtin-workbench-shell/src/index.tsx';
import * as builtinSidebarExplorer from '@looma/plugins/builtin-sidebar-explorer/src/index.tsx';
import * as builtinEditorCm6 from '@looma/plugins/builtin-editor-cm6/src/index.tsx';
import * as builtinCommandPalette from '@looma/plugins/builtin-command-palette/src/index.tsx';
import * as builtinFindReplace from '@looma/plugins/builtin-find-replace/src/index.tsx';
import * as builtinKeybindings from '@looma/plugins/builtin-keybindings/src/index.tsx';
import * as builtinSettingsCenter from '@looma/plugins/builtin-settings-center/src/index.tsx';
import * as builtinPluginManager from '@looma/plugins/builtin-plugin-manager/src/index.tsx';
import * as builtinSessionGuard from '@looma/plugins/builtin-session-guard/src/index.tsx';

// V1.1 Official GitHub Plugin Marketplace (default-enabled built-in; disabling returns Looma to 100% pure offline)
import * as officialMarketplace from '@looma/plugins/official-marketplace/src/index.tsx';

// V1.0 Flexibility-Proof Example Plugins (100% public @looma/plugin-sdk, zero special privileges)
import * as exampleShellZen from '@looma/plugins/example-shell-zen/src/index.tsx';
import * as exampleInlineActions from '@looma/plugins/example-inline-actions/src/index.ts';
import * as exampleInlineSketch from '@looma/plugins/example-inline-sketch/src/index.ts';

const BUILTIN_PLUGINS: ReadonlyArray<{
  readonly manifest: PluginManifest;
  readonly plugin: IPlugin;
}> = [
  builtinI18n,
  builtinThemeSystem,
  builtinDocumentCommands,
  builtinWorkbenchShell,
  builtinSidebarExplorer,
  builtinEditorCm6,
  builtinCommandPalette,
  builtinFindReplace,
  builtinKeybindings,
  builtinSettingsCenter,
  builtinPluginManager,
  builtinSessionGuard,
  officialMarketplace,
  exampleShellZen,
  exampleInlineActions,
  exampleInlineSketch,
];

function mergeInitialLayout(saved: unknown): LayoutBlueprint {
  if (!saved || typeof saved !== 'object') return DEFAULT_LAYOUT_BLUEPRINT;
  const candidate = saved as Partial<LayoutBlueprint>;
  if (!candidate.regions || typeof candidate.regions !== 'object') {
    return DEFAULT_LAYOUT_BLUEPRINT;
  }
  return {
    id: typeof candidate.id === 'string' ? candidate.id : DEFAULT_LAYOUT_BLUEPRINT.id,
    version:
      typeof candidate.version === 'number' ? candidate.version : DEFAULT_LAYOUT_BLUEPRINT.version,
    regions: {
      ...DEFAULT_LAYOUT_BLUEPRINT.regions,
      ...candidate.regions,
    },
  };
}

async function bootstrap(): Promise<void> {
  // Claim the one-shot preload IPC bridge BEFORE any plugin activates so external code cannot call raw IPC
  const api = window.__loomaClaimDesktopBridge?.() ?? null;
  const persistedRaw = api ? await api.storage.load() : {};
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let dirtyState = false;
  let latestConfig: Record<string, Record<string, unknown>> = (persistedRaw.config as
    Record<string, Record<string, unknown>> | undefined) ?? {};
  let latestLayout: LayoutBlueprint = mergeInitialLayout(persistedRaw.layout);
  let latestDocMeta: Record<string, Record<string, unknown>> = (persistedRaw.docMeta as
    Record<string, Record<string, unknown>> | undefined) ?? {};
  let latestPinnedShell: string | null =
    typeof persistedRaw.pinnedShellPluginId === 'string' ? persistedRaw.pinnedShellPluginId : null;

  const flushPersistedState = async (): Promise<void> => {
    if (!api) return;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (dirtyState) {
      dirtyState = false;
      await api.storage.save({
        ...persistedRaw,
        config: latestConfig,
        layout: latestLayout,
        docMeta: latestDocMeta,
        pinnedShellPluginId: latestPinnedShell,
      });
    }
  };

  const schedulePersist = (): void => {
    if (!api) return;
    dirtyState = true;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      void flushPersistedState();
    }, 200);
  };

  const portableInfo: PortableModeInfo = api
    ? await api.vfs.portableInfo()
    : {
        isPortable: false,
        appDir: '',
        userDataDir: '',
        reason: 'system-default',
      };

  const vfs = api ? createIpcVfsProxy(api, portableInfo) : undefined;

  const kernel = createKernel({
    vfs,
    initialLayout: latestLayout,
    configAdapter: {
      load: () => latestConfig,
      save: (data) => {
        latestConfig = data;
        schedulePersist();
      },
    },
  });

  // Restore & persist F7 Sidecar DocumentMetaStore, Layout Blueprint, and F3 Pinned Shell (Fixes B-04)
  kernel.docMeta.loadSnapshot(latestDocMeta);
  kernel.docMeta.onDidChange(() => {
    latestDocMeta = kernel.docMeta.exportSnapshot();
    schedulePersist();
  });
  kernel.layout.onDidChange((bp) => {
    latestLayout = bp;
    schedulePersist();
  });
  kernel.services.onDidChange(WorkbenchShellToken, () => {
    const curPinned = kernel.services.getPinned(WorkbenchShellToken) ?? null;
    if (curPinned !== latestPinnedShell) {
      latestPinnedShell = curPinned;
      schedulePersist();
    }
  });

  let bridge: ReturnType<typeof createDesktopHostBridge> | null = null;
  if (api) {
    bridge = createDesktopHostBridge(api);
    kernel.services.register(DesktopBridgeToken, bridge, {
      pluginId: 'desktop-host',
      priority: 0,
    });

    // Coordinated window close handshake: ACK immediately -> confirm unsaved docs -> flush -> close
    let closingInProgress = false;
    bridge.onWindowBeforeClose(() => {
      void (async () => {
        if (!bridge) return;
        await bridge.ackWindowClose();
        if (closingInProgress) return;
        closingInProgress = true;
        try {
          if (kernel.commands.has('app.confirmCloseDirtyDocs')) {
            const okToClose = await kernel.commands.execute<boolean>('app.confirmCloseDirtyDocs');
            if (okToClose === false) {
              await bridge.cancelWindowClose();
              return;
            }
          }
          await kernel.events.emit('app:before-close', {});
          await flushPersistedState();
          await bridge.confirmWindowClose();
        } finally {
          closingInProgress = false;
        }
      })();
    });

    bridge.onDeepLink((url) => {
      void kernel.deepLinks.handleUrl(url).then((res) => {
        if (!res.ok && res.error) {
          kernel.notifications.notify('warning', `协议调用未执行：${res.error}`);
        }
      });
    });

    bridge.onOpenFileRequest((filePath) => {
      if (kernel.commands.has('file.openPath')) {
        void kernel.commands.execute('file.openPath', filePath);
      }
    });
  }

  for (const mod of BUILTIN_PLUGINS) {
    kernel.plugins.registerPlugin(mod.manifest, mod.plugin);
  }

  const savedEnabled = kernel.configStore
    .forPlugin('builtin.plugin-manager')
    .get<Record<string, boolean>>('enabledMap');

  await kernel.plugins.activateAll(savedEnabled);

  // Restore F3 explicit shell pin after built-in plugins register their shells (Fixes B-04)
  if (latestPinnedShell) {
    kernel.services.pin(WorkbenchShellToken, latestPinnedShell);
  }

  // Expose kernel handle ONLY in dev or explicit LOOMA_E2E=1 test runs (never in normal production)
  const allowDebugGlobal = !api || (await api.app.isDebugMode());
  if (allowDebugGlobal) {
    (window as unknown as { __loomaKernel?: typeof kernel }).__loomaKernel = kernel;
  }

  const rootEl = document.getElementById('root');
  if (!rootEl) throw new Error('Missing #root mount element');
  createRoot(rootEl).render(<KernelRoot kernel={kernel} />);

  // Notify Main ONLY after plugins, commands & event listeners are 100% live (fixes P0-5 CLI/DeepLink race)
  if (bridge) {
    await bridge.notifyRendererReady();
  }
}

void bootstrap();
