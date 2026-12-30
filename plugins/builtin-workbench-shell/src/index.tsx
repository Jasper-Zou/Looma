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
  ModalHostToken,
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
  }, [activeProvider?.id, doc.id]);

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
          <span style={{ color: 'var(--looma-fg-muted)' }}>视角：</span>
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

  const activeThemeId = ctx.styles.getActiveThemeId() ?? DEFAULT_THEME_ID;
  const activePreset = ctx.styles.getThemePresets().find((p) => p.id === activeThemeId);
  const currentPalette = activePreset?.paletteId ?? 'obsidian-indigo';
  const currentMode: ThemeMode = activePreset?.mode ?? 'light';

  const actions = [
    {
      label: ctx.i18n.t('file.new'),
      desc: ctx.i18n.t('welcome.newDesc'),
      shortcut: 'Ctrl+N',
      icon: <FilePlus size={18} strokeWidth={1.7} />,
      cmd: 'file.new',
    },
    {
      label: ctx.i18n.t('file.open'),
      desc: ctx.i18n.t('welcome.openDesc'),
      shortcut: 'Ctrl+O',
      icon: <FolderOpen size={18} strokeWidth={1.7} />,
      cmd: 'file.open',
    },
    {
      label: ctx.i18n.t('file.openFolder'),
      desc: ctx.i18n.t('welcome.folderDesc'),
      shortcut: 'Ctrl+Shift+K',
      icon: <PanelLeft size={18} strokeWidth={1.7} />,
      cmd: 'workspace.openFolder',
    },
    {
      label: ctx.i18n.t('cmd.palette'),
      desc: ctx.i18n.t('welcome.paletteDesc'),
      shortcut: 'Ctrl+Shift+P',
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
                <kbd
                  className="rounded-md px-2 py-0.5 font-mono text-xs"
                  style={{
                    background: 'var(--looma-bg-sidebar)',
                    color: 'var(--looma-fg-muted)',
                  }}
                >
                  {a.shortcut}
                </kbd>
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

        {/* Modern Quick Theme & 6-Palette Studio Strip */}
        <div
          className="mt-8 flex flex-wrap items-center justify-center gap-4 rounded-full px-4 py-2"
          style={{
            background: 'var(--looma-bg-elevated)',
            border: '1px solid var(--looma-border-subtle)',
          }}
        >
          <div className="flex items-center gap-2">
            {LOOMA_PALETTES.map((pal) => {
              const selected = pal.id === currentPalette;
              return (
                <button
                  key={pal.id}
                  type="button"
                  title={`${pal.nameZh} (${pal.name})`}
                  onClick={() => ctx.styles.setActiveTheme(`${pal.id}.${currentMode}`)}
                  className="h-4 w-4 rounded-full transition-transform hover:scale-125"
                  style={{
                    background: pal.previewAccent,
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
                  onClick={() => ctx.styles.setActiveTheme(`${currentPalette}.${t.mode}`)}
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
      </div>
    </div>
  );
}

function DefaultWorkbenchShellView({
  ctx,
  props,
}: {
  readonly ctx: PluginContext;
  readonly props: WorkbenchShellProps;
}): React.ReactElement {
  useLoomaRevision((cb) => ctx.documents.onDidChange(cb));
  useLoomaRevision((cb) => props.layout.onDidChange(cb));
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  useLoomaRevision((cb) => ctx.styles.onDidChange(cb));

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
  const wordCount = activeDoc
    ? (activeDoc.content.match(/[\u4e00-\u9fa5]/g)?.length ?? 0) +
      activeDoc.content
        .replace(/[\u4e00-\u9fa5]/g, ' ')
        .split(/\s+/)
        .filter(Boolean).length
    : 0;
  const lineCount = activeDoc ? activeDoc.content.split('\n').length : 0;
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
            title="显示/隐藏左侧栏 (Ctrl+Shift+L)"
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: showSidebar ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)' }}
          >
            <PanelLeft size={16} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('file.new')}
            title="新建文档 (Ctrl+N)"
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <FilePlus size={16} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('workspace.openFolder')}
            title="打开文件夹 (Ctrl+Shift+K)"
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
              title="点击快速切换文档 (Ctrl+P)"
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
                  title="有未保存修改"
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
              <kbd className="ml-1 font-mono text-[11px] opacity-70">Ctrl+Shift+P</kbd>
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
            title="命令面板 (Ctrl+Shift+P)"
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Command size={16} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('plugins.openManager')}
            title="插件管理中心 (Ctrl+Shift+X)"
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Puzzle size={16} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('settings.open')}
            title="设置中心 (Ctrl+,)"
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
                title="最小化"
                className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                onClick={() => void desktop.toggleMaximizeWindow()}
                title={isMaximized ? '还原' : '最大化'}
                className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <Square size={12} />
              </button>
              <button
                type="button"
                onClick={() => void desktop.closeWindow()}
                title="关闭"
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
            >
              <span>安全模式已开启：所有外部与可选插件均已临时禁用。</span>
              <button
                type="button"
                onClick={() => void pluginManager.setSafeMode(false)}
                className="rounded px-2.5 py-0.5 font-medium underline"
              >
                退出安全模式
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
              title="缩小正文字号 (Ctrl+-)"
              onClick={() => void ctx.commands.execute('view.zoomOut')}
              className="rounded p-0.5 hover:text-[var(--looma-fg-primary)]"
            >
              <Minus size={11} />
            </button>
            <button
              type="button"
              title="重置正文字号 (Ctrl+0)"
              onClick={() => void ctx.commands.execute('view.zoomReset')}
              className="min-w-[34px] text-center font-mono text-[11px] hover:text-[var(--looma-fg-primary)]"
            >
              {editorFontPx}
            </button>
            <button
              type="button"
              title="放大正文字号 (Ctrl+=)"
              onClick={() => void ctx.commands.execute('view.zoomIn')}
              className="rounded p-0.5 hover:text-[var(--looma-fg-primary)]"
            >
              <Plus size={11} />
            </button>
          </div>

          {activeDoc && (
            <>
              <span>
                {wordCount} {ctx.i18n.t('status.words')}
              </span>
              <span>
                {lineCount} {ctx.i18n.t('status.lines')}
              </span>
              <span className="font-mono">{activeDoc.eol}</span>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    const openFileByPath = async (filePath: string): Promise<void> => {
      const vfs = ctx.services.tryGet(VfsServiceToken);
      if (!vfs) return;
      try {
        const payload = await vfs.readFile(filePath);
        const parts = payload.path.split(/[\\/]/);
        const name = parts[parts.length - 1] ?? payload.path;
        ctx.documents.openDocument({
          filePath: payload.path,
          name,
          content: payload.content,
          eol: payload.eol,
          mtime: payload.mtime,
          activate: true,
        });
        vfs.watchFile(payload.path);
      } catch (err) {
        ctx.notifications.notify(
          'error',
          `无法打开文件：${err instanceof Error ? err.message : String(err)}`,
          { detail: filePath },
        );
      }
    };

    const saveDocument = async (docId?: string, forceSaveAs = false): Promise<boolean> => {
      const doc = docId ? ctx.documents.getDocument(docId) : ctx.documents.getActiveDocument();
      if (!doc) return false;
      const vfs = ctx.services.tryGet(VfsServiceToken);
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      const workspace = ctx.services.tryGet(WorkspaceServiceToken);
      if (!vfs) return false;

      let targetPath = forceSaveAs ? null : doc.filePath;
      if (!targetPath) {
        if (!desktop) return false;
        targetPath = await desktop.saveFileAsDialog({
          defaultName: doc.name,
          defaultDir: workspace?.getRootDir() ?? undefined,
        });
        if (!targetPath) return false;
      }

      const emitBefore = await ctx.events.emit('document:save', {
        docId: doc.id,
        filePath: targetPath,
      });
      if (emitBefore.canceled) return false;

      try {
        const res = await vfs.writeFile(targetPath, doc.content, doc.eol);
        const parts = res.path.split(/[\\/]/);
        const name = parts[parts.length - 1] ?? doc.name;
        ctx.documents.markSaved(doc.id, { filePath: res.path, name, mtime: res.mtime });
        vfs.watchFile(res.path);
        void desktop?.removeDraft(doc.id);
        void workspace?.refresh();
        ctx.notifications.notify('success', `已保存 ${name}`, { durationMs: 1800 });
        return true;
      } catch (err) {
        ctx.notifications.notify(
          'error',
          `保存失败：${err instanceof Error ? err.message : String(err)}`,
        );
        return false;
      }
    };

    // Core file & view commands
    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.new',
          title: '新建 Markdown 文档',
          category: '文件',
          defaultKeybinding: 'CmdOrCtrl+N',
          allowExternalDeepLink: true,
        },
        async () => {
          const workspace = ctx.services.tryGet(WorkspaceServiceToken);
          const vfs = ctx.services.tryGet(VfsServiceToken);
          const rootDir = workspace?.getRootDir();
          if (rootDir && vfs) {
            try {
              const created = await vfs.createFileInDir(rootDir);
              ctx.documents.openDocument({
                filePath: created.path,
                name: created.name,
                content: created.content,
                eol: created.eol,
                mtime: created.mtime,
                activate: true,
              });
              vfs.watchFile(created.path);
              await workspace?.refresh();
              return;
            } catch (err) {
              ctx.notifications.notify(
                'error',
                `新建文件失败：${err instanceof Error ? err.message : String(err)}`,
              );
              return;
            }
          }
          ctx.documents.createUntitled();
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.new', 'CmdOrCtrl+N', { pluginId: manifest.id }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'file.open', title: '打开文件…', category: '文件', defaultKeybinding: 'CmdOrCtrl+O' },
        async () => {
          const desktop = ctx.services.tryGet(DesktopBridgeToken);
          const workspace = ctx.services.tryGet(WorkspaceServiceToken);
          const paths = await desktop?.openFilesDialog(workspace?.getRootDir() ?? undefined);
          if (!paths) return;
          for (const p of paths) await openFileByPath(p);
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.open', 'CmdOrCtrl+O', { pluginId: manifest.id }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'file.openPath', title: '按路径打开文件', category: '文件' },
        async (filePath: unknown) => {
          if (typeof filePath === 'string' && filePath) await openFileByPath(filePath);
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.openFromDeepLink',
          title: '从 looma:// 协议打开文件',
          category: '文件',
          allowExternalDeepLink: true,
        },
        async (filePath: unknown) => {
          if (typeof filePath === 'string' && filePath) await openFileByPath(filePath);
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.save',
          title: '保存当前文档',
          category: '文件',
          when: 'hasActiveDoc',
          defaultKeybinding: 'CmdOrCtrl+S',
        },
        (docId?: unknown) => saveDocument(typeof docId === 'string' ? docId : undefined, false),
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.save', 'CmdOrCtrl+S', {
        when: 'hasActiveDoc',
        pluginId: manifest.id,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.saveAs',
          title: '另存为…',
          category: '文件',
          when: 'hasActiveDoc',
          defaultKeybinding: 'CmdOrCtrl+Shift+S',
        },
        () => saveDocument(undefined, true),
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.saveAs', 'CmdOrCtrl+Shift+S', {
        when: 'hasActiveDoc',
        pluginId: manifest.id,
      }),
    );

    const promptUnsavedDecision = (
      title: string,
      description: string,
    ): Promise<'save' | 'discard' | 'cancel'> => {
      const modalHost = ctx.services.tryGet(ModalHostToken);
      if (!modalHost) return Promise.resolve('discard');
      return new Promise((resolve) => {
        let settled = false;
        const finish = (choice: 'save' | 'discard' | 'cancel'): void => {
          if (settled) return;
          settled = true;
          modalHost.close('modal.unsaved-confirm');
          resolve(choice);
        };
        const sub = modalHost.onDidChange((active) => {
          if (!active || active.id !== 'modal.unsaved-confirm') {
            sub.dispose();
            if (!settled) {
              settled = true;
              resolve('cancel');
            }
          }
        });
        modalHost.open({
          id: 'modal.unsaved-confirm',
          title,
          width: 'sm',
          render: () => (
            <div className="flex flex-col gap-4 p-4 text-sm" data-looma-unsaved-dialog="true">
              <p style={{ color: 'var(--looma-fg-secondary)' }}>{description}</p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  data-looma-unsaved-cancel="true"
                  onClick={() => finish('cancel')}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium hover:bg-[var(--looma-bg-hover)]"
                  style={{
                    border: '1px solid var(--looma-border-strong)',
                    color: 'var(--looma-fg-secondary)',
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  data-looma-unsaved-discard="true"
                  onClick={() => finish('discard')}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium"
                  style={{
                    background: 'rgba(220, 38, 38, 0.12)',
                    color: 'var(--looma-danger, #DC2626)',
                    border: '1px solid rgba(220, 38, 38, 0.35)',
                  }}
                >
                  不保存
                </button>
                <button
                  type="button"
                  data-looma-unsaved-save="true"
                  onClick={() => finish('save')}
                  className="rounded-lg px-3.5 py-1.5 text-xs font-medium"
                  style={{
                    background: 'var(--looma-accent)',
                    color: 'var(--looma-accent-fg)',
                  }}
                >
                  保存
                </button>
              </div>
            </div>
          ),
        });
      });
    };

    const closeDocumentSafe = async (docId?: string, force = false): Promise<boolean> => {
      const doc =
        typeof docId === 'string'
          ? ctx.documents.getDocument(docId)
          : ctx.documents.getActiveDocument();
      if (!doc) return true;

      if (doc.dirty && !force) {
        const decision = await promptUnsavedDecision(
          '保存未保存的修改？',
          `文档「${doc.name}」包含尚未保存的更改。如果直接关闭，这些修改将会丢失。`,
        );
        if (decision === 'cancel') return false;
        if (decision === 'save') {
          const saved = await saveDocument(doc.id, false);
          if (!saved) return false;
        }
      }

      const vfs = ctx.services.tryGet(VfsServiceToken);
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      if (doc.filePath) vfs?.unwatchFile(doc.filePath);
      void desktop?.removeDraft(doc.id);
      ctx.documents.closeDocument(doc.id);
      return true;
    };

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'app.confirmCloseDirtyDocs',
          title: '关闭窗口前确认未保存文档',
          category: '文件',
        },
        async () => {
          const dirtyDocs = ctx.documents.listDocuments().filter((d) => d.dirty);
          if (dirtyDocs.length === 0) return true;
          const names = dirtyDocs.map((d) => `「${d.name}」`).join('、');
          const decision = await promptUnsavedDecision(
            '退出前保存修改？',
            `共有 ${dirtyDocs.length} 份文档有未保存修改（${names}）。是否在退出前保存？`,
          );
          if (decision === 'cancel') return false;
          if (decision === 'save') {
            for (const d of dirtyDocs) {
              const saved = await saveDocument(d.id, false);
              if (!saved) return false;
            }
          } else {
            const desktop = ctx.services.tryGet(DesktopBridgeToken);
            for (const d of dirtyDocs) {
              await desktop?.removeDraft(d.id);
            }
          }
          return true;
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.close',
          title: '关闭当前文档',
          category: '文件',
          when: 'hasActiveDoc',
          defaultKeybinding: 'CmdOrCtrl+W',
        },
        (docId?: unknown, opts?: unknown) => {
          const force = Boolean(
            opts && typeof opts === 'object' && (opts as { force?: boolean }).force,
          );
          return closeDocumentSafe(typeof docId === 'string' ? docId : undefined, force);
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.close', 'CmdOrCtrl+W', {
        when: 'hasActiveDoc',
        pluginId: manifest.id,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.reload',
          title: '从磁盘重新加载当前文档',
          category: '文件',
          when: 'hasActiveDoc',
          defaultKeybinding: 'F5',
        },
        async (docId?: unknown) => {
          const doc =
            typeof docId === 'string'
              ? ctx.documents.getDocument(docId)
              : ctx.documents.getActiveDocument();
          const vfs = ctx.services.tryGet(VfsServiceToken);
          if (!doc?.filePath || !vfs) return;
          const payload = await vfs.readFile(doc.filePath);
          ctx.documents.reloadContent(doc.id, payload.content, payload.eol, payload.mtime);
          ctx.notifications.notify('info', `已重新加载 ${doc.name}`);
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.reload', 'F5', {
        when: 'hasActiveDoc',
        pluginId: manifest.id,
      }),
    );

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

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'app.toggleDevTools',
          title: '切换开发者工具',
          category: '开发',
          defaultKeybinding: 'CmdOrCtrl+Shift+D',
        },
        () => ctx.services.tryGet(DesktopBridgeToken)?.toggleDevTools(),
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('app.toggleDevTools', 'CmdOrCtrl+Shift+D', {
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

    // Universal fallback context menu for all text inputs & textareas (Find, Rename, Settings)
    const setNativeInputValue = (
      el: HTMLInputElement | HTMLTextAreaElement,
      nextValue: string,
      caretPos: number,
    ): void => {
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, nextValue);
      else el.value = nextValue;
      el.setSelectionRange(caretPos, caretPos);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.focus();
    };

    const readClip = async (): Promise<string> => {
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      if (desktop) return desktop.readClipboardText();
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        return navigator.clipboard.readText();
      }
      return '';
    };

    const writeClip = async (text: string): Promise<void> => {
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      if (desktop) await desktop.writeClipboardText(text);
      else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
    };

    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'shell.input.cut',
        menuId: 'input',
        pluginId: manifest.id,
        label: '剪切',
        shortcut: 'Ctrl+X',
        group: '10.clipboard',
        order: 10,
        isEnabled: (t) => Boolean(t.hasSelection) && !t.readOnly,
        action: async (t) => {
          const el = t.element as HTMLInputElement | HTMLTextAreaElement | undefined;
          if (!el) return;
          const start = el.selectionStart ?? 0;
          const end = el.selectionEnd ?? 0;
          if (start === end) return;
          await writeClip(el.value.slice(start, end));
          setNativeInputValue(el, el.value.slice(0, start) + el.value.slice(end), start);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'shell.input.copy',
        menuId: 'input',
        pluginId: manifest.id,
        label: '复制',
        shortcut: 'Ctrl+C',
        group: '10.clipboard',
        order: 20,
        isEnabled: (t) => Boolean(t.hasSelection),
        action: async (t) => {
          const text = String(t.selectedText ?? '');
          if (text) await writeClip(text);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'shell.input.paste',
        menuId: 'input',
        pluginId: manifest.id,
        label: '粘贴',
        shortcut: 'Ctrl+V',
        group: '10.clipboard',
        order: 30,
        isEnabled: (t) => !t.readOnly,
        action: async (t) => {
          const el = t.element as HTMLInputElement | HTMLTextAreaElement | undefined;
          if (!el) return;
          const text = await readClip();
          if (!text) return;
          const start = el.selectionStart ?? el.value.length;
          const end = el.selectionEnd ?? start;
          setNativeInputValue(
            el,
            el.value.slice(0, start) + text + el.value.slice(end),
            start + text.length,
          );
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'shell.input.selectAll',
        menuId: 'input',
        pluginId: manifest.id,
        label: '全选',
        shortcut: 'Ctrl+A',
        group: '20.select',
        order: 10,
        action: (t) => {
          const el = t.element as HTMLInputElement | HTMLTextAreaElement | undefined;
          el?.focus();
          el?.select();
        },
      }),
    );
  },
};
