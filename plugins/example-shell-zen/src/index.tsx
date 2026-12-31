import React, { useEffect, useRef, useState } from 'react';
import {
  FilePlus,
  LogOut,
  Minus,
  Moon,
  Plus,
  Search,
  Sparkles,
  Square,
  Sun,
  X,
} from 'lucide-react';
import {
  DesktopBridgeToken,
  PluginManagerToken,
  WorkbenchShellToken,
  type DocumentRecord,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
  type WorkbenchShellProps,
} from '@looma/plugin-sdk';
import { formatShortcutDisplay, LoomaBrandMark, SlotOutlet, useLoomaRevision } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'example.shell-zen',
  name: '禅模式极简写作整壳（平面 A 示范）',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  engines: { looma: '^1.0.0' },
  kind: 'builtin',
  main: 'src/index.tsx',
  description:
    '接管 IWorkbenchShell（priority=100），将整窗重构为无侧栏沉浸单栏写作界面；切回默认外壳不丢失文档、光标与撤销栈。',
  author: 'Looma Examples',
  license: 'MIT',
  capabilities: ['ui.shell', 'ui.slot', 'style.tokens'],
  defaultEnabled: false,
  essentialInSafeMode: false,
};

function countDocChars(content: string): number {
  const cjk = (content.match(/[\u4e00-\u9fa5]/g) ?? []).length;
  const words = content
    .replace(/[\u4e00-\u9fa5]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return cjk + words;
}

function ZenViewHost({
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
    const el = hostRef.current;
    if (!el || !activeProvider) return;
    const mountNode = document.createElement('div');
    mountNode.className = 'h-full w-full';
    el.appendChild(mountNode);
    const sub = activeProvider.mount({ container: mountNode, doc });
    return () => {
      sub.dispose();
      mountNode.remove();
    };
  }, [activeProvider, doc.id]);

  return <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden" />;
}

/**
 * Isolated debounced word counter so typing inside Zen mode NEVER re-renders the whole Zen shell (P2-7).
 */
function ZenWordCounter({ ctx }: { readonly ctx: PluginContext }): React.ReactElement {
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };
  const compute = (): number | null => {
    const d = ctx.documents.getActiveDocument();
    return d ? countDocChars(d.content) : null;
  };
  const [words, setWords] = useState<number | null>(compute);

  useEffect(() => {
    let lastDocId = ctx.documents.getActiveDocument()?.id ?? null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sub = ctx.documents.onDidChange(() => {
      const nextId = ctx.documents.getActiveDocument()?.id ?? null;
      if (nextId !== lastDocId) {
        lastDocId = nextId;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        setWords(compute());
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        setWords(compute());
      }, 150);
    });
    return () => {
      sub.dispose();
      if (timer) clearTimeout(timer);
    };
  }, [ctx]);

  return (
    <div className="text-xs select-none" style={{ color: 'var(--looma-fg-muted)' }}>
      {words !== null
        ? `${words} ${tr('status.words', '字')}`
        : tr('zen.empty', '沉浸式纯写作空间')}
    </div>
  );
}

