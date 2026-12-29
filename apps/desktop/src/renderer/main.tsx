import { createRoot } from 'react-dom/client';
import {
  DesktopBridgeToken,
  VfsServiceToken,
  type IPlugin,
  type PluginManifest,
  type PortableModeInfo,
} from '@looma/plugin-sdk';
import { createKernel } from '@looma/kernel';
import { createDesktopHostBridge, createIpcVfsProxy } from './ipc-bridges.ts';
import { KernelRoot } from './KernelRoot.tsx';
import './styles/app.css';

// All 11 built-in plugins registered purely via public @looma/plugin-sdk contract
import * as builtinI18n from '@looma/plugins/builtin-i18n/src/index.ts';
import * as builtinThemeSystem from '@looma/plugins/builtin-theme-system/src/index.tsx';
import * as builtinWorkbenchShell from '@looma/plugins/builtin-workbench-shell/src/index.tsx';
import * as builtinSidebarExplorer from '@looma/plugins/builtin-sidebar-explorer/src/index.tsx';
import * as builtinEditorCm6 from '@looma/plugins/builtin-editor-cm6/src/index.tsx';
import * as builtinCommandPalette from '@looma/plugins/builtin-command-palette/src/index.tsx';
import * as builtinFindReplace from '@looma/plugins/builtin-find-replace/src/index.tsx';
import * as builtinKeybindings from '@looma/plugins/builtin-keybindings/src/index.tsx';
import * as builtinSettingsCenter from '@looma/plugins/builtin-settings-center/src/index.tsx';
import * as builtinPluginManager from '@looma/plugins/builtin-plugin-manager/src/index.tsx';
import * as builtinSessionGuard from '@looma/plugins/builtin-session-guard/src/index.tsx';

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
  builtinWorkbenchShell,
  builtinSidebarExplorer,
  builtinEditorCm6,
  builtinCommandPalette,
  builtinFindReplace,
  builtinKeybindings,
  builtinSettingsCenter,
  builtinPluginManager,
  builtinSessionGuard,
  exampleShellZen,
  exampleInlineActions,
  exampleInlineSketch,
];

async function bootstrap(): Promise<void> {
  const api = window.loomaDesktop;
  const persistedRaw = api ? await api.storage.load() : {};
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingConfigData: Record<string, Record<string, unknown>> | null = null;

  const flushConfigSave = async (): Promise<void> => {
    if (!api) return;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (pendingConfigData) {
      const payload = pendingConfigData;
      pendingConfigData = null;
      await api.storage.save({ ...persistedRaw, config: payload });
    }
  };

  const configSnapshot =
    (persistedRaw.config as Record<string, Record<string, unknown>> | undefined) ?? {};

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
    configAdapter: {
      load: () => configSnapshot,
      save: (data) => {
        if (!api) return;
        pendingConfigData = data;
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
          void flushConfigSave();
        }, 200);
      },
    },
  });

  if (api) {
    const bridge = createDesktopHostBridge(api);
    kernel.services.register(DesktopBridgeToken, bridge, {
      pluginId: 'desktop-host',
      priority: 0,
    });
    if (vfs) {
      kernel.services.register(VfsServiceToken, vfs, {
        pluginId: 'desktop-host',
        priority: 0,
      });
    }

    // Guarantee session & config flush completes cleanly even if session-guard is disabled
    bridge.onWindowBeforeClose(() => {
      void (async () => {
        await kernel.events.emit('app:before-close', {});
        await flushConfigSave();
        await bridge.confirmWindowClose();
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

  // Expose kernel handle on window for Playwright E2E inspection & diagnostics
  (window as unknown as { __loomaKernel?: typeof kernel }).__loomaKernel = kernel;

  const rootEl = document.getElementById('root');
  if (!rootEl) throw new Error('Missing #root mount element');
  createRoot(rootEl).render(<KernelRoot kernel={kernel} />);
}

void bootstrap();
