import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  FolderPlus,
  Lock,
  Pin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  DesktopBridgeToken,
  ModalHostToken,
  normalizePathKey,
  PluginManagerToken,
  WorkbenchShellToken,
  type ExternalPluginLoader,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { DomOrReact, useLoomaRevision } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.plugin-manager',
  name: '可视化插件管理中心',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.tsx',
  description:
    '启停内置/外部插件、加载本地外部插件目录与热重载(F8)、查看耗时与熔断详情、置顶整壳(F3)及安全模式开关',
  author: 'Looma Core',
  capabilities: ['ui.slot', 'vfs.read'],
  essentialInSafeMode: true,
};

/**
 * Resolve an ESM module export shape into `IPlugin`:
 * supports `export default { activate, deactivate }`, `export const plugin = ...`, or `export function activate(ctx)`.
 */
function extractPluginExport(mod: {
  default?: IPlugin;
  plugin?: IPlugin;
  activate?: IPlugin['activate'];
  deactivate?: IPlugin['deactivate'];
}): IPlugin {
  const candidate = mod.plugin ?? mod.default;
  if (candidate && typeof candidate.activate === 'function') {
    return candidate;
  }
  if (typeof mod.activate === 'function') {
    return { activate: mod.activate, deactivate: mod.deactivate };
  }
  throw new Error('外部插件入口模块必须导出 activate(ctx) 函数或 default/plugin 对象');
}

/**
 * Load an external ESM plugin via `looma-plugin://` (supports multi-file `import './helper.js'`)
 * with automatic Blob URL fallback for headless test environments.
 */
