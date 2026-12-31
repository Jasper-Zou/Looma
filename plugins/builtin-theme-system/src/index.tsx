import React from 'react';
import { Moon, Sparkles, Sun } from 'lucide-react';
import type {
  Disposable,
  IPlugin,
  PluginContext,
  PluginManifest,
  StyleTokenMap,
  StyleTokenName,
  ThemeMode,
} from '@looma/plugin-sdk';
import {
  BUILTIN_THEME_PRESETS,
  DEFAULT_THEME_ID,
  LOOMA_PALETTES,
  useLoomaRevision,
} from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.theme-system',
  name: '多色系主题与像素级外观引擎',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.tsx',
  description:
    '内置 6 大色系 × 3 明暗模式（18 套主题），支持超宽字号/面板像素级实时微调与自定义 CSS',
  author: 'Looma Core',
  capabilities: ['style.tokens', 'ui.slot'],
  essentialInSafeMode: true,
};

function formatThemeDisplayName(
  preset:
    | {
        readonly id: string;
        readonly name: string;
        readonly paletteId?: string;
        readonly mode?: ThemeMode;
      }
    | undefined,
  fallbackId: string,
  isEn: boolean,
): string {
  if (!preset) return fallbackId;
  const builtinPal = LOOMA_PALETTES.find((pal) => pal.id === preset.paletteId);
  if (builtinPal && preset.mode && preset.id === `${builtinPal.id}.${preset.mode}`) {
    const modeLabel = isEn
      ? preset.mode === 'light'
        ? 'Light'
        : preset.mode === 'dark'
          ? 'Dark'
          : 'Eye-Care'
      : preset.mode === 'light'
        ? '浅色 Light'
        : preset.mode === 'dark'
          ? '深色 Dark'
          : '护眼 Eye-Care';
    return `${isEn ? builtinPal.name : builtinPal.nameZh} · ${modeLabel}`;
  }
  return preset.name;
}

function ThemeQuickToggle({ ctx }: { readonly ctx: PluginContext }): React.ReactElement {
  useLoomaRevision((cb) => ctx.styles.onDidChange(cb));
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  const activeId = ctx.styles.getActiveThemeId() ?? DEFAULT_THEME_ID;
  const preset = ctx.styles.getThemePresets().find((p) => p.id === activeId);
  const mode: ThemeMode = preset?.mode ?? 'light';
  const isEn = ctx.i18n.getLocale().startsWith('en');
  const displayName = formatThemeDisplayName(preset, activeId, isEn);

  return (
    <button
      type="button"
      onClick={() => void ctx.commands.execute('theme.cycleMode')}
      title={
        isEn ? `Cycle theme mode (Current: ${displayName})` : `切换明暗主题（当前：${displayName}）`
      }
      className="looma-no-drag flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
      style={{ color: 'var(--looma-fg-secondary)' }}
    >
      {mode === 'dark' ? (
        <Moon size={16} strokeWidth={1.7} />
      ) : mode === 'eyecare' ? (
        <Sparkles size={16} strokeWidth={1.7} />
      ) : (
        <Sun size={16} strokeWidth={1.7} />
      )}
    </button>
  );
}

