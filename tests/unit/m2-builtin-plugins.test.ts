import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceServiceToken, type IPlugin, type PluginManifest } from '@looma/plugin-sdk';
import { createKernel, normalizeCombo } from '@looma/kernel';
import { NodeVfsService } from '@looma/kernel/node';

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

const ALL_BUILTINS: ReadonlyArray<{ manifest: PluginManifest; plugin: IPlugin }> = [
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
];

describe('M2 — All 12 Built-in Workbench Plugins Integration', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('activates all 12 built-in plugins cleanly via public @looma/plugin-sdk with zero faults', async () => {
    const kernel = createKernel();
    for (const mod of ALL_BUILTINS) {
      kernel.plugins.registerPlugin(mod.manifest, mod.plugin);
    }

    await kernel.plugins.activateAll();
    const list = kernel.plugins.listPlugins();
    expect(list).toHaveLength(12);
    for (const info of list) {
      expect(info.status, `Plugin ${info.manifest.id} failed: ${info.error ?? ''}`).toBe('active');
    }

    // Plane A default shell & Plane D CM6 editor registered cleanly
    expect(kernel.shellHost.getActiveShell()?.shell.id).toBe('builtin.workbench-shell');
    expect(kernel.views.getDefaultProvider('readme.md')?.id).toBe('builtin.editor-cm6');

    // All 18 theme presets (6 palettes × 3 modes) loaded
    expect(kernel.styles.getThemePresets()).toHaveLength(18);
    expect(kernel.styles.getActiveThemeId()).toBe('obsidian-indigo.light');

    // Cycle theme mode Light -> Dark -> Eye-Care
    await kernel.commands.execute('theme.cycleMode');
    expect(kernel.styles.getActiveThemeId()).toBe('obsidian-indigo.dark');
    await kernel.commands.execute('theme.cycleMode');
    expect(kernel.styles.getActiveThemeId()).toBe('obsidian-indigo.eyecare');

    // Switch palette preserves current mode
    await kernel.commands.execute('theme.setPalette', 'nordic-teal');
    expect(kernel.styles.getActiveThemeId()).toBe('nordic-teal.eyecare');

    // Bilingual i18n switching
    expect(kernel.i18n.t('sidebar.outline')).toBe('大纲');
    await kernel.commands.execute('i18n.setLocale', 'en-US');
    expect(kernel.i18n.t('sidebar.outline')).toBe('Outline');

    // Settings center aggregates sections across i18n, theme, editor, and session-guard
    expect(kernel.settings.listSections().length).toBeGreaterThanOrEqual(4);

    // Default keybindings have zero accidental conflicts
    expect(kernel.keybindings.findConflicts()).toHaveLength(0);

    // Safe mode keeps essential core builtins running and disables non-essential plugins
    await kernel.plugins.setSafeMode(true);
    expect(kernel.plugins.getPluginInfo('builtin.workbench-shell')?.status).toBe('active');
    expect(kernel.plugins.getPluginInfo('builtin.editor-cm6')?.status).toBe('active');
    expect(kernel.plugins.getPluginInfo('builtin.find-replace')?.status).toBe('disabled');
  });

  it('creates new document directly inside open workspace folder (file.new + sidebar-explorer)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-m2-ws-'));
    tempDirs.push(tmp);
    const vfs = new NodeVfsService({
      appDir: path.join(tmp, 'app'),
      systemUserDataDir: path.join(tmp, 'user'),
    });
    const wsDir = path.join(tmp, 'notes');
    fs.mkdirSync(wsDir, { recursive: true });

    const kernel = createKernel({ vfs });
    for (const mod of ALL_BUILTINS) {
      kernel.plugins.registerPlugin(mod.manifest, mod.plugin);
    }
    await kernel.plugins.activateAll();

    const workspace = kernel.services.get(WorkspaceServiceToken);
    await workspace.setRootDir(wsDir);
    expect(workspace.getRootDir()).toBe(wsDir);

    // Executing file.new when folder is open MUST create file directly inside wsDir
    await kernel.commands.execute('file.new');
    const active = kernel.documents.getActiveDocument();
    expect(active).toBeDefined();
    expect(active?.filePath).toBe(path.join(wsDir, '未命名.md'));
    expect(fs.existsSync(path.join(wsDir, '未命名.md'))).toBe(true);

    vfs.clearAllWatchers();
  });

  it('computes accurate Find & Replace matches for Chinese, case-sensitive, whole-word, and regex', () => {
    const sample = 'Looma 织机 looma Looma2\n测试 Looma 插件';
    expect(
      builtinFindReplace.computeMatches(sample, 'Looma', {
        caseSensitive: false,
        wholeWord: false,
        regex: false,
      }).matches,
    ).toHaveLength(4);

    expect(
      builtinFindReplace.computeMatches(sample, 'Looma', {
        caseSensitive: true,
        wholeWord: true,
        regex: false,
      }).matches,
    ).toHaveLength(2);

    expect(
      builtinFindReplace.computeMatches(sample, 'Looma\\d?', {
        caseSensitive: true,
        wholeWord: false,
        regex: true,
      }).matches,
    ).toHaveLength(3);

    expect(
      builtinFindReplace.computeMatches(sample, '[invalid', {
        caseSensitive: false,
        wholeWord: false,
        regex: true,
      }).error,
    ).not.toBeNull();
  });

  it('regresses sidebar toggle with open folder, zoom commands, plus-key combo, and editorFocus guard', async () => {
    const kernel = createKernel();
    for (const mod of ALL_BUILTINS) {
      kernel.plugins.registerPlugin(mod.manifest, mod.plugin);
    }
    await kernel.plugins.activateAll();

    // Sidebar toggle works cleanly
    expect(kernel.layout.getBlueprint().regions.sidebar?.visible).toBe(true);
    await kernel.commands.execute('view.toggleSidebar');
    expect(kernel.layout.getBlueprint().regions.sidebar?.visible).toBe(false);
    await kernel.commands.execute('view.toggleSidebar');
    expect(kernel.layout.getBlueprint().regions.sidebar?.visible).toBe(true);

    // Zoom commands scale editor font within 11px..36px and reset cleanly
    expect(normalizeCombo('Ctrl++')).toBe('ctrl+=');
    await kernel.commands.execute('view.zoomIn');
    expect(kernel.styles.getToken('--looma-font-size-editor')).toBe('17px');
    await kernel.commands.execute('view.zoomOut');
    expect(kernel.styles.getToken('--looma-font-size-editor')).toBe('16px');
    await kernel.commands.execute('view.zoomReset');
    expect(kernel.styles.getToken('--looma-font-size-editor')).toBe('16px');

    // Formatting keybindings require editorFocus so typing in inputs is never hijacked,
    // while fmt.* commands remain executable from Command Palette whenever editing a doc (Fixes B-02)
    const fmtDoc = kernel.documents.createUntitled('test.md', 'hello');
    kernel.contextKeys.set('editorFocus', false);
    expect(kernel.keybindings.resolveCommandForCombo('Ctrl+B')).toBeUndefined();
    expect(kernel.commands.canExecute('fmt.bold')).toBe(true);
    kernel.contextKeys.set('editorFocus', true);
    expect(kernel.keybindings.resolveCommandForCombo('Ctrl+B')).toBe('fmt.bold');
    kernel.documents.updateViewState(fmtDoc.id, { viewMode: 'reading' });
    expect(kernel.commands.canExecute('fmt.bold')).toBe(false);
  });
});