function ZenWorkbenchShellView({
  ctx,
  props,
}: {
  readonly ctx: PluginContext;
  readonly props: WorkbenchShellProps;
}): React.ReactElement {
  // Selective document metadata subscription: typing does NOT re-render the Zen shell! (P2-7)
  const getDocHeaderSig = (): string => {
    const d = ctx.documents.getActiveDocument();
    return d ? `${d.id}|${d.name}|${d.dirty ? 1 : 0}|${d.activeViewProviderId ?? ''}` : '';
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

  useLoomaRevision((cb) => ctx.styles.onDidChange(cb));
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  useLoomaRevision((cb) => ctx.keybindings.onDidChange(cb));
  const isEn = ctx.i18n.getLocale().startsWith('en');
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };
  const tipWithKey = (cmdId: string, key: string, fallback: string): string => {
    const label = tr(key, fallback);
    const combo = formatShortcutDisplay(ctx.keybindings.getEffectiveCombo(cmdId));
    return combo ? `${label} (${combo})` : label;
  };
  const desktop = props.services.tryGet(DesktopBridgeToken);
  const pm = props.services.tryGet(PluginManagerToken);

  const [isMaximized, setIsMaximized] = useState(false);
  const [chromeFocused, setChromeFocused] = useState(true);

  useEffect(() => {
    if (!desktop) return;
    void desktop.isWindowMaximized().then(setIsMaximized);
    const sub = desktop.onMaximizeChange(setIsMaximized);
    return () => sub.dispose();
  }, [desktop]);

  const activeDoc = ctx.documents.getActiveDocument();
  const allPresets = ctx.styles.getThemePresets();
  const activeThemeId = ctx.styles.getActiveThemeId() ?? 'obsidian-indigo.light';
  const activePreset = allPresets.find((p) => p.id === activeThemeId);
  const isDark = activePreset ? activePreset.mode === 'dark' : activeThemeId.endsWith('.dark');
  const isMac = desktop?.platform === 'darwin';

  const toggleZenTheme = (): void => {
    const targetMode = isDark ? 'light' : 'dark';
    const samePalette = activePreset?.paletteId
      ? allPresets.find((p) => p.paletteId === activePreset.paletteId && p.mode === targetMode)
      : undefined;
    const anyTargetMode = allPresets.find((p) => p.mode === targetMode);
    const fallbackNext = allPresets.find((p) => p.id !== activeThemeId);
    const chosen = samePalette ?? anyTargetMode ?? fallbackNext;
    if (chosen) ctx.styles.setActiveTheme(chosen.id);
  };

  const exitZen = async (): Promise<void> => {
    if (!pm) return;
    await pm.deactivate(manifest.id);
    ctx.notifications.notify(
      'info',
      isEn
        ? 'Exited Zen Mode — restored default workbench (documents & cursor preserved)'
        : '已退出禅模式，恢复默认工作台外壳（文档与光标已完整保留）',
    );
  };

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{
        background: 'var(--looma-bg-canvas)',
        color: 'var(--looma-fg-primary)',
      }}
      data-looma-shell="zen"
    >
      {/* Ambient minimal floating top bar (frameless drag + hover clarity) */}
      <header
        className="looma-drag flex shrink-0 items-center justify-between px-4 transition-opacity duration-200"
        style={{
          height: '46px',
          paddingLeft: isMac ? '78px' : '16px',
          opacity: chromeFocused ? 1 : 0.42,
        }}
        onMouseEnter={() => setChromeFocused(true)}
        onMouseLeave={() => setChromeFocused(false)}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement | null)?.closest('.looma-no-drag, button, input, a')) return;
          void desktop?.toggleMaximizeWindow();
        }}
      >
        <div className="looma-no-drag flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium"
            style={{
              background: 'var(--looma-accent-soft)',
              color: 'var(--looma-accent)',
            }}
          >
            <Sparkles size={12} />
            <span>{tr('zen.badge', 'Zen 禅模式')}</span>
          </span>

          {activeDoc && (
            <button
              type="button"
              onClick={() => void ctx.commands.execute('palette.quickOpen')}
              title={tipWithKey('palette.quickOpen', 'shell.quickSwitchDoc', '快速切换文档')}
              className="flex max-w-xs items-center gap-1.5 rounded-full px-3 py-1 text-xs transition-colors hover:bg-[var(--looma-bg-hover)]"
              style={{
                background: 'var(--looma-bg-elevated)',
                border: '1px solid var(--looma-border-subtle)',
                color: 'var(--looma-fg-primary)',
              }}
            >
              <span className="truncate font-medium">{activeDoc.name}</span>
              {activeDoc.dirty && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: 'var(--looma-accent)' }}
                />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => void ctx.commands.execute('file.new')}
            title={tipWithKey('file.new', 'file.new', '新建文档')}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <FilePlus size={14} />
          </button>

          <button
            type="button"
            onClick={() => void ctx.commands.execute('palette.openCommands')}
            title={tipWithKey('palette.openCommands', 'cmd.palette', '命令面板')}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Search size={14} />
          </button>
        </div>

        {/* Center quiet word counter */}
        <ZenWordCounter ctx={ctx} />

        {/* Right: Quick zoom + theme + Exit Zen + native window controls */}
        <div className="looma-no-drag flex items-center gap-1">
          <button
            type="button"
            onClick={() => void ctx.commands.execute('view.zoomOut')}
            title={tipWithKey('view.zoomOut', 'cmd.view.zoomOut', '缩小字号')}
            className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Minus size={13} />
          </button>
          <button
            type="button"
            onClick={() => void ctx.commands.execute('view.zoomIn')}
            title={tipWithKey('view.zoomIn', 'cmd.view.zoomIn', '放大字号')}
            className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Plus size={13} />
          </button>
          <button
            type="button"
            onClick={toggleZenTheme}
            title={tr('cmd.theme.cycleMode', '快速切换明暗主题')}
            className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            {isDark ? <Sun size={14} /> : <Moon size={14} />}
          </button>

          <button
            type="button"
            onClick={() => void exitZen()}
            data-looma-zen-exit="true"
            className="ml-1 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all hover:opacity-90"
            style={{
              background: 'var(--looma-accent)',
              color: 'var(--looma-accent-fg)',
            }}
          >
            <LogOut size={12} />
            <span>{tr('zen.exit', '退出禅模式')}</span>
          </button>

          {desktop && !isMac && (
            <div
              className="ml-1.5 flex items-center gap-0.5 pl-1.5"
              style={{ borderLeft: '1px solid var(--looma-border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => void desktop.minimizeWindow()}
                title={tr('shell.winMinimize', '最小化')}
                className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[var(--looma-bg-hover)]"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                onClick={() => void desktop.toggleMaximizeWindow()}
                title={
                  isMaximized ? tr('shell.winRestore', '还原') : tr('shell.winMaximize', '最大化')
                }
                className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[var(--looma-bg-hover)]"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <Square size={11} />
              </button>
              <button
                type="button"
                onClick={() => void desktop.closeWindow()}
                title={tr('shell.winClose', '关闭')}
                className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[#DC2626] hover:text-white"
                style={{ color: 'var(--looma-fg-secondary)' }}
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main distraction-free writing column */}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <SlotOutlet slots={props.slots} slot="main.banner" ctx={ctx} className="shrink-0" />
        <SlotOutlet slots={props.slots} slot="main.toolbar" ctx={ctx} className="shrink-0" />

        {activeDoc ? (
          <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
            <ZenViewHost ctx={ctx} doc={activeDoc} />
          </div>
        ) : (
          <div className="looma-welcome-aura flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
            <div
              className="flex h-14 w-14 items-center justify-center rounded-2xl shadow-md"
              style={{
                background: 'var(--looma-bg-elevated)',
                border: '1px solid var(--looma-border-subtle)',
              }}
            >
              <LoomaBrandMark size={34} />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">
                {tr('zen.welcomeTitle', '禅模式沉浸写作')}
              </h1>
              <p className="mt-2 text-sm" style={{ color: 'var(--looma-fg-secondary)' }}>
                {tr(
                  'zen.welcomeDesc',
                  '本界面由独立插件 example.shell-zen 完全重构，随时可一键切回默认工作台且不丢失任何状态。',
                )}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void ctx.commands.execute('file.new')}
                className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium shadow-sm transition-transform hover:-translate-y-0.5"
                style={{
                  background: 'var(--looma-accent)',
                  color: 'var(--looma-accent-fg)',
                }}
              >
                <FilePlus size={15} /> {tr('zen.startNew', '开始新文档')}
              </button>
              <button
                type="button"
                onClick={() => void exitZen()}
                className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors hover:bg-[var(--looma-bg-hover)]"
                style={{
                  background: 'var(--looma-bg-elevated)',
                  border: '1px solid var(--looma-border-strong)',
                  color: 'var(--looma-fg-primary)',
                }}
              >
                <LogOut size={15} /> {tr('zen.backDefault', '返回默认工作台')}
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    // Plane A: Take over top-level IWorkbenchShell at priority 100 (default shell is priority 0)
    ctx.subscriptions.add(
      ctx.services.register(
        WorkbenchShellToken,
        {
          id: 'zen',
          displayName: '禅模式极简写作整壳',
          description: '隐藏所有侧栏与杂项元素，只保留居中的纯净单栏写作体验',
          render: (props) => <ZenWorkbenchShellView ctx={ctx} props={props} />,
        },
        { pluginId: manifest.id, priority: 100 },
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'zen.exit',
          title: '退出禅模式（恢复默认工作台外壳）',
          category: '视图',
        },
        async () => {
          const pm = ctx.services.tryGet(PluginManagerToken);
          if (pm) await pm.deactivate(manifest.id);
        },
        manifest.id,
      ),
    );
  },
};