function parsePx(raw: string | undefined, fallback: number): number {
  const n = raw ? parseFloat(raw) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    // Register all 18 curated presets (6 palettes × 3 modes)
    for (const preset of BUILTIN_THEME_PRESETS) {
      ctx.subscriptions.add(ctx.styles.registerThemePreset(preset, manifest.id));
    }

    const savedTheme = ctx.config.get<string>('activeThemeId', DEFAULT_THEME_ID);
    // B-04: If savedTheme belongs to an external plugin loaded asynchronously later, keep it
    // pending instead of clobbering `config.activeThemeId` with the default built-in theme!
    let pendingExternalThemeId: string | null = null;
    if (savedTheme && !ctx.styles.setActiveTheme(savedTheme)) {
      pendingExternalThemeId = savedTheme;
      ctx.styles.setActiveTheme(DEFAULT_THEME_ID);
    }

    const savedOverrides = ctx.config.get<StyleTokenMap>('userOverrides');
    if (savedOverrides && typeof savedOverrides === 'object') {
      ctx.styles.setUserOverrides(savedOverrides);
    }

    let customCssDisposable: Disposable | null = null;
    const applyCustomCss = (css: string): void => {
      customCssDisposable?.dispose();
      customCssDisposable = null;
      if (css.trim()) {
        customCssDisposable = ctx.styles.registerScopedCss(
          'user-custom-css',
          css,
          manifest.id,
          'custom-css',
        );
      }
    };
    applyCustomCss(ctx.config.get<string>('customCss', '') ?? '');
    ctx.subscriptions.add({ dispose: () => customCssDisposable?.dispose() });

    ctx.subscriptions.add(
      ctx.styles.onDidChange(() => {
        if (pendingExternalThemeId) {
          const found = ctx.styles.getThemePresets().some((p) => p.id === pendingExternalThemeId);
          if (found) {
            const target = pendingExternalThemeId;
            pendingExternalThemeId = null;
            ctx.styles.setActiveTheme(target);
            return;
          }
        }
        const curTheme = ctx.styles.getActiveThemeId();
        if (curTheme && curTheme !== ctx.config.get<string>('activeThemeId')) {
          // Do not overwrite pending external theme choice while fallback default is temporarily active
          if (!(pendingExternalThemeId && curTheme === DEFAULT_THEME_ID)) {
            pendingExternalThemeId = null;
            ctx.config.set('activeThemeId', curTheme);
          }
        }
        ctx.config.set('userOverrides', ctx.styles.getUserOverrides());
      }),
    );

    const adjustEditorFontSize = (delta: number | 'reset'): void => {
      const isEn = ctx.i18n.getLocale().startsWith('en');
      if (delta === 'reset') {
        ctx.styles.setUserOverride('--looma-font-size-editor', null);
        ctx.notifications.notify(
          'info',
          isEn ? 'Editor font size reset to default (16px)' : '正文字号已恢复默认 (16px)',
        );
        return;
      }
      const cur = parsePx(ctx.styles.getToken('--looma-font-size-editor'), 16);
      const next = Math.max(11, Math.min(36, Math.round(cur + delta)));
      ctx.styles.setUserOverride('--looma-font-size-editor', `${next}px`);
    };

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'theme.set',
          title: '切换指定主题预设',
          category: '外观',
          allowExternalDeepLink: true,
          hiddenInPalette: true,
        },
        (themeArg?: unknown) => {
          const targetId =
            typeof themeArg === 'string'
              ? themeArg
              : typeof themeArg === 'object' && themeArg && 'id' in themeArg
                ? String((themeArg as { id: unknown }).id)
                : DEFAULT_THEME_ID;
          if (ctx.styles.setActiveTheme(targetId)) {
            const isEn = ctx.i18n.getLocale().startsWith('en');
            const p = ctx.styles.getThemePresets().find((item) => item.id === targetId);
            const label = formatThemeDisplayName(p, targetId, isEn);
            ctx.notifications.notify(
              'info',
              isEn ? `Switched theme: ${label}` : `已切换主题：${label}`,
            );
          }
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'theme.cycleMode',
          title: '切换浅色 / 深色 / 护眼模式',
          category: '外观',
          allowExternalDeepLink: true,
        },
        () => {
          const curId = ctx.styles.getActiveThemeId() ?? DEFAULT_THEME_ID;
          const cur = ctx.styles.getThemePresets().find((p) => p.id === curId);
          const paletteId = cur?.paletteId ?? 'obsidian-indigo';
          const order: ThemeMode[] = ['light', 'dark', 'eyecare'];
          const nextMode = order[(order.indexOf(cur?.mode ?? 'light') + 1) % order.length]!;
          const nextId = `${paletteId}.${nextMode}`;
          if (ctx.styles.setActiveTheme(nextId)) {
            const isEn = ctx.i18n.getLocale().startsWith('en');
            const p = ctx.styles.getThemePresets().find((item) => item.id === nextId);
            const label = formatThemeDisplayName(p, nextId, isEn);
            ctx.notifications.notify('info', isEn ? `Switched to ${label}` : `已切换至 ${label}`);
          }
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'theme.setPalette',
          title: '切换配色色系（6 套精选）',
          category: '外观',
          allowExternalDeepLink: true,
          hiddenInPalette: true,
        },
        (paletteIdArg?: unknown) => {
          const paletteId = typeof paletteIdArg === 'string' ? paletteIdArg : 'obsidian-indigo';
          const cur = ctx.styles
            .getThemePresets()
            .find((p) => p.id === ctx.styles.getActiveThemeId());
          const mode = cur?.mode ?? 'light';
          ctx.styles.setActiveTheme(`${paletteId}.${mode}`);
        },
        manifest.id,
      ),
    );

    // Quick keyboard zoom commands for editor typography
    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'view.zoomIn',
          title: '放大正文字号',
          category: '外观',
          defaultKeybinding: 'CmdOrCtrl+=',
        },
        () => adjustEditorFontSize(1),
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('view.zoomIn', 'CmdOrCtrl+=', { pluginId: manifest.id }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'view.zoomOut',
          title: '缩小正文字号',
          category: '外观',
          defaultKeybinding: 'CmdOrCtrl+-',
        },
        () => adjustEditorFontSize(-1),
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('view.zoomOut', 'CmdOrCtrl+-', { pluginId: manifest.id }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'view.zoomReset',
          title: '重置正文字号',
          category: '外观',
          defaultKeybinding: 'CmdOrCtrl+0',
        },
        () => adjustEditorFontSize('reset'),
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('view.zoomReset', 'CmdOrCtrl+0', { pluginId: manifest.id }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'theme.resetAppearance', title: '重置所有外观与排版微调', category: '外观' },
        () => {
          ctx.styles.resetUserOverrides();
          ctx.settings.setValue(manifest.id, 'customCss', '');
          applyCustomCss('');
          const isEn = ctx.i18n.getLocale().startsWith('en');
          ctx.notifications.notify(
            'success',
            isEn
              ? 'Restored default theme appearance and typography'
              : '已恢复主题默认外观与排版参数',
          );
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.slots.register({
        id: 'theme.titlebar.toggle',
        slot: 'titlebar.right',
        pluginId: manifest.id,
        order: 10,
        render: () => <ThemeQuickToggle ctx={ctx} />,
      }),
    );

    // F2: Wide-range visual typography, color & panel geometry customizer
    ctx.subscriptions.add(
      ctx.settings.registerSection({
        id: 'section.appearance',
        pluginId: manifest.id,
        title: '外观与排版微调',
        order: 10,
        fields: [
          {
            key: 'activeThemeId',
            label: '主题色系与明暗模式（6 色系 × 3 模式）',
            description: '内置 18 套预设主题，任何第三方插件主题也会自动汇总在此',
            kind: 'select',
            defaultValue: DEFAULT_THEME_ID,
            options: LOOMA_PALETTES.flatMap((pal) => [
              { value: `${pal.id}.light`, label: `${pal.nameZh} · 浅色 Light` },
              { value: `${pal.id}.dark`, label: `${pal.nameZh} · 深色 Dark` },
              { value: `${pal.id}.eyecare`, label: `${pal.nameZh} · 护眼 Eye-Care` },
            ]),
          },
          {
            key: 'token:--looma-font-size-editor',
            label: '正文字号（11px – 36px）',
            description: '也可用 Ctrl+= / Ctrl+- / Ctrl+0 快捷缩放，或直接在右侧输入数字',
            kind: 'range',
            defaultValue: 16,
            min: 11,
            max: 36,
            step: 1,
            unit: 'px',
            styleToken: '--looma-font-size-editor',
          },
          {
            key: 'token:--looma-font-size-ui',
            label: '整体界面字号（11px – 24px）',
            description: '按比例实时缩放侧栏、标题栏、按钮、菜单与弹窗的全部文字与控件',
            kind: 'range',
            defaultValue: 14,
            min: 11,
            max: 24,
            step: 1,
            unit: 'px',
            styleToken: '--looma-font-size-ui',
          },
          {
            key: 'token:--looma-line-height',
            label: '正文行高',
            kind: 'range',
            defaultValue: 1.75,
            min: 1.2,
            max: 2.5,
            step: 0.05,
            unit: '',
            styleToken: '--looma-line-height',
          },
          {
            key: 'token:--looma-editor-max-width',
            label: '正文阅读版心宽度',
            kind: 'range',
            defaultValue: 800,
            min: 520,
            max: 1440,
            step: 20,
            unit: 'px',
            styleToken: '--looma-editor-max-width',
          },
          {
            key: 'token:--looma-heading-scale-h1',
            label: '一级标题（H1）字号倍率',
            kind: 'range',
            defaultValue: 1.9,
            min: 1.2,
            max: 2.8,
            step: 0.05,
            unit: '',
            styleToken: '--looma-heading-scale-h1',
          },
          {
            key: 'token:--looma-radius-lg',
            label: '主画布与弹窗圆角',
            kind: 'range',
            defaultValue: 14,
            min: 0,
            max: 24,
            step: 1,
            unit: 'px',
            styleToken: '--looma-radius-lg',
          },
          {
            key: 'token:--looma-titlebar-height',
            label: '顶部标题栏高度',
            kind: 'range',
            defaultValue: 44,
            min: 34,
            max: 60,
            step: 2,
            unit: 'px',
            styleToken: '--looma-titlebar-height',
          },
          {
            key: 'token:--looma-fg-primary',
            label: '正文文字颜色（覆盖当前主题）',
            kind: 'color',
            defaultValue: '',
            styleToken: '--looma-fg-primary',
          },
          {
            key: 'token:--looma-accent',
            label: '全局强调色（覆盖当前主题）',
            kind: 'color',
            defaultValue: '',
            styleToken: '--looma-accent',
          },
          {
            key: 'token:--looma-bg-canvas',
            label: '主画布背景色（覆盖当前主题）',
            kind: 'color',
            defaultValue: '',
            styleToken: '--looma-bg-canvas',
          },
          {
            key: 'token:--looma-bg-sidebar',
            label: '外框与侧栏背景色（覆盖当前主题）',
            kind: 'color',
            defaultValue: '',
            styleToken: '--looma-bg-sidebar',
          },
          {
            key: 'customCss',
            label: '自定义 CSS（Layer 4 最高优先级）',
            description: '支持任意自定义样式，随时清空立即还原',
            kind: 'string',
            defaultValue: '',
          },
        ],
      }),
    );

    ctx.subscriptions.add(
      ctx.config.onDidChange((key) => {
        if (key === 'activeThemeId') {
          const id = ctx.config.get<string>('activeThemeId');
          if (id) ctx.styles.setActiveTheme(id);
        } else if (key === 'customCss') {
          applyCustomCss(ctx.config.get<string>('customCss', '') ?? '');
        } else if (key.startsWith('token:')) {
          const token = key.slice(6) as StyleTokenName;
          const val = ctx.config.get<string | null>(key);
          ctx.styles.setUserOverride(token, val ?? null);
        }
      }),
    );
  },
};
