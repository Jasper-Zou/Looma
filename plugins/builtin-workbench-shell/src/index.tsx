import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Code2,
  Columns2,
  Command,
  Eye,
  FilePlus,
  FolderOpen,
  Minus,
  Moon,
  PanelLeft,
  Plus,
  Puzzle,
  Search,
  Settings,
  Sparkles,
  Square,
  Sun,
  X,
} from 'lucide-react';
import {
  DesktopBridgeToken,
  PluginManagerToken,
  VfsServiceToken,
  WorkbenchShellToken,
  WorkspaceServiceToken,
  type DocumentRecord,
  type DocumentViewMode,
  type IPlugin,
  type IWorkbenchShell,
  type PluginContext,
  type PluginManifest,
  type ThemeMode,
  type WorkbenchShellProps,
} from '@looma/plugin-sdk';
import {
  DEFAULT_THEME_ID,
  formatShortcutDisplay,
  LOOMA_PALETTES,
  LoomaBrandMark,
  SlotOutlet,
  useLoomaRevision,
} from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.workbench-shell',
  name: '默认极简工作台外壳',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.tsx',
  description: '现代悬浮画布极简默认窗口外壳（优先级 0，可被任何整壳插件替换与熔断回退）',
  author: 'Looma Core',
  capabilities: ['ui.shell', 'ui.slot'],
  essentialInSafeMode: true,
};

function ViewMountContainer({
  ctx,
  doc,
}: {
  readonly ctx: PluginContext;
  readonly doc: DocumentRecord;
}): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  useLoomaRevision((cb) => ctx.views.onDidChange(cb));
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };

  const providers = ctx.views.getProvidersForFile(doc.filePath, doc);
  const activeProvider =
    (doc.activeViewProviderId
      ? providers.find((p) => p.id === doc.activeViewProviderId)
      : undefined) ?? providers[0];

  useEffect(() => {
    const container = hostRef.current;
    if (!container || !activeProvider) return;
    // Isolate each ViewProvider mount in its own DOM node so async React root.unmount()
    // from a previous provider can never wipe a newly mounted provider's DOM.
    const mountNode = document.createElement('div');
    mountNode.className = 'h-full w-full';
    container.appendChild(mountNode);
    const sub = activeProvider.mount({ container: mountNode, doc });
    return () => {
      sub.dispose();
      mountNode.remove();
    };
  }, [activeProvider, doc.id]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {providers.length > 1 && (
        <div
          className="flex items-center gap-1.5 px-5 py-1.5 text-xs"
          style={{
            background: 'var(--looma-bg-canvas)',
            borderBottom: '1px solid var(--looma-border-subtle)',
          }}
        >
          <span style={{ color: 'var(--looma-fg-muted)' }}>{tr('shell.viewLabel', '视角：')}</span>
          {providers.map((p) => {
            const selected = p.id === activeProvider?.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  ctx.documents.updateViewState(doc.id, { activeViewProviderId: p.id })
                }
                className="rounded-md px-2.5 py-1 transition-colors"
                style={{
                  background: selected ? 'var(--looma-accent-soft)' : 'transparent',
                  color: selected ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
                  fontWeight: selected ? 600 : 400,
                }}
              >
                {p.displayName}
              </button>
            );
          })}
        </div>
      )}
      <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden" />
    </div>
  );
}

