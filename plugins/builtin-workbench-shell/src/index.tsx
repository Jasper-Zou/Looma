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
  PanelLeft,
  Puzzle,
  Settings,
  Square,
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
  type WorkbenchShellProps,
} from '@looma/plugin-sdk';
import { LoomaBrandMark, SlotOutlet, useLoomaRevision } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.workbench-shell',
  name: '默认极简工作台外壳',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.ts',
  description: '现代极简无边框默认窗口外壳（优先级 0，可被任何整壳插件替换与熔断回退）',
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
    container.innerHTML = '';
    const sub = activeProvider.mount({ container, doc });
    return () => {
      sub.dispose();
      container.innerHTML = '';
    };
  }, [activeProvider?.id, doc.id]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {providers.length > 1 && (
        <div
          className="flex items-center gap-1 px-4 py-1 text-xs"
          style={{
            background: 'var(--looma-bg-sidebar)',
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
                className="rounded px-2 py-0.5 transition-colors"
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

  const actions = [
    {
      label: ctx.i18n.t('file.new'),
      shortcut: 'Ctrl+N',
      icon: <FilePlus size={16} strokeWidth={1.6} />,
      cmd: 'file.new',
    },
    {
      label: ctx.i18n.t('file.open'),
      shortcut: 'Ctrl+O',
      icon: <FolderOpen size={16} strokeWidth={1.6} />,
      cmd: 'file.open',
    },
    {
      label: ctx.i18n.t('file.openFolder'),
      shortcut: 'Ctrl+Shift+K',
      icon: <PanelLeft size={16} strokeWidth={1.6} />,
      cmd: 'workspace.openFolder',
    },
    {
      label: ctx.i18n.t('cmd.palette'),
      shortcut: 'Ctrl+Shift+P',
      icon: <Command size={16} strokeWidth={1.6} />,
      cmd: 'palette.openCommands',
    },
  ];

  return (
    <div
      className="flex h-full w-full flex-col items-center justify-center p-10"
      data-looma-welcome="true"
    >
      <div className="flex max-w-md flex-col items-center text-center">
        <div
          className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl shadow-sm"
          style={{
            background: 'var(--looma-bg-elevated)',
            border: '1px solid var(--looma-border-subtle)',
          }}
        >
          <LoomaBrandMark size={38} />
        </div>
        <h1
          className="text-2xl font-semibold tracking-tight"
          style={{ color: 'var(--looma-fg-primary)' }}
        >
          Looma
        </h1>
        <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--looma-fg-muted)' }}>
          {ctx.i18n.t('app.tagline')}
        </p>

        <div className="mt-7 grid w-full grid-cols-2 gap-2.5">
          {actions.map((a) => (
            <button
              key={a.cmd}
              type="button"
              onClick={() => void ctx.commands.execute(a.cmd)}
              className="flex items-center justify-between rounded-lg px-3.5 py-2.5 text-left text-xs transition-all"
              style={{
                background: 'var(--looma-bg-elevated)',
                border: '1px solid var(--looma-border-subtle)',
                borderRadius: 'var(--looma-radius-md, 8px)',
                color: 'var(--looma-fg-primary)',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = 'var(--looma-accent)';
                e.currentTarget.style.background = 'var(--looma-bg-hover)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'var(--looma-border-subtle)';
                e.currentTarget.style.background = 'var(--looma-bg-elevated)';
              }}
            >
              <span className="flex items-center gap-2 font-medium">
                <span style={{ color: 'var(--looma-accent)' }}>{a.icon}</span>
                {a.label}
              </span>
              <kbd
                className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                style={{
                  background: 'var(--looma-bg-sidebar)',
                  color: 'var(--looma-fg-muted)',
                }}
              >
                {a.shortcut}
              </kbd>
            </button>
          ))}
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
  useLoomaRevision((cb) => (workspace ? workspace.onDidChange(cb) : { dispose: () => {} }));

  const desktop = props.services.tryGet(DesktopBridgeToken);
  const vfs = props.services.tryGet(VfsServiceToken);
  const pluginManager = props.services.tryGet(PluginManagerToken);
  useLoomaRevision((cb) => (pluginManager ? pluginManager.onDidChange(cb) : { dispose: () => {} }));

  const [isMaximized, setIsMaximized] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    void desktop.isWindowMaximized().then(setIsMaximized);
    const sub = desktop.onMaximizeChange(setIsMaximized);
    return () => sub.dispose();
  }, [desktop]);

  const blueprint = props.layout.getBlueprint();
  const activeDoc = ctx.documents.getActiveDocument();
  const hasFolder = Boolean(workspace?.getRootDir());

  // User requirement: when no document is open BUT a folder IS open, keep left sidebar visible!
  const sidebarVisible = blueprint.regions.sidebar?.visible ?? true;
  const sidebarWidth = Math.round(blueprint.regions.sidebar?.size ?? 256);
  const rightbarVisible = blueprint.regions.rightbar?.visible ?? false;
  const rightbarWidth = Math.round(blueprint.regions.rightbar?.size ?? 280);
  const showSidebar = sidebarVisible || (!activeDoc && hasFolder);

  // Pixel-rounded sidebar drag resizer (MarkPad Invariant #12)
  const startSidebarDrag = (e: React.MouseEvent): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent): void => {
      const nextW = Math.round(Math.max(180, Math.min(440, startW + (ev.clientX - startX))));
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
    { mode: 'live', label: ctx.i18n.t('view.live'), icon: <Eye size={13} /> },
    { mode: 'split', label: ctx.i18n.t('view.split'), icon: <Columns2 size={13} /> },
    { mode: 'source', label: ctx.i18n.t('view.source'), icon: <Code2 size={13} /> },
    { mode: 'reading', label: ctx.i18n.t('view.reading'), icon: <BookOpen size={13} /> },
  ];

  const isMac = desktop?.platform === 'darwin';
  const wordCount = activeDoc ? activeDoc.content.replace(/\s+/g, '').length : 0;
  const lineCount = activeDoc ? activeDoc.content.split('\n').length : 0;
  const activePluginsCount = pluginManager
    ? pluginManager.listPlugins().filter((p) => p.status === 'active').length
    : 0;
  const portable = vfs?.getPortableInfo();

  return (
    <div className="flex h-full w-full flex-col overflow-hidden" data-looma-shell="default">
      {/* Frameless Minimalist Titlebar */}
      <header
        className="looma-drag flex shrink-0 items-center justify-between px-2.5"
        style={{
          height: 'var(--looma-titlebar-height, 38px)',
          background: 'var(--looma-bg-titlebar)',
          borderBottom: '1px solid var(--looma-border-subtle)',
          paddingLeft: isMac ? '76px' : '10px',
        }}
        onDoubleClick={() => void desktop?.toggleMaximizeWindow()}
      >
        {/* Left: Brand + Sidebar Toggle + Quick File Actions */}
        <div className="looma-no-drag flex items-center gap-1">
          <div className="mr-1.5 flex items-center gap-1.5 pl-1">
            <LoomaBrandMark size={18} />
            <span
              className="text-xs font-semibold tracking-tight"
              style={{ color: 'var(--looma-fg-primary)' }}
            >
              Looma
            </span>
          </div>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('view.toggleSidebar')}
            title="显示/隐藏左侧栏 (Ctrl+Shift+L)"
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{
              color: showSidebar ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
            }}
          >
            <PanelLeft size={14} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('file.new')}
            title="新建文档 (Ctrl+N)"
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <FilePlus size={14} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('workspace.openFolder')}
            title="打开文件夹 (Ctrl+Shift+K)"
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <FolderOpen size={14} strokeWidth={1.7} />
          </button>

          <SlotOutlet
            slots={props.slots}
            slot="titlebar.left"
            ctx={ctx}
            className="flex items-center gap-1"
          />
        </div>

        {/* Center: Active Document Name & Dirty Dot */}
        <div className="flex min-w-0 items-center gap-2 px-3">
          {activeDoc ? (
            <div className="flex items-center gap-1.5 truncate text-xs font-medium">
              <span className="truncate" style={{ color: 'var(--looma-fg-primary)' }}>
                {activeDoc.name}
              </span>
              {activeDoc.dirty && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: 'var(--looma-accent)' }}
                  title="有未保存修改"
                />
              )}
            </div>
          ) : (
            <span className="text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
              {workspace?.getRootName() ?? 'Looma Studio'}
            </span>
          )}
          <SlotOutlet
            slots={props.slots}
            slot="titlebar.center"
            ctx={ctx}
            className="flex items-center gap-1"
          />
        </div>

        {/* Right: 4-Mode View Switcher + Plugin Slots + Settings + Window Controls */}
        <div className="looma-no-drag flex items-center gap-1">
          {activeDoc && (
            <div
              className="mr-1 flex items-center rounded-md p-0.5"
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
                    className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors"
                    style={{
                      background: isActive ? 'var(--looma-accent-soft)' : 'transparent',
                      color: isActive ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
                    }}
                  >
                    {vm.icon}
                    <span className="hidden lg:inline">{vm.label}</span>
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
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Command size={14} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('plugins.openManager')}
            title="插件管理中心 (Ctrl+Shift+X)"
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Puzzle size={14} strokeWidth={1.7} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('settings.open')}
            title="设置中心 (Ctrl+,)"
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Settings size={14} strokeWidth={1.7} />
          </button>

          {/* Native-style Windows / Linux window controls */}
          {!isMac && desktop && (
            <div
              className="ml-1 flex items-center pl-1"
              style={{ borderLeft: '1px solid var(--looma-border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => void desktop.minimizeWindow()}
                title="最小化"
                className="flex h-7 w-8 items-center justify-center rounded transition-colors hover:bg-[var(--looma-bg-hover)]"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                onClick={() => void desktop.toggleMaximizeWindow()}
                title={isMaximized ? '还原' : '最大化'}
                className="flex h-7 w-8 items-center justify-center rounded transition-colors hover:bg-[var(--looma-bg-hover)]"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <Square size={11} />
              </button>
              <button
                type="button"
                onClick={() => void desktop.closeWindow()}
                title="关闭"
                className="flex h-7 w-8 items-center justify-center rounded transition-colors hover:bg-[#DC2626] hover:text-white"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Body: Resizable Left Sidebar + Main Workspace + Optional Right Panel */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showSidebar && (
          <>
            <aside
              className="flex shrink-0 flex-col overflow-hidden"
              style={{
                width: `${sidebarWidth}px`,
                background: 'var(--looma-bg-sidebar)',
                borderRight: '1px solid var(--looma-border-subtle)',
              }}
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
              className="w-1 shrink-0 cursor-col-resize transition-colors hover:bg-[var(--looma-accent)]"
              style={{ marginLeft: '-2px', zIndex: 10 }}
            />
          </>
        )}

        {/* Main Workspace Canvas */}
        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          {pluginManager?.isSafeMode() && (
            <div
              className="flex items-center justify-between px-4 py-1.5 text-xs"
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
                className="rounded px-2 py-0.5 font-medium underline"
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
            className="flex shrink-0 flex-col overflow-hidden"
            style={{
              width: `${rightbarWidth}px`,
              background: 'var(--looma-bg-sidebar)',
              borderLeft: '1px solid var(--looma-border-subtle)',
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

      {/* Minimalist Bottom Statusbar */}
      <footer
        className="flex shrink-0 items-center justify-between px-3 text-[11px]"
        style={{
          height: 'var(--looma-statusbar-height, 26px)',
          background: 'var(--looma-bg-statusbar)',
          borderTop: '1px solid var(--looma-border-subtle)',
          color: 'var(--looma-fg-muted)',
        }}
      >
        <div className="flex items-center gap-3">
          {portable && (
            <span>
              {portable.isPortable ? ctx.i18n.t('status.portable') : ctx.i18n.t('status.installed')}
            </span>
          )}
          <button
            type="button"
            onClick={() => void ctx.commands.execute('plugins.openManager')}
            className="transition-colors hover:text-[var(--looma-fg-primary)]"
          >
            插件 {activePluginsCount}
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
    const syncDocContext = (): void => {
      const active = ctx.documents.getActiveDocument();
      ctx.contextKeys.set('hasActiveDoc', Boolean(active));
      ctx.contextKeys.set('viewMode', active?.viewMode ?? null);
    };
    syncDocContext();
    ctx.subscriptions.add(ctx.documents.onDidChange(syncDocContext));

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

    // Register core workbench file & view commands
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
          // User requirement: when a workspace folder is open, new file is created directly in that folder!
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

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.close',
          title: '关闭当前文档',
          category: '文件',
          when: 'hasActiveDoc',
          defaultKeybinding: 'CmdOrCtrl+W',
        },
        (docId?: unknown) => {
          const doc =
            typeof docId === 'string'
              ? ctx.documents.getDocument(docId)
              : ctx.documents.getActiveDocument();
          if (!doc) return;
          const vfs = ctx.services.tryGet(VfsServiceToken);
          if (doc.filePath) vfs?.unwatchFile(doc.filePath);
          ctx.documents.closeDocument(doc.id);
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

    // Register Default Workbench Shell at priority 0 (replaceable by Plane A shell plugins!)
    const shell: IWorkbenchShell = {
      id: 'builtin.workbench-shell',
      displayName: 'Looma 默认工作台',
      description: '现代极简三栏默认外壳，内置无边框标题栏与静默手风琴侧栏',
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