async function loadExternalModule(opts: {
  readonly entryUrl?: string;
  readonly readCode: () => Promise<string>;
}): Promise<IPlugin> {
  if (opts.entryUrl) {
    const cacheBusted = `${opts.entryUrl}?v=${Date.now()}`;
    const mod = (await import(/* @vite-ignore */ cacheBusted)) as Parameters<
      typeof extractPluginExport
    >[0];
    return extractPluginExport(mod);
  }
  const code = await opts.readCode();
  const blob = new Blob([code], { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  try {
    const mod = (await import(/* @vite-ignore */ url)) as Parameters<typeof extractPluginExport>[0];
    return extractPluginExport(mod);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function PluginManagerModal({
  ctx,
  initialTab,
}: {
  readonly ctx: PluginContext;
  readonly initialTab?: string;
}): React.ReactElement {
  const pm = ctx.services.tryGet(PluginManagerToken);
  useLoomaRevision((cb) => (pm ? pm.onDidChange(cb) : { dispose: () => {} }), pm);
  useLoomaRevision((cb) => ctx.shellHost.onDidChange(cb));
  useLoomaRevision((cb) => ctx.config.onDidChange(cb));
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  useLoomaRevision((cb) =>
    ctx.slots.onDidChange((changed) => {
      if (!changed || changed === 'plugin-manager.tab') cb();
    }),
  );
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };

  const extraTabs = ctx.slots.getItems('plugin-manager.tab');
  const [activeTab, setActiveTab] = useState<string>(initialTab || 'installed');
  const [filter, setFilter] = useState('');
  const [defaultPluginsDir, setDefaultPluginsDir] = useState<string>('');
  const [pendingConfirm, setPendingConfirm] = useState<
    | { readonly kind: 'uninstall'; readonly pluginId: string; readonly name: string }
    | { readonly kind: 'remove-dir'; readonly dir: string }
    | null
  >(null);
  const isEn = ctx.i18n.getLocale().startsWith('en');

  useEffect(() => {
    const desktop = ctx.services.tryGet(DesktopBridgeToken);
    if (!desktop) return;
    let alive = true;
    void desktop.getDefaultPluginsDir().then((dir) => {
      if (alive && dir) setDefaultPluginsDir(normalizePathKey(dir));
    });
    return () => {
      alive = false;
    };
  }, [ctx]);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (activeTab !== 'installed' && !extraTabs.some((t) => t.id === activeTab)) {
      setActiveTab('installed');
    }
  }, [activeTab, extraTabs]);

  if (!pm) return <div className="p-4 text-xs">PluginManager 不可用</div>;

  const activeExtraTab = extraTabs.find((t) => t.id === activeTab) ?? null;

  const savedExternalDirs = ctx.config.get<string[]>('externalDirs', []) ?? [];
  const removeExternalDir = async (dirToRemove: string): Promise<void> => {
    const nextDirs = savedExternalDirs.filter((d) => d !== dirToRemove);
    ctx.config.set('externalDirs', nextDirs);
    const normTarget = normalizePathKey(dirToRemove);
    for (const info of pm.listPlugins()) {
      if (info.manifest.kind !== 'external' || !info.sourceDir) continue;
      const normSrc = normalizePathKey(info.sourceDir);
      if (normSrc === normTarget || normSrc.startsWith(normTarget + '/')) {
        await pm.unregisterPlugin(info.manifest.id);
      }
    }
    if (!pm.isSafeMode()) {
      ctx.config.set('enabledMap', pm.getEnabledMap());
    }
    ctx.notifications.notify(
      'info',
      `${tr('plugins.removedDir', '已移除外部插件目录：')}${dirToRemove}`,
    );
  };

  const executeUninstallPlugin = async (pluginId: string, name: string): Promise<void> => {
    const desktop = ctx.services.tryGet(DesktopBridgeToken);
    if (!desktop?.uninstallMarketplacePlugin) return;
    await pm.unregisterPlugin(pluginId);
    await desktop.uninstallMarketplacePlugin(pluginId);
    if (!pm.isSafeMode()) {
      ctx.config.set('enabledMap', pm.getEnabledMap());
    }
    ctx.notifications.notify('info', `${tr('plugins.uninstalled', '已卸载插件：')}${name}`);
  };

  const plugins = pm.listPlugins().filter((p) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return `${p.manifest.name} ${p.manifest.id} ${p.manifest.description ?? ''}`
      .toLowerCase()
      .includes(q);
  });

  const totalPluginCount = pm.listPlugins().length;
  const shells = ctx.services.getAll(WorkbenchShellToken);
  const pinnedShell = ctx.services.getPinned(WorkbenchShellToken);
  const faults = ctx.shellHost.getFaultHistory();
  const safeMode = pm.isSafeMode();

  return (
    <div className="flex flex-col gap-3 p-4" data-looma-plugin-manager="true">
      {/* Dynamic Plane B Segmented Tab Bar (e.g. Installed vs Official Marketplace) */}
      {extraTabs.length > 0 && (
        <div
          className="flex items-center gap-1 rounded-lg p-1"
          style={{
            background: 'var(--looma-bg-sidebar)',
            border: '1px solid var(--looma-border-subtle)',
          }}
          data-looma-pm-tabs="true"
        >
          <button
            type="button"
            data-looma-pm-tab="installed"
            onClick={() => setActiveTab('installed')}
            className="rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
            style={{
              background: activeTab === 'installed' ? 'var(--looma-bg-elevated)' : 'transparent',
              color:
                activeTab === 'installed' ? 'var(--looma-fg-primary)' : 'var(--looma-fg-secondary)',
              boxShadow: activeTab === 'installed' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
            }}
          >
            {tr('plugins.tabInstalled', '已安装')} ({totalPluginCount})
          </button>
          {extraTabs.map((tab) => {
            const isSel = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-looma-pm-tab={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className="rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
                style={{
                  background: isSel ? 'var(--looma-bg-elevated)' : 'transparent',
                  color: isSel ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
                  boxShadow: isSel ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                }}
              >
                {tr(`plugins.tab.${tab.id}`, tab.label ?? tab.id)}
              </button>
            );
          })}
        </div>
      )}

      {activeExtraTab ? (
        <DomOrReact value={activeExtraTab.render(ctx)} />
      ) : (
        <>
          {/* Top Toolbar: Filter + Load Local External Plugin + Safe Mode */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={tr('plugins.searchPlaceholder', '搜索插件名称或 ID…')}
              className="min-w-[180px] flex-1 rounded-md px-3 py-1.5 text-xs outline-none"
              style={{
                background: 'var(--looma-bg-canvas)',
                border: '1px solid var(--looma-border-strong)',
                color: 'var(--looma-fg-primary)',
              }}
            />

            <button
              type="button"
              onClick={() => void ctx.commands.execute('plugins.loadExternalDir')}
              className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium"
              style={{ background: 'var(--looma-accent)', color: 'var(--looma-accent-fg)' }}
            >
              <FolderPlus size={13} /> {tr('plugins.loadLocal', '加载本地外部插件目录')}
            </button>

            <button
              type="button"
              onClick={() => void pm.setSafeMode(!safeMode)}
              className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium"
              style={{
                background: safeMode ? 'rgba(217, 119, 6, 0.18)' : 'var(--looma-bg-sidebar)',
                color: safeMode ? 'var(--looma-warning, #D97706)' : 'var(--looma-fg-secondary)',
                border: '1px solid var(--looma-border-subtle)',
              }}
            >
              {safeMode ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
              {safeMode
                ? tr('plugins.exitSafeMode', '退出安全模式')
                : tr('plugins.enterSafeMode', '进入安全模式')}
            </button>
          </div>

          {/* F3: Active Shell Pinning Selector when multiple shells are registered */}
          {shells.length > 1 && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs"
              style={{
                background: 'var(--looma-accent-soft)',
                border: '1px solid var(--looma-border-subtle)',
              }}
            >
              <div
                className="flex items-center gap-1.5 font-medium"
                style={{ color: 'var(--looma-accent)' }}
              >
                <Pin size={13} /> {tr('plugins.shellPinTitle', '整窗外壳仲裁（F3 显式置顶）：')}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => ctx.services.pin(WorkbenchShellToken, null)}
                  className="rounded px-2 py-0.5 text-[11px]"
                  style={{
                    background:
                      pinnedShell === null ? 'var(--looma-accent)' : 'var(--looma-bg-elevated)',
                    color:
                      pinnedShell === null ? 'var(--looma-accent-fg)' : 'var(--looma-fg-secondary)',
                  }}
                >
                  {tr('plugins.shellPinAuto', '自动按优先级')}
                </button>
                {shells.map((s) => (
                  <button
                    key={s.pluginId}
                    type="button"
                    onClick={() => ctx.services.pin(WorkbenchShellToken, s.pluginId)}
                    className="rounded px-2 py-0.5 text-[11px]"
                    style={{
                      background:
                        pinnedShell === s.pluginId
                          ? 'var(--looma-accent)'
                          : 'var(--looma-bg-elevated)',
                      color:
                        pinnedShell === s.pluginId
                          ? 'var(--looma-accent-fg)'
                          : 'var(--looma-fg-secondary)',
                    }}
                  >
                    {s.impl.displayName} (p={s.priority})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Shell Crash Circuit-Breaker Diagnostics (B-08: show & clear every faulted shell) */}
          {faults.length > 0 &&
            (() => {
              const latestByPlugin = new Map<string, (typeof faults)[number]>();
              for (const f of faults) latestByPlugin.set(f.pluginId, f);
              const uniqueFaults = Array.from(latestByPlugin.values());
              return (
                <div className="flex flex-col gap-1.5">
                  {uniqueFaults.map((fault) => (
                    <div
                      key={fault.pluginId}
                      className="flex items-center justify-between rounded-lg px-3 py-2 text-xs"
                      style={{
                        background: 'rgba(220, 38, 38, 0.12)',
                        border: '1px solid rgba(220, 38, 38, 0.35)',
                        color: 'var(--looma-danger)',
                      }}
                    >
                      <span>
                        外壳熔断：{fault.pluginId} — {fault.errorMessage}
                      </span>
                      <button
                        type="button"
                        onClick={() => ctx.shellHost.clearShellFault(fault.pluginId)}
                        className="rounded px-2 py-0.5 font-medium underline"
                      >
                        {tr('plugins.clearFault', '清除熔断状态')}
                      </button>
                    </div>
                  ))}
                </div>
              );
            })()}

          {/* Destructive Action In-Modal Confirmation Banner (P2-8) */}
          {pendingConfirm && (
            <div
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg px-3.5 py-2.5 text-xs"
              style={{
                background: 'rgba(220, 38, 38, 0.10)',
                border: '1px solid rgba(220, 38, 38, 0.35)',
                color: 'var(--looma-fg-primary)',
              }}
              data-looma-pm-confirm-dialog="true"
            >
              <span>
                {pendingConfirm.kind === 'uninstall'
                  ? isEn
                    ? `Uninstall plugin "${pendingConfirm.name}" (${pendingConfirm.pluginId}) and remove its files from disk?`
                    : `确定要卸载插件「${pendingConfirm.name}」（${pendingConfirm.pluginId}）并从磁盘移除其文件吗？`
                  : isEn
                    ? `Remove external plugin directory "${pendingConfirm.dir}" from Looma? (Disk files remain untouched)`
                    : `确定要从 Looma 中移除外部插件目录「${pendingConfirm.dir}」吗？（不会删除磁盘原文件）`}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-looma-pm-confirm-cancel="true"
                  onClick={() => setPendingConfirm(null)}
                  className="rounded px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--looma-bg-hover)]"
                  style={{
                    border: '1px solid var(--looma-border-strong)',
                    color: 'var(--looma-fg-secondary)',
                  }}
                >
                  {tr('dialog.cancel', '取消')}
                </button>
                <button
                  type="button"
                  data-looma-pm-confirm-yes="true"
                  onClick={async () => {
                    const target = pendingConfirm;
                    setPendingConfirm(null);
                    if (target.kind === 'uninstall') {
                      await executeUninstallPlugin(target.pluginId, target.name);
                    } else {
                      await removeExternalDir(target.dir);
                    }
                  }}
                  className="rounded px-2.5 py-1 text-[11px] font-medium"
                  style={{
                    background: 'var(--looma-danger, #DC2626)',
                    color: '#FFFFFF',
                  }}
                >
                  {pendingConfirm.kind === 'uninstall'
                    ? tr('plugins.confirmUninstall', '确认卸载')
                    : tr('plugins.confirmRemoveDir', '确认移除')}
                </button>
              </div>
            </div>
          )}

          {/* Saved Custom External Plugin Directories with One-Click Removal */}
          {savedExternalDirs.length > 0 && (
            <div
              className="flex flex-col gap-1.5 rounded-lg px-3 py-2 text-xs"
              style={{
                background: 'var(--looma-bg-sidebar)',
                border: '1px solid var(--looma-border-subtle)',
              }}
              data-looma-external-dirs="true"
            >
              <div className="font-medium" style={{ color: 'var(--looma-fg-secondary)' }}>
                {tr('plugins.externalDirsTitle', '已挂载的本地外部插件目录：')}
              </div>
              {savedExternalDirs.map((dir) => (
                <div key={dir} className="flex items-center justify-between gap-2">
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-[11px]"
                    style={{ color: 'var(--looma-fg-muted)' }}
                    title={dir}
                  >
                    {dir}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingConfirm({ kind: 'remove-dir', dir })}
                    className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] hover:bg-[var(--looma-bg-hover)]"
                    style={{ color: 'var(--looma-danger, #DC2626)' }}
                  >
                    <Trash2 size={11} /> {tr('plugins.removeDir', '移除目录')}
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Plugin Cards */}
          <div className="flex max-h-[54vh] flex-col gap-2 overflow-y-auto pr-1">
            {plugins.map((info) => {
              const isActive = info.status === 'active';
              const isExternal = info.manifest.kind === 'external';
              const isAllowedInSafeMode =
                info.manifest.kind === 'builtin' && info.manifest.essentialInSafeMode !== false;
              const blockedBySafeMode = safeMode && !isAllowedInSafeMode;
              // Pure UI default shell can now be disabled whenever another IWorkbenchShell is active!
              const isProtectedCore =
                info.manifest.id === 'builtin.plugin-manager' ||
                info.manifest.id === 'builtin.document-commands' ||
                (info.manifest.id === 'builtin.workbench-shell' && shells.length <= 1);

              return (
                <div
                  key={info.manifest.id}
                  className="flex flex-col gap-1.5 rounded-lg px-3.5 py-2.5 text-xs"
                  style={{
                    background: 'var(--looma-bg-canvas)',
                    border: '1px solid var(--looma-border-subtle)',
                  }}
                  data-looma-plugin-card={info.manifest.id}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{info.manifest.name}</span>
                        <span
                          className="font-mono text-[10px]"
                          style={{ color: 'var(--looma-fg-muted)' }}
                        >
                          {info.manifest.id} v{info.manifest.version}
                        </span>
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            background: isExternal
                              ? 'rgba(13, 148, 136, 0.16)'
                              : 'var(--looma-bg-sidebar)',
                            color: isExternal ? '#0D9488' : 'var(--looma-fg-muted)',
                          }}
                        >
                          {isExternal
                            ? tr('plugins.external', '外部插件')
                            : tr('plugins.builtin', '内置')}
                        </span>
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            background:
                              info.status === 'active'
                                ? 'rgba(22, 163, 74, 0.14)'
                                : info.status === 'faulted'
                                  ? 'rgba(220, 38, 38, 0.16)'
                                  : 'var(--looma-bg-sidebar)',
                            color:
                              info.status === 'active'
                                ? 'var(--looma-success, #16A34A)'
                                : info.status === 'faulted'
                                  ? 'var(--looma-danger, #DC2626)'
                                  : 'var(--looma-fg-muted)',
                          }}
                        >
                          {info.status}
                        </span>
                        {typeof info.activationTimeMs === 'number' && (
                          <span
                            className="font-mono text-[10px]"
                            style={{ color: 'var(--looma-fg-muted)' }}
                          >
                            {info.activationTimeMs.toFixed(1)} ms
                          </span>
                        )}
                      </div>

                      {info.manifest.description && (
                        <div
                          className="mt-1 text-[11px]"
                          style={{ color: 'var(--looma-fg-secondary)' }}
                        >
                          {info.manifest.description}
                        </div>
                      )}

                      {/* F8 Transparent Capability Badges */}
                      {info.manifest.capabilities && info.manifest.capabilities.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          {info.manifest.capabilities.map((cap) => (
                            <span
                              key={cap}
                              className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                              style={{
                                background: 'var(--looma-bg-sidebar)',
                                color: 'var(--looma-fg-muted)',
                                border: '1px solid var(--looma-border-subtle)',
                              }}
                            >
                              {cap}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Controls: Hot-Reload (F8 external) + Offline Uninstall (M1-E2) + Hot Enable/Disable */}
                    <div className="flex shrink-0 items-center gap-1.5">
                      {isExternal && (
                        <button
                          type="button"
                          disabled={blockedBySafeMode}
                          title={
                            blockedBySafeMode
                              ? tr(
                                  'plugins.safeModeBlockedHint',
                                  '安全模式已开启，退出安全模式后恢复操作',
                                )
                              : tr('plugins.hotReloadTooltip', '无需重启热重载外部插件 (F8)')
                          }
                          onClick={async () => {
                            const ok = await pm.reloadExternalPlugin(info.manifest.id);
                            ctx.notifications.notify(
                              ok ? 'success' : 'error',
                              ok
                                ? isEn
                                  ? `Hot-reloaded external plugin: ${info.manifest.name}`
                                  : `已热重载外部插件：${info.manifest.name}`
                                : isEn
                                  ? `Hot-reload failed: ${pm.getPluginInfo(info.manifest.id)?.error ?? 'Unknown error'}`
                                  : `热重载失败：${pm.getPluginInfo(info.manifest.id)?.error ?? '未知错误'}`,
                            );
                          }}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] hover:bg-[var(--looma-bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
                          style={{
                            color: 'var(--looma-accent)',
                            border: '1px solid var(--looma-border-subtle)',
                          }}
                        >
                          <RefreshCw size={11} /> {tr('plugins.hotReload', '热重载')}
                        </button>
                      )}

                      {isExternal &&
                        defaultPluginsDir &&
                        info.sourceDir &&
                        normalizePathKey(info.sourceDir).startsWith(`${defaultPluginsDir}/`) && (
                          <button
                            type="button"
                            data-looma-pm-uninstall={info.manifest.id}
                            onClick={() =>
                              setPendingConfirm({
                                kind: 'uninstall',
                                pluginId: info.manifest.id,
                                name: info.manifest.name,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] hover:bg-[var(--looma-bg-hover)]"
                            style={{
                              color: 'var(--looma-danger, #DC2626)',
                              border: '1px solid var(--looma-border-subtle)',
                            }}
                          >
                            <Trash2 size={11} /> {tr('plugins.uninstall', '卸载')}
                          </button>
                        )}

                      <button
                        type="button"
                        disabled={(isProtectedCore && isActive) || blockedBySafeMode}
                        title={
                          blockedBySafeMode
                            ? tr(
                                'plugins.safeModeBlockedHint',
                                '安全模式仅保留核心内置插件，退出安全模式后将自动恢复',
                              )
                            : isProtectedCore && isActive
                              ? tr(
                                  'plugins.coreLockedHint',
                                  '核心必需插件不可停用（默认外壳在启用其他整壳插件后可停用）',
                                )
                              : undefined
                        }
                        onClick={async () => {
                          if (blockedBySafeMode) return;
                          if (isActive) {
                            await pm.deactivate(info.manifest.id);
                          } else {
                            await pm.activate(info.manifest.id);
                          }
                          if (!pm.isSafeMode()) {
                            ctx.config.set('enabledMap', pm.getEnabledMap());
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                        style={{
                          background: isActive
                            ? 'var(--looma-accent-soft)'
                            : 'var(--looma-bg-sidebar)',
                          color: isActive ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
                          border: '1px solid var(--looma-border-subtle)',
                        }}
                      >
                        {isProtectedCore && isActive && <Lock size={10} />}
                        {blockedBySafeMode
                          ? tr('plugins.safeModeSuspended', '安全模式暂停')
                          : isActive
                            ? tr('plugins.enabled', '已启用')
                            : tr('plugins.enable', '启用')}
                      </button>
                    </div>
                  </div>

                  {info.error && (
                    <div
                      className="mt-1 flex items-center gap-1.5 rounded px-2 py-1 text-[11px]"
                      style={{
                        background: 'rgba(220, 38, 38, 0.10)',
                        color: 'var(--looma-danger)',
                      }}
                    >
                      <AlertCircle size={12} />
                      <span>{info.error}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    const loadExternalFromDir = async (
      dir: string,
      options: { readonly persistDir?: boolean; readonly respectEnabledMap?: boolean } = {},
    ): Promise<number> => {
      const { persistDir = true, respectEnabledMap = false } = options;
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      const pm = ctx.services.tryGet(PluginManagerToken);
      if (!desktop || !pm) return 0;

      const savedEnabled = ctx.config.get<Record<string, boolean>>('enabledMap');
      const scanned = await desktop.scanExternalPluginDir(dir);
      let loadedCount = 0;

      for (const item of scanned) {
        // Re-scan disk on every hot-reload so manifest.json & styles edits take effect live (Fixes P2-5 & L4-4)
        const loader: ExternalPluginLoader = async (_manifest, sourceDir) => {
          const freshItems = await desktop.scanExternalPluginDir(sourceDir);
          const fresh = freshItems.find((s) => s.manifest.id === item.manifest.id) ?? item;
          const rawPlugin = await loadExternalModule({
            entryUrl: fresh.entryUrl,
            readCode: () => desktop.readExternalPluginCode(fresh.entryPath),
          });
          const css = fresh.stylePath
            ? await desktop.readExternalPluginCode(fresh.stylePath)
            : null;
          const wrapped: IPlugin = !css
            ? rawPlugin
            : {
                async activate(pluginCtx) {
                  pluginCtx.subscriptions.add(
                    pluginCtx.styles.registerScopedCss('styles', css, pluginCtx.manifest.id),
                  );
                  await rawPlugin.activate(pluginCtx);
                },
                async deactivate() {
                  await rawPlugin.deactivate?.();
                },
              };
          return { plugin: wrapped, manifest: fresh.manifest };
        };

        const shouldActivate =
          !respectEnabledMap || !savedEnabled || savedEnabled[item.manifest.id] !== false;

        try {
          const existing = pm.getPluginInfo(item.manifest.id);
          const sameSourceDir =
            existing?.sourceDir &&
            normalizePathKey(existing.sourceDir) === normalizePathKey(item.sourceDir);
          if (existing && sameSourceDir) {
            await pm.reloadExternalPlugin(item.manifest.id);
          } else {
            // M1-B1: When installing/loading same plugin ID from a different sourceDir (e.g. Marketplace overriding dev dir),
            // cleanly unregister the old registration so the new sourceDir & loader take effect!
            if (existing) {
              await pm.unregisterPlugin(item.manifest.id);
            }
            const loaded = await loader(item.manifest, item.sourceDir);
            const instance = 'plugin' in loaded ? loaded.plugin : loaded;
            const freshManifest =
              'plugin' in loaded && loaded.manifest ? loaded.manifest : item.manifest;
            pm.registerPlugin(freshManifest, instance, {
              sourceDir: item.sourceDir,
              loader,
            });
            if (shouldActivate) {
              await pm.activate(item.manifest.id);
            } else {
              await pm.deactivate(item.manifest.id);
            }
          }
          loadedCount++;
        } catch (err) {
          // Register broken external plugins as faulted so users can inspect error & click Hot-Reload after fixing!
          const msg = err instanceof Error ? err.message : String(err);
          if (!pm.getPluginInfo(item.manifest.id)) {
            pm.registerPlugin(
              item.manifest,
              {
                activate() {
                  throw new Error(msg);
                },
              },
              { sourceDir: item.sourceDir, loader },
            );
            pm.reportPluginFault(item.manifest.id, err);
          }
          const isEnBoot = ctx.i18n.getLocale().startsWith('en');
          ctx.notifications.notify(
            'error',
            isEnBoot
              ? `Failed to load external plugin "${item.manifest.id}"`
              : `加载外部插件 "${item.manifest.id}" 失败`,
            { detail: msg },
          );
        }
      }

      if (loadedCount > 0 && persistDir) {
        const savedDirs = new Set(ctx.config.get<string[]>('externalDirs', []) ?? []);
        savedDirs.add(dir);
        ctx.config.set('externalDirs', Array.from(savedDirs));
      }
      return loadedCount;
    };

    // Auto-discover plugins in standard <UserData>/plugins/ directory respecting saved enabledMap
    const desktopOnBoot = ctx.services.tryGet(DesktopBridgeToken);
    if (desktopOnBoot) {
      void desktopOnBoot.getDefaultPluginsDir().then((defaultDir) => {
        if (defaultDir) {
          void loadExternalFromDir(defaultDir, { persistDir: false, respectEnabledMap: true });
        }
      });
    }

    // Auto-restore previously registered external development plugin directories
    const savedDirs = ctx.config.get<string[]>('externalDirs', []) ?? [];
    for (const dir of savedDirs) {
      void loadExternalFromDir(dir, { persistDir: false, respectEnabledMap: true });
    }

    // Persist final enabled map cleanly on close (skip when Safe Mode is active)
    ctx.subscriptions.add(
      ctx.events.onAfter(
        'app:before-close',
        () => {
          const pm = ctx.services.tryGet(PluginManagerToken);
          if (pm && !pm.isSafeMode()) {
            ctx.config.set('enabledMap', pm.getEnabledMap());
          }
        },
        { pluginId: manifest.id },
      ),
    );

    let modalOpenSeq = 0;
    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'plugins.openManager',
          title: '打开插件管理中心',
          category: '插件',
          defaultKeybinding: 'CmdOrCtrl+Shift+X',
        },
        (initialTabArg?: unknown) => {
          const modalHost = ctx.services.tryGet(ModalHostToken);
          const title = ctx.i18n.t('plugins.title');
          const initialTab =
            typeof initialTabArg === 'string' && initialTabArg ? initialTabArg : undefined;
          const seq = ++modalOpenSeq;
          modalHost?.open({
            id: 'modal.plugin-manager',
            title: title === 'plugins.title' ? '插件管理中心' : title,
            width: 'xl',
            render: () => (
              <PluginManagerModal
                key={`${initialTab ?? 'installed'}-${seq}`}
                ctx={ctx}
                initialTab={initialTab}
              />
            ),
          });
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('plugins.openManager', 'CmdOrCtrl+Shift+X', {
        pluginId: manifest.id,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'plugins.loadExternalDir', title: '加载本地外部插件目录…', category: '插件' },
        async (dirArg?: unknown, optsArg?: unknown) => {
          const desktop = ctx.services.tryGet(DesktopBridgeToken);
          const dir =
            typeof dirArg === 'string' && dirArg
              ? dirArg
              : await desktop?.pickPluginDirectoryDialog();
          if (!dir) return;
          const opts =
            optsArg && typeof optsArg === 'object'
              ? (optsArg as { persistDir?: boolean; silent?: boolean })
              : {};
          const count = await loadExternalFromDir(dir, {
            persistDir: opts.persistDir !== false,
          });
          if (!opts.silent) {
            const isEnNow = ctx.i18n.getLocale().startsWith('en');
            if (count > 0) {
              ctx.notifications.notify(
                'success',
                isEnNow ? `Loaded ${count} external plugin(s)` : `成功加载 ${count} 个外部插件`,
              );
            } else {
              ctx.notifications.notify(
                'warning',
                isEnNow
                  ? 'No valid Looma plugin with manifest.json found in this folder'
                  : '该目录下未发现包含 manifest.json 的有效 Looma 插件',
              );
            }
          }
        },
        manifest.id,
      ),
    );
  },
};