function WelcomeScreen({ ctx }: { readonly ctx: PluginContext }): React.ReactElement {
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  useLoomaRevision((cb) => ctx.styles.onDidChange(cb));
  useLoomaRevision((cb) => ctx.keybindings.onDidChange(cb));

  const activeThemeId = ctx.styles.getActiveThemeId() ?? DEFAULT_THEME_ID;
  const activePreset = ctx.styles.getThemePresets().find((p) => p.id === activeThemeId);
  const currentPalette = activePreset?.paletteId ?? 'obsidian-indigo';
  const currentMode: ThemeMode = activePreset?.mode ?? 'light';
  const comboOf = (cmdId: string): string =>
    formatShortcutDisplay(ctx.keybindings.getEffectiveCombo(cmdId));

  const actions = [
    {
      label: ctx.i18n.t('file.new'),
      desc: ctx.i18n.t('welcome.newDesc'),
      shortcut: comboOf('file.new'),
      icon: <FilePlus size={18} strokeWidth={1.7} />,
      cmd: 'file.new',
    },
    {
      label: ctx.i18n.t('file.open'),
      desc: ctx.i18n.t('welcome.openDesc'),
      shortcut: comboOf('file.open'),
      icon: <FolderOpen size={18} strokeWidth={1.7} />,
      cmd: 'file.open',
    },
    {
      label: ctx.i18n.t('file.openFolder'),
      desc: ctx.i18n.t('welcome.folderDesc'),
      shortcut: comboOf('workspace.openFolder'),
      icon: <PanelLeft size={18} strokeWidth={1.7} />,
      cmd: 'workspace.openFolder',
    },
    {
      label: ctx.i18n.t('cmd.palette'),
      desc: ctx.i18n.t('welcome.paletteDesc'),
      shortcut: comboOf('palette.openCommands'),
      icon: <Command size={18} strokeWidth={1.7} />,
      cmd: 'palette.openCommands',
    },
  ];

  const modeTabs: Array<{ mode: ThemeMode; label: string; icon: React.ReactNode }> = [
    { mode: 'light', label: ctx.i18n.t('theme.light'), icon: <Sun size={13} /> },
    { mode: 'dark', label: ctx.i18n.t('theme.dark'), icon: <Moon size={13} /> },
    { mode: 'eyecare', label: ctx.i18n.t('theme.eyecare'), icon: <Sparkles size={13} /> },
  ];

  return (
    <div
      className="looma-welcome-aura flex h-full w-full flex-col items-center justify-center overflow-y-auto px-8 py-10"
      data-looma-welcome="true"
    >
      <div className="flex w-full max-w-xl flex-col items-center text-center">
        {/* Elevated modern brand squircle */}
        <div
          className="mb-5 flex h-18 w-18 items-center justify-center rounded-2xl shadow-md"
          style={{
            background: 'var(--looma-bg-elevated)',
            border: '1px solid var(--looma-border-subtle)',
          }}
        >
          <LoomaBrandMark size={42} />
        </div>

        <h1
          className="text-3xl font-bold tracking-tight"
          style={{ color: 'var(--looma-fg-primary)', letterSpacing: '-0.03em' }}
        >
          Looma
        </h1>
        <p
          className="mt-2.5 text-sm leading-relaxed"
          style={{ color: 'var(--looma-fg-secondary)' }}
        >
          {ctx.i18n.t('app.tagline')}
        </p>

        {/* 2x2 Modern Elevated Action Cards */}
        <div className="mt-8 grid w-full grid-cols-2 gap-3">
          {actions.map((a) => (
            <button
              key={a.cmd}
              type="button"
              onClick={() => void ctx.commands.execute(a.cmd)}
              className="group flex flex-col gap-2 rounded-xl p-4 text-left transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md"
              style={{
                background: 'var(--looma-bg-elevated)',
                border: '1px solid var(--looma-border-subtle)',
                borderRadius: 'var(--looma-radius-lg, 14px)',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = 'var(--looma-accent)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'var(--looma-border-subtle)';
              }}
            >
              <div className="flex items-center justify-between">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg"
                  style={{
                    background: 'var(--looma-accent-soft)',
                    color: 'var(--looma-accent)',
                  }}
                >
                  {a.icon}
                </span>
                {a.shortcut && (
                  <kbd
                    className="rounded-md px-2 py-0.5 font-mono text-xs"
                    style={{
                      background: 'var(--looma-bg-sidebar)',
                      color: 'var(--looma-fg-muted)',
                    }}
                  >
                    {a.shortcut}
                  </kbd>
                )}
              </div>
              <div className="mt-0.5">
                <div className="text-sm font-semibold" style={{ color: 'var(--looma-fg-primary)' }}>
                  {a.label}
                </div>
                <div className="mt-0.5 text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
                  {a.desc}
                </div>
              </div>
            </button>
          ))}
        </div>

        {/* Modern Quick Theme & Palette Studio Strip (auto-includes third-party themes) */}
        {(() => {
          const allPresets = ctx.styles.getThemePresets();
          const groups = new Map<
            string,
            { id: string; title: string; accent: string; presets: typeof allPresets }
          >();
          for (const preset of allPresets) {
            const gKey = preset.paletteId ?? preset.id;
            const existing = groups.get(gKey);
            if (existing) {
              (existing.presets as Array<(typeof allPresets)[number]>).push(preset);
              continue;
            }
            const builtinMeta = LOOMA_PALETTES.find((pal) => pal.id === gKey);
            groups.set(gKey, {
              id: gKey,
              title: builtinMeta ? `${builtinMeta.nameZh} (${builtinMeta.name})` : preset.name,
              accent: builtinMeta?.previewAccent ?? preset.tokens['--looma-accent'] ?? '#5E6AD2',
              presets: [preset],
            });
          }
          const activeGroup = activePreset?.paletteId ?? activePreset?.id ?? currentPalette;
          return (
            <div
              className="mt-8 flex flex-wrap items-center justify-center gap-4 rounded-full px-4 py-2"
              style={{
                background: 'var(--looma-bg-elevated)',
                border: '1px solid var(--looma-border-subtle)',
              }}
            >
              <div className="flex items-center gap-2">
                {Array.from(groups.values()).map((group) => {
                  const selected = group.id === activeGroup;
                  const targetPreset =
                    group.presets.find((p) => p.mode === currentMode) ?? group.presets[0];
                  return (
                    <button
                      key={group.id}
                      type="button"
                      title={group.title}
                      onClick={() => {
                        if (targetPreset) ctx.styles.setActiveTheme(targetPreset.id);
                      }}
                      className="h-4 w-4 rounded-full transition-transform hover:scale-125"
                      style={{
                        background: group.accent,
                        boxShadow: selected
                          ? '0 0 0 2px var(--looma-bg-elevated), 0 0 0 4px var(--looma-accent)'
                          : 'inset 0 0 0 1px rgba(128,128,128,0.28)',
                      }}
                    />
                  );
                })}
              </div>

              <div className="h-4 w-px" style={{ background: 'var(--looma-border-subtle)' }} />

              <div className="flex items-center gap-1">
                {modeTabs.map((t) => {
                  const selected = t.mode === currentMode;
                  return (
                    <button
                      key={t.mode}
                      type="button"
                      onClick={() => {
                        const curGrp = groups.get(activeGroup);
                        const match = curGrp?.presets.find((p) => p.mode === t.mode);
                        if (match) ctx.styles.setActiveTheme(match.id);
                        else ctx.styles.setActiveTheme(`${currentPalette}.${t.mode}`);
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors"
                      style={{
                        background: selected ? 'var(--looma-accent-soft)' : 'transparent',
                        color: selected ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
                      }}
                    >
                      {t.icon}
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}

function StatusbarDocMetrics({ ctx }: { readonly ctx: PluginContext }): React.ReactElement | null {
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  const compute = (): { words: number; lines: number; eol: string } | null => {
    const d = ctx.documents.getActiveDocument();
    if (!d) return null;
    const cjk = d.content.match(/[\u4e00-\u9fa5]/g)?.length ?? 0;
    const words =
      cjk +
      d.content
        .replace(/[\u4e00-\u9fa5]/g, ' ')
        .split(/\s+/)
        .filter(Boolean).length;
    let lines = 1;
    for (let i = 0; i < d.content.length; i++) {
      if (d.content.charCodeAt(i) === 10) lines++;
    }
    return { words, lines, eol: d.eol };
  };

  const [metrics, setMetrics] = useState(compute);
  useEffect(() => {
    let lastDocId = ctx.documents.getActiveDocument()?.id ?? null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sub = ctx.documents.onDidChange(() => {
      const nextId = ctx.documents.getActiveDocument()?.id ?? null;
      // Switching/closing documents updates immediately; typing inside same doc debounces 150ms (Perf-7)
      if (nextId !== lastDocId) {
        lastDocId = nextId;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        setMetrics(compute());
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        setMetrics(compute());
      }, 150);
    });
    return () => {
      sub.dispose();
      if (timer) clearTimeout(timer);
    };
  }, [ctx]);

  if (!metrics) return null;
  return (
    <>
      <span>
        {metrics.words} {ctx.i18n.t('status.words')}
      </span>
      <span>
        {metrics.lines} {ctx.i18n.t('status.lines')}
      </span>
      <span className="font-mono">{metrics.eol}</span>
    </>
  );
}

function DefaultWorkbenchShellView({
  ctx,
  props,
}: {
  readonly ctx: PluginContext;
  readonly props: WorkbenchShellProps;
}): React.ReactElement {
  // Selective document metadata subscription: typing text does NOT re-render the shell or its 10 SlotOutlets! (Perf-7)
  const getDocHeaderSig = (): string => {
    const d = ctx.documents.getActiveDocument();
    return d
      ? `${d.id}|${d.name}|${d.dirty ? 1 : 0}|${d.viewMode}|${d.activeViewProviderId ?? ''}`
      : '';
  };
  const [, setDocHeaderSig] = useState(getDocHeaderSig);
  useEffect(() => {
    let prev = getDocHeaderSig();
    const sub = ctx.documents.onDidChange(() => {
      const next = getDocHeaderSig();
      if (next !== prev) {
        prev = next;
        setDocHeaderSig(next);
      }
    });
    return () => sub.dispose();
  }, [ctx]);

  useLoomaRevision((cb) => props.layout.onDidChange(cb));
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  useLoomaRevision((cb) => ctx.styles.onDidChange(cb));
  useLoomaRevision((cb) => ctx.keybindings.onDidChange(cb));

  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };
  const tipWithKey = (cmdId: string, key: string, fallback: string): string => {
    const label = tr(key, fallback);
    const combo = formatShortcutDisplay(ctx.keybindings.getEffectiveCombo(cmdId));
    return combo ? `${label} (${combo})` : label;
  };

  const workspace = props.services.tryGet(WorkspaceServiceToken);
  useLoomaRevision(
    (cb) => (workspace ? workspace.onDidChange(cb) : { dispose: () => {} }),
    workspace,
  );

  const desktop = props.services.tryGet(DesktopBridgeToken);
  const vfs = props.services.tryGet(VfsServiceToken);
  const pluginManager = props.services.tryGet(PluginManagerToken);
  useLoomaRevision(
    (cb) => (pluginManager ? pluginManager.onDidChange(cb) : { dispose: () => {} }),
    pluginManager,
  );

  const [isMaximized, setIsMaximized] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    void desktop.isWindowMaximized().then(setIsMaximized);
    const sub = desktop.onMaximizeChange(setIsMaximized);
    return () => sub.dispose();
  }, [desktop]);

  const blueprint = props.layout.getBlueprint();
  const activeDoc = ctx.documents.getActiveDocument();

  // Always honor explicit user toggle for sidebar visibility (opening a folder sets visible=true)
  const showSidebar = blueprint.regions.sidebar?.visible ?? true;
  const sidebarWidth = Math.round(blueprint.regions.sidebar?.size ?? 272);
  const rightbarVisible = blueprint.regions.rightbar?.visible ?? false;
  const rightbarWidth = Math.round(blueprint.regions.rightbar?.size ?? 288);

  // Pixel-rounded sidebar drag resizer (MarkPad Invariant #12)
  const startSidebarDrag = (e: React.MouseEvent): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent): void => {
      const nextW = Math.round(Math.max(200, Math.min(480, startW + (ev.clientX - startX))));
      props.layout.updateRegion('sidebar', { size: nextW });
    };
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const viewModes: ReadonlyArray<{
    readonly mode: DocumentViewMode;
    readonly label: string;
    readonly icon: React.ReactNode;
  }> = [
    { mode: 'live', label: ctx.i18n.t('view.live'), icon: <Eye size={14} /> },
    { mode: 'split', label: ctx.i18n.t('view.split'), icon: <Columns2 size={14} /> },
    { mode: 'source', label: ctx.i18n.t('view.source'), icon: <Code2 size={14} /> },
    { mode: 'reading', label: ctx.i18n.t('view.reading'), icon: <BookOpen size={14} /> },
  ];

  const isMac = desktop?.platform === 'darwin';
  const activePluginsCount = pluginManager
    ? pluginManager.listPlugins().filter((p) => p.status === 'active').length
    : 0;
  const portable = vfs?.getPortableInfo();
  const editorFontPx = ctx.styles.getToken('--looma-font-size-editor') ?? '16px';

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ background: 'var(--looma-bg-sidebar)' }}
      data-looma-shell="default"
    >
      {/* Modern Unified Frameless Titlebar */}
      <header
        className="looma-drag flex shrink-0 items-center justify-between px-3"
        style={{
          height: 'var(--looma-titlebar-height, 44px)',
          background: 'var(--looma-bg-titlebar)',
          paddingLeft: isMac ? '78px' : '12px',
        }}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement | null)?.closest('.looma-no-drag, button, input, a')) return;
          void desktop?.toggleMaximizeWindow();
        }}
      >
        {/* Left: Brand Lockup + Primary Controls */}
        <div className="looma-no-drag flex items-center gap-1">
          <div className="mr-2 flex items-center gap-2 pl-0.5">
            <span
              className="flex h-6 w-6 items-center justify-center rounded-lg"
              style={{
                background: 'var(--looma-bg-elevated)',
                border: '1px solid var(--looma-border-subtle)',
              }}
            >
              <LoomaBrandMark size={16} />
            </span>
            <span
              className="text-sm font-semibold tracking-tight"
              style={{ color: 'var(--looma-fg-primary)' }}
            >
              Looma
            </span>
          </div>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('view.toggleSidebar')}
            title={tipWithKey('view.toggleSidebar', 'shell.toggleSidebar', '显示/隐藏左侧栏')}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: showSidebar ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)' }}
          >
            <PanelLeft size={16} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('file.new')}
            title={tipWithKey('file.new', 'file.new', '新建文档')}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <FilePlus size={16} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('workspace.openFolder')}
            title={tipWithKey('workspace.openFolder', 'file.openFolder', '打开文件夹')}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <FolderOpen size={16} strokeWidth={1.7} />
          </button>

          <SlotOutlet
            slots={props.slots}
            slot="titlebar.left"
            ctx={ctx}
            className="flex items-center gap-1"
          />
        </div>

        {/* Center: Modern Document Pill OR Quick Search Trigger */}
        <div className="looma-no-drag flex min-w-0 items-center gap-2 px-3">
          {activeDoc ? (
            <button
              type="button"
              onClick={() => void ctx.commands.execute('palette.quickOpen')}
              title={tipWithKey('palette.quickOpen', 'shell.quickSwitchDoc', '点击快速切换文档')}
              className="flex max-w-xs items-center gap-2 rounded-full px-3.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--looma-bg-hover)]"
              style={{
                background: 'var(--looma-bg-elevated)',
                border: '1px solid var(--looma-border-subtle)',
                color: 'var(--looma-fg-primary)',
              }}
            >
              <span className="truncate">{activeDoc.name}</span>
              {activeDoc.dirty && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: 'var(--looma-accent)' }}
                  title={tr('shell.unsavedChanges', '有未保存修改')}
                />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void ctx.commands.execute('palette.openCommands')}
              className="flex items-center gap-2 rounded-full px-4 py-1 text-xs transition-colors hover:bg-[var(--looma-bg-elevated)]"
              style={{
                background: 'color-mix(in srgb, var(--looma-bg-elevated) 70%, transparent)',
                border: '1px solid var(--looma-border-subtle)',
                color: 'var(--looma-fg-muted)',
              }}
            >
              <Search size={13} />
              <span>{workspace?.getRootName() ?? ctx.i18n.t('topbar.searchHint')}</span>
              {ctx.keybindings.getEffectiveCombo('palette.openCommands') && (
                <kbd className="ml-1 font-mono text-[11px] opacity-70">
                  {formatShortcutDisplay(ctx.keybindings.getEffectiveCombo('palette.openCommands'))}
                </kbd>
              )}
            </button>
          )}
          <SlotOutlet
            slots={props.slots}
            slot="titlebar.center"
            ctx={ctx}
            className="flex items-center gap-1"
          />
        </div>

        {/* Right: Elevated Segmented Mode Switcher + Plugin Slots + Settings + Window Controls */}
        <div className="looma-no-drag flex items-center gap-1">
          {activeDoc && (
            <div
              className="mr-1.5 flex items-center rounded-lg p-0.5"
              style={{
                background: 'var(--looma-bg-canvas)',
                border: '1px solid var(--looma-border-subtle)',
              }}
            >
              {viewModes.map((vm) => {
                const isActive = activeDoc.viewMode === vm.mode;
                return (
                  <button
                    key={vm.mode}
                    type="button"
                    onClick={() =>
                      ctx.documents.updateViewState(activeDoc.id, { viewMode: vm.mode })
                    }
                    title={vm.label}
                    className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all"
                    style={{
                      background: isActive ? 'var(--looma-bg-elevated)' : 'transparent',
                      color: isActive ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
                      boxShadow: isActive ? '0 1px 3px rgba(0, 0, 0, 0.08)' : 'none',
                    }}
                  >
                    {vm.icon}
                    <span className="hidden xl:inline">{vm.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <SlotOutlet
            slots={props.slots}
            slot="titlebar.right"
            ctx={ctx}
            className="flex items-center gap-1"
          />

          <button
            type="button"
            onClick={() => void ctx.commands.execute('palette.openCommands')}
            title={tipWithKey('palette.openCommands', 'cmd.palette', '命令面板')}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Command size={16} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('plugins.openManager')}
            title={tipWithKey('plugins.openManager', 'plugins.title', '插件管理中心')}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Puzzle size={16} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('settings.open')}
            title={tipWithKey('settings.open', 'settings.title', '设置中心')}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Settings size={16} strokeWidth={1.7} />
          </button>

          {!isMac && desktop && (
            <div
              className="ml-1 flex items-center gap-0.5 pl-1.5"
              style={{ borderLeft: '1px solid var(--looma-border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => void desktop.minimizeWindow()}
                title={tr('shell.winMinimize', '最小化')}
                className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                onClick={() => void desktop.toggleMaximizeWindow()}
                title={
                  isMaximized ? tr('shell.winRestore', '还原') : tr('shell.winMaximize', '最大化')
                }
                className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <Square size={12} />
              </button>
              <button
                type="button"
                onClick={() => void desktop.closeWindow()}
                title={tr('shell.winClose', '关闭')}
                className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[#DC2626] hover:text-white"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <X size={15} />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Body: Calm Ambient Sidebar + Floating Rounded Main Canvas Card */}
      <div className="flex min-h-0 flex-1 overflow-hidden px-2 pb-1">
        {showSidebar && (
          <>
            <aside
              className="flex shrink-0 flex-col overflow-hidden pr-1"
              style={{ width: `${sidebarWidth}px` }}
              data-looma-region="sidebar"
            >
              <SlotOutlet
                slots={props.slots}
                slot="sidebar.section"
                ctx={ctx}
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
              />
              <SlotOutlet
                slots={props.slots}
                slot="sidebar.footer"
                ctx={ctx}
                className="shrink-0"
              />
            </aside>
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={startSidebarDrag}
              className="group flex w-2 shrink-0 cursor-col-resize items-center justify-center"
            >
              <div className="h-10 w-0.5 rounded-full bg-transparent transition-colors group-hover:bg-[var(--looma-accent)]" />
            </div>
          </>
        )}

        {/* Elevated Rounded Modern Canvas Surface */}
        <main className="looma-canvas-card relative flex min-w-0 flex-1 flex-col overflow-hidden">
          {pluginManager?.isSafeMode() && (
            <div
              className="flex items-center justify-between px-5 py-2 text-xs"
              style={{
                background: 'rgba(217, 119, 6, 0.14)',
                borderBottom: '1px solid rgba(217, 119, 6, 0.35)',
                color: 'var(--looma-warning, #D97706)',
              }}
              data-looma-safemode-banner="true"
            >
              <span>
                {tr('shell.safeModeBanner', '安全模式已开启：所有外部与可选插件均已临时禁用。')}
              </span>
              <button
                type="button"
                onClick={() => void pluginManager.setSafeMode(false)}
                className="rounded px-2.5 py-0.5 font-medium underline"
              >
                {tr('plugins.exitSafeMode', '退出安全模式')}
              </button>
            </div>
          )}

          <SlotOutlet slots={props.slots} slot="main.banner" ctx={ctx} className="shrink-0" />
          <SlotOutlet slots={props.slots} slot="main.toolbar" ctx={ctx} className="shrink-0" />

          {activeDoc ? (
            <ViewMountContainer ctx={ctx} doc={activeDoc} />
          ) : (
            <WelcomeScreen ctx={ctx} />
          )}
        </main>

        {rightbarVisible && (
          <aside
            className="ml-2 flex shrink-0 flex-col overflow-hidden rounded-xl"
            style={{
              width: `${rightbarWidth}px`,
              background: 'var(--looma-bg-elevated)',
              border: '1px solid var(--looma-border-subtle)',
            }}
          >
            <SlotOutlet
              slots={props.slots}
              slot="rightbar.panel"
              ctx={ctx}
              className="flex min-h-0 flex-1 flex-col overflow-auto"
            />
          </aside>
        )}
      </div>

      {/* Ultra-Clean Ambient Bottom Statusbar */}
      <footer
        className="flex shrink-0 items-center justify-between px-4 text-xs"
        style={{
          height: 'var(--looma-statusbar-height, 28px)',
          background: 'var(--looma-bg-statusbar)',
          color: 'var(--looma-fg-muted)',
        }}
      >
        <div className="flex items-center gap-3">
          {portable && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: portable.isPortable ? '#16A34A' : 'var(--looma-accent)' }}
              />
              {portable.isPortable ? ctx.i18n.t('status.portable') : ctx.i18n.t('status.installed')}
            </span>
          )}
          <button
            type="button"
            onClick={() => void ctx.commands.execute('plugins.openManager')}
            className="rounded px-1.5 py-0.5 transition-colors hover:bg-[var(--looma-bg-hover)] hover:text-[var(--looma-fg-primary)]"
          >
            {ctx.i18n.t('status.plugins')} {activePluginsCount}
          </button>
          <SlotOutlet
            slots={props.slots}
            slot="statusbar.left"
            ctx={ctx}
            className="flex items-center gap-3"
          />
        </div>

        <div className="flex items-center gap-3">
          <SlotOutlet
            slots={props.slots}
            slot="statusbar.right"
            ctx={ctx}
            className="flex items-center gap-3"
          />

          {/* Quick Font Size Zoom Pill */}
          <div className="flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-[var(--looma-bg-hover)]">
            <button
              type="button"
              title={tipWithKey('view.zoomOut', 'cmd.view.zoomOut', '缩小正文字号')}
              onClick={() => void ctx.commands.execute('view.zoomOut')}
              className="rounded p-0.5 hover:text-[var(--looma-fg-primary)]"
            >
              <Minus size={11} />
            </button>
            <button
              type="button"
              title={tipWithKey('view.zoomReset', 'cmd.view.zoomReset', '重置正文字号')}
              onClick={() => void ctx.commands.execute('view.zoomReset')}
              className="min-w-[34px] text-center font-mono text-[11px] hover:text-[var(--looma-fg-primary)]"
            >
              {editorFontPx}
            </button>
            <button
              type="button"
              title={tipWithKey('view.zoomIn', 'cmd.view.zoomIn', '放大正文字号')}
              onClick={() => void ctx.commands.execute('view.zoomIn')}
              className="rounded p-0.5 hover:text-[var(--looma-fg-primary)]"
            >
              <Plus size={11} />
            </button>
          </div>

          <StatusbarDocMetrics ctx={ctx} />
        </div>
      </footer>
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    // Pure UI Shell plugin: all headless document commands (file.new/open/save/close/reload,
    // unsaved close prompt, devtools & input context menu) live in `builtin.document-commands`.
    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'view.toggleSidebar',
          title: '显示 / 隐藏左侧栏',
          category: '视图',
          defaultKeybinding: 'CmdOrCtrl+Shift+L',
          allowExternalDeepLink: true,
        },
        () => {
          const bp = ctx.layout.getBlueprint();
          const cur = bp.regions.sidebar?.visible ?? true;
          ctx.layout.updateRegion('sidebar', { visible: !cur });
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('view.toggleSidebar', 'CmdOrCtrl+Shift+L', {
        pluginId: manifest.id,
      }),
    );

    const shell: IWorkbenchShell = {
      id: 'builtin.workbench-shell',
      displayName: 'Looma 默认工作台',
      description: '现代悬浮画布极简默认外壳，内置无边框标题栏与静默稳定分区侧栏',
      render: (props: WorkbenchShellProps) => <DefaultWorkbenchShellView ctx={ctx} props={props} />,
    };

    ctx.subscriptions.add(
      ctx.services.register(WorkbenchShellToken, shell, {
        pluginId: manifest.id,
        priority: 0,
      }),
    );
  },
};
