import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  BadgeCheck,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderArchive,
  Globe,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  DesktopBridgeToken,
  LOOMA_SDK_API_VERSION,
  PluginManagerToken,
  type IPlugin,
  type LocalZipInspectResult,
  type MarketplaceCategory,
  type MarketplacePluginEntry,
  type MarketplaceRegistryIndex,
  type PluginCapability,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { useLoomaRevision } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'official.marketplace',
  name: '官方 GitHub 插件市场',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  engines: { looma: '^1.0.0' },
  kind: 'builtin',
  main: 'src/index.tsx',
  description:
    '在软件内浏览、搜索、SHA-256 校验安装、免重启热更新与安全卸载 GitHub 官方及社区插件，支持国内 CDN 镜像加速与本地 .zip 离线导入；禁用本插件后软件恢复 100% 离线。',
  author: 'Looma Core',
  license: 'MIT',
  capabilities: ['ui.slot', 'net.fetch'],
  defaultEnabled: true,
  essentialInSafeMode: false,
};

export const DEFAULT_JSDELIVR_REGISTRY_URL =
  'https://cdn.jsdelivr.net/gh/Jasper-Zou/looma-registry@main/registry.json';
export const DEFAULT_GITHUB_REGISTRY_URL =
  'https://raw.githubusercontent.com/Jasper-Zou/looma-registry/main/registry.json';

type RegistrySourceMode = 'auto' | 'jsdelivr' | 'github' | 'custom';

const HIGH_RISK_CAPS = new Set<PluginCapability>([
  'vfs.write',
  'ui.shell',
  'command.deeplink',
  'net.fetch',
]);

const CAPABILITY_LABELS: Record<PluginCapability, { readonly zh: string; readonly en: string }> = {
  'style.tokens': { zh: '注册主题配色与作用域样式', en: 'Register themes & scoped CSS' },
  'ui.slot': {
    zh: '在标题栏/侧栏/状态栏/右键菜单添加入口',
    en: 'Add UI slot & context menu items',
  },
  'ui.shell': { zh: '接管或重构整个窗口外壳界面', en: 'Take over full workbench shell UI' },
  'doc.widget': {
    zh: '在正文渲染交互微件、斜杠菜单或划词气泡',
    en: 'Render interactive doc widgets & menus',
  },
  'doc.pipeline': { zh: '参与 Markdown 预览渲染管线', en: 'Hook into Markdown preview pipeline' },
  'view.provider': {
    zh: '为指定文件后缀提供自定义编辑器/视角',
    en: 'Provide custom file view/editor',
  },
  'vfs.read': { zh: '读取已打开工作区内的文件内容', en: 'Read files in authorized workspace' },
  'vfs.write': {
    zh: '新建、修改或删除已打开工作区内的文件',
    en: 'Create, modify, or delete workspace files',
  },
  'index.extract': { zh: '向共享工作区增量索引提取数据', en: 'Extract data into workspace index' },
  'command.deeplink': {
    zh: '将命令暴露给外部 looma:// 协议调用',
    en: 'Expose commands to looma:// deep links',
  },
  'net.fetch': { zh: '发起受控 HTTPS 网络请求', en: 'Make controlled HTTPS network requests' },
};

export function compareSemVer(a: string, b: string): number {
  const parse = (
    v: string,
  ): { readonly core: [number, number, number]; readonly pre: string[] } => {
    const clean = v.trim().replace(/^v/i, '').split('+')[0] ?? '';
    const dash = clean.indexOf('-');
    const corePart = dash >= 0 ? clean.slice(0, dash) : clean;
    const prePart = dash >= 0 ? clean.slice(dash + 1) : '';
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(corePart);
    const core: [number, number, number] = m
      ? [Number(m[1]), Number(m[2]), Number(m[3])]
      : [0, 0, 0];
    const pre = prePart ? prePart.split('.').filter(Boolean) : [];
    return { core, pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa.core[i]! !== pb.core[i]!) return pa.core[i]! > pb.core[i]! ? 1 : -1;
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    const ia = pa.pre[i];
    const ib = pb.pre[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    const na = /^\d+$/.test(ia);
    const nb = /^\d+$/.test(ib);
    if (na && nb) {
      const diff = Number(ia) - Number(ib);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (na !== nb) {
      return na ? -1 : 1;
    } else if (ia !== ib) {
      return ia > ib ? 1 : -1;
    }
  }
  return 0;
}

function isSimpleApiCompatible(range: string, sdkVer = LOOMA_SDK_API_VERSION): boolean {
  const req = range.trim();
  if (!req || req === '*') return true;
  const parse = (v: string): [number, number, number] | null => {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const sdk = parse(sdkVer);
  if (!sdk) return false;
  if (req.startsWith('^')) {
    const t = parse(req.slice(1));
    if (!t || sdk[0] !== t[0]) return false;
    if (sdk[1] !== t[1]) return sdk[1] > t[1];
    return sdk[2] >= t[2];
  }
  if (req.startsWith('~')) {
    const t = parse(req.slice(1));
    return Boolean(t && sdk[0] === t[0] && sdk[1] === t[1] && sdk[2] >= t[2]);
  }
  if (req.startsWith('>=')) {
    const t = parse(req.slice(2));
    if (!t) return false;
    return compareSemVer(sdkVer, req.slice(2)) >= 0;
  }
  return compareSemVer(sdkVer, req) === 0;
}

export function resolveRegistryUrls(
  mode: RegistrySourceMode,
  customUrl?: string,
): ReadonlyArray<string> {
  const custom = (customUrl ?? '').trim();
  if (mode === 'custom' && custom) return [custom];
  if (mode === 'github') return [DEFAULT_GITHUB_REGISTRY_URL, DEFAULT_JSDELIVR_REGISTRY_URL];
  if (mode === 'jsdelivr') return [DEFAULT_JSDELIVR_REGISTRY_URL, DEFAULT_GITHUB_REGISTRY_URL];
  return [DEFAULT_JSDELIVR_REGISTRY_URL, DEFAULT_GITHUB_REGISTRY_URL];
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type ConsentState =
  | {
      readonly kind: 'single';
      readonly entry: MarketplacePluginEntry;
      readonly mode: 'install' | 'update';
      readonly prevCaps: ReadonlySet<string>;
    }
  | {
      readonly kind: 'batch-update';
      readonly items: ReadonlyArray<{
        readonly entry: MarketplacePluginEntry;
        readonly prevCaps: ReadonlySet<string>;
      }>;
    }
  | {
      readonly kind: 'local-zip';
      readonly inspected: LocalZipInspectResult;
      readonly prevCaps: ReadonlySet<string>;
    };

interface MarketplaceActionBridge {
  inspectLocalZip?: (explicitZipPath?: string) => Promise<void>;
  pendingLocalZipPath?: string | null;
}

function MarketplacePanel({
  ctx,
  actionBridge,
}: {
  readonly ctx: PluginContext;
  readonly actionBridge: MarketplaceActionBridge;
}): React.ReactElement {
  const pm = ctx.services.tryGet(PluginManagerToken);
  const desktop = ctx.services.tryGet(DesktopBridgeToken);
  const pmRev = useLoomaRevision((cb) => (pm ? pm.onDidChange(cb) : { dispose: () => {} }), pm);
  useLoomaRevision((cb) => ctx.config.onDidChange(cb));
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));

  const isEn = ctx.i18n.getLocale().startsWith('en');
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };

  const sourceMode = (ctx.config.get<RegistrySourceMode>('sourceMode', 'auto') ??
    'auto') as RegistrySourceMode;
  const customRegistryUrl = String(ctx.config.get<string>('customRegistryUrl', '') ?? '');
  const mirrorPrefix = String(ctx.config.get<string>('mirrorPrefix', '') ?? '');

  const [index, setIndex] = useState<MarketplaceRegistryIndex | null>(null);
  const [sourceInfo, setSourceInfo] = useState<{ url: string; fromCache: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<MarketplaceCategory>('all');
  const [officialOnly, setOfficialOnly] = useState(false);
  const [showSourceSettings, setShowSourceSettings] = useState(false);
  const [customUrlDraft, setCustomUrlDraft] = useState(customRegistryUrl);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [pendingConsent, setPendingConsent] = useState<ConsentState | null>(null);
  const [pendingUninstall, setPendingUninstall] = useState<MarketplacePluginEntry | null>(null);
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    setCustomUrlDraft(customRegistryUrl);
  }, [customRegistryUrl]);

  const fetchIndex = async (
    overrideMode?: RegistrySourceMode,
    overrideCustomUrl?: string,
  ): Promise<void> => {
    if (!desktop?.fetchMarketplaceIndex) {
      setLoadError(
        isEn ? 'Desktop marketplace bridge unavailable' : '当前环境不支持插件市场联网能力',
      );
      return;
    }
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const urls = resolveRegistryUrls(
        overrideMode ?? sourceMode,
        overrideCustomUrl ?? customRegistryUrl,
      );
      const res = await desktop.fetchMarketplaceIndex(urls);
      if (seq !== fetchSeqRef.current) return;
      setIndex(res.index);
      setSourceInfo({ url: res.sourceUrl, fromCache: res.fromCache });
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    void fetchIndex();
  }, [sourceMode, customRegistryUrl]);

  const installedMap = useMemo(() => {
    const map = new Map<
      string,
      {
        version: string;
        status: string;
        kind: string;
        capabilities: ReadonlyArray<PluginCapability>;
      }
    >();
    for (const info of pm?.listPlugins() ?? []) {
      map.set(info.manifest.id, {
        version: info.manifest.version,
        status: info.status,
        kind: info.manifest.kind,
        capabilities: info.manifest.capabilities ?? [],
      });
    }
    return map;
  }, [pm, pmRev]);

  const updatableEntries = useMemo(() => {
    if (!index) return [];
    return index.plugins.filter((entry) => {
      const inst = installedMap.get(entry.id);
      return Boolean(inst && compareSemVer(entry.latestVersion, inst.version) > 0);
    });
  }, [index, installedMap]);

  const filteredPlugins = useMemo(() => {
    if (!index) return [];
    const q = query.trim().toLowerCase();
    return index.plugins.filter((p) => {
      if (officialOnly && !p.official) return false;
      if (category !== 'all' && p.category !== category) return false;
      if (!q) return true;
      const hay = [
        p.id,
        p.name,
        p.nameEn ?? '',
        p.description,
        p.descriptionEn ?? '',
        p.author,
        ...(p.keywords ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [index, query, category, officialOnly]);

  const executeInstallOrUpdate = async (
    entry: MarketplacePluginEntry,
    mode: 'install' | 'update',
  ): Promise<void> => {
    if (!desktop?.installMarketplacePlugin || !pm) return;
    setPendingConsent(null);
    setBusyPluginId(entry.id);
    const hadActive = pm.getPluginInfo(entry.id)?.status === 'active';
    try {
      if (hadActive) {
        await pm.deactivate(entry.id);
      }

      const installed = await desktop.installMarketplacePlugin({
        pluginId: entry.id,
        downloadUrl: entry.downloadUrl,
        expectedSha256: entry.sha256,
        expectedVersion: entry.latestVersion,
        expectedCapabilities: entry.capabilities,
        mirrorPrefix: mirrorPrefix.trim() || undefined,
      });

      // Hot-load & activate via PluginManager command (zero restart!)
      await ctx.commands.execute('plugins.loadExternalDir', installed.installDir, {
        persistDir: false,
        silent: true,
      });

      const afterInfo = pm.getPluginInfo(entry.id);
      if (!afterInfo || afterInfo.status !== 'active') {
        // Automatic rollback if an updated plugin fails activation
        if (installed.hadPrevious && installed.backupDir && desktop.rollbackMarketplacePlugin) {
          await desktop.rollbackMarketplacePlugin(entry.id, installed.backupDir);
          await ctx.commands.execute('plugins.loadExternalDir', installed.installDir, {
            persistDir: false,
            silent: true,
          });
          ctx.notifications.notify(
            'error',
            isEn
              ? `Update for "${entry.id}" failed to activate and was rolled back`
              : `更新插件「${entry.name}」激活失败，已自动回滚至旧版本`,
            { detail: afterInfo?.error },
          );
          return;
        }
        ctx.notifications.notify(
          'warning',
          isEn
            ? `Installed "${entry.id}" but activation reported an error`
            : `已下载插件「${entry.name}」，但激活时出现异常`,
          { detail: afterInfo?.error },
        );
        return;
      }

      if (installed.backupDir && desktop.cleanupMarketplaceBackup) {
        await desktop.cleanupMarketplaceBackup(installed.backupDir);
      }
      ctx.notifications.notify(
        'success',
        mode === 'update'
          ? isEn
            ? `Updated "${entry.nameEn ?? entry.name}" to v${installed.version}`
            : `已将「${entry.name}」热更新至 v${installed.version}`
          : isEn
            ? `Installed and activated "${entry.nameEn ?? entry.name}" v${installed.version}`
            : `已安装并立即启用「${entry.name}」v${installed.version}`,
      );
    } catch (err) {
      if (hadActive && pm.getPluginInfo(entry.id)?.status !== 'active') {
        try {
          await pm.activate(entry.id);
        } catch {
          // Best-effort restore of previous active state if download/verification aborted before swap
        }
      }
      ctx.notifications.notify(
        'error',
        isEn ? `Failed to install "${entry.id}"` : `安装插件「${entry.name}」失败`,
        { detail: err instanceof Error ? err.message : String(err) },
      );
    } finally {
      setBusyPluginId(null);
    }
  };

  const handleUninstall = async (entry: MarketplacePluginEntry): Promise<void> => {
    if (!desktop?.uninstallMarketplacePlugin || !pm) return;
    // M1-B1: Guard against uninstalling a plugin currently loaded from a user dev directory (`externalDirs`)
    const currentInfo = pm.getPluginInfo(entry.id);
    if (currentInfo?.sourceDir) {
      const normSrc = currentInfo.sourceDir.replace(/\\/g, '/').toLowerCase();
      const defaultPluginsDir = await desktop.getDefaultPluginsDir();
      const normPluginsRoot = `${defaultPluginsDir.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()}/`;
      if (normPluginsRoot && !normSrc.startsWith(normPluginsRoot)) {
        ctx.notifications.notify(
          'warning',
          isEn
            ? `"${entry.id}" is currently loaded from a local dev directory. Remove that directory from the Installed tab.`
            : `「${entry.name}」当前由本地开发目录加载，请前往「已安装」标签页移除对应开发目录`,
          { detail: currentInfo.sourceDir },
        );
        return;
      }
    }
    setBusyPluginId(entry.id);
    try {
      await pm.unregisterPlugin(entry.id);
      await desktop.uninstallMarketplacePlugin(entry.id);
      ctx.notifications.notify(
        'info',
        isEn ? `Uninstalled "${entry.nameEn ?? entry.name}"` : `已卸载插件「${entry.name}」`,
      );
    } catch (err) {
      ctx.notifications.notify(
        'error',
        isEn ? `Failed to uninstall "${entry.id}"` : `卸载插件失败`,
        { detail: err instanceof Error ? err.message : String(err) },
      );
    } finally {
      setBusyPluginId(null);
    }
  };

  const handleImportLocalZip = async (explicitZipPath?: string): Promise<void> => {
    if (!desktop?.inspectLocalPluginZip) return;
    setBusyPluginId('__local_zip__');
    try {
      const inspected = await desktop.inspectLocalPluginZip(explicitZipPath);
      if (!inspected) return;
      const existing = pm?.getPluginInfo(inspected.manifest.id);
      const prevCaps = new Set<string>(existing?.manifest.capabilities ?? []);
      setPendingConsent({ kind: 'local-zip', inspected, prevCaps });
    } catch (err) {
      ctx.notifications.notify(
        'error',
        isEn ? 'Failed to inspect local .zip plugin' : '离线检查 .zip 插件失败',
        { detail: err instanceof Error ? err.message : String(err) },
      );
    } finally {
      setBusyPluginId(null);
    }
  };

  const executeConfirmLocalZip = async (inspected: LocalZipInspectResult): Promise<void> => {
    if (!desktop?.confirmInstallLocalZip || !pm) return;
    setPendingConsent(null);
    const pluginId = inspected.manifest.id;
    setBusyPluginId(pluginId);
    const hadActive = pm.getPluginInfo(pluginId)?.status === 'active';
    try {
      if (hadActive) {
        await pm.deactivate(pluginId);
      }
      const installed = await desktop.confirmInstallLocalZip(
        inspected.zipPath,
        inspected.sha256,
        inspected.manifest.capabilities ?? [],
      );
      await ctx.commands.execute('plugins.loadExternalDir', installed.installDir, {
        persistDir: false,
        silent: true,
      });
      const afterInfo = pm.getPluginInfo(pluginId);
      if (!afterInfo || afterInfo.status !== 'active') {
        if (installed.hadPrevious && installed.backupDir && desktop.rollbackMarketplacePlugin) {
          await desktop.rollbackMarketplacePlugin(pluginId, installed.backupDir);
          await ctx.commands.execute('plugins.loadExternalDir', installed.installDir, {
            persistDir: false,
            silent: true,
          });
          ctx.notifications.notify(
            'error',
            isEn
              ? `Local import "${pluginId}" failed to activate and was rolled back`
              : `导入插件「${inspected.manifest.name}」激活失败，已自动回滚`,
            { detail: afterInfo?.error },
          );
          return;
        }
      }
      if (installed.backupDir && desktop.cleanupMarketplaceBackup) {
        await desktop.cleanupMarketplaceBackup(installed.backupDir);
      }
      ctx.notifications.notify(
        'success',
        isEn
          ? `Imported & activated "${installed.manifest.name}" v${installed.version}`
          : `已离线导入并启用「${installed.manifest.name}」v${installed.version}`,
      );
    } catch (err) {
      if (hadActive && pm.getPluginInfo(pluginId)?.status !== 'active') {
        try {
          await pm.activate(pluginId);
        } catch {
          // Best-effort restore
        }
      }
      ctx.notifications.notify(
        'error',
        isEn ? 'Failed to import local .zip plugin' : '离线导入 .zip 插件失败',
        { detail: err instanceof Error ? err.message : String(err) },
      );
    } finally {
      setBusyPluginId(null);
    }
  };

  useEffect(() => {
    actionBridge.inspectLocalZip = handleImportLocalZip;
    if (actionBridge.pendingLocalZipPath !== undefined) {
      const pendingPath = actionBridge.pendingLocalZipPath ?? undefined;
      actionBridge.pendingLocalZipPath = undefined;
      void handleImportLocalZip(pendingPath);
    }
    return () => {
      if (actionBridge.inspectLocalZip === handleImportLocalZip) {
        actionBridge.inspectLocalZip = undefined;
      }
    };
  });

  const applyCustomUrl = (): void => {
    const trimmed = customUrlDraft.trim();
    ctx.config.set('customRegistryUrl', trimmed);
    if (trimmed === customRegistryUrl) {
      void fetchIndex('custom', trimmed);
    }
  };

  const categories: ReadonlyArray<{ readonly id: MarketplaceCategory; readonly label: string }> = [
    { id: 'all', label: tr('market.cat.all', '全部') },
    { id: 'editor', label: tr('market.cat.editor', '编辑器') },
    { id: 'theme', label: tr('market.cat.theme', '主题外观') },
    { id: 'shell', label: tr('market.cat.shell', '整窗外壳') },
    { id: 'living-doc', label: tr('market.cat.livingDoc', '活文档') },
    { id: 'productivity', label: tr('market.cat.productivity', '效率工具') },
    { id: 'other', label: tr('market.cat.other', '其他') },
  ];

  return (
    <div className="flex flex-col gap-3" data-looma-marketplace="true">
      {/* Top Controls: Search + Import Local ZIP + Source/Mirror + Refresh */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr('market.searchPlaceholder', '搜索插件市场（名称、作者、关键词）…')}
          className="min-w-[200px] flex-1 rounded-md px-3 py-1.5 text-xs outline-none"
          style={{
            background: 'var(--looma-bg-canvas)',
            border: '1px solid var(--looma-border-strong)',
            color: 'var(--looma-fg-primary)',
          }}
        />

        {updatableEntries.length > 0 && (
          <button
            type="button"
            disabled={busyPluginId !== null}
            data-looma-market-update-all="true"
            onClick={() =>
              setPendingConsent({
                kind: 'batch-update',
                items: updatableEntries.map((entry) => ({
                  entry,
                  prevCaps: new Set<string>(installedMap.get(entry.id)?.capabilities ?? []),
                })),
              })
            }
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium disabled:opacity-50"
            style={{
              background: 'rgba(22, 163, 74, 0.16)',
              color: 'var(--looma-success, #16A34A)',
            }}
          >
            <ArrowUpCircle size={13} />
            {tr('market.updateAll', '一键更新全部')} ({updatableEntries.length})
          </button>
        )}

        <button
          type="button"
          disabled={busyPluginId !== null}
          onClick={() => void handleImportLocalZip()}
          data-looma-market-import-zip="true"
          className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--looma-bg-hover)] disabled:opacity-50"
          style={{
            background: 'var(--looma-bg-sidebar)',
            border: '1px solid var(--looma-border-subtle)',
            color: 'var(--looma-fg-primary)',
          }}
        >
          <FolderArchive size={13} /> {tr('market.importZip', '本地 .zip 安装')}
        </button>

        <button
          type="button"
          onClick={() => setShowSourceSettings((v) => !v)}
          className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--looma-bg-hover)]"
          style={{
            background: showSourceSettings ? 'var(--looma-accent-soft)' : 'var(--looma-bg-sidebar)',
            color: showSourceSettings ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
            border: '1px solid var(--looma-border-subtle)',
          }}
        >
          <Settings2 size={13} /> {tr('market.sources', '镜像源')}
        </button>

        <button
          type="button"
          disabled={loading}
          onClick={() => void fetchIndex()}
          className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--looma-bg-hover)] disabled:opacity-50"
          style={{
            background: 'var(--looma-bg-sidebar)',
            border: '1px solid var(--looma-border-subtle)',
            color: 'var(--looma-fg-secondary)',
          }}
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          {tr('market.refresh', '刷新')}
        </button>
      </div>

      {/* Mirror & Registry Source Config Drawer */}
      {showSourceSettings && (
        <div
          className="flex flex-col gap-2.5 rounded-lg p-3 text-xs"
          style={{
            background: 'var(--looma-bg-sidebar)',
            border: '1px solid var(--looma-border-subtle)',
          }}
          data-looma-market-sources="true"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium" style={{ color: 'var(--looma-fg-secondary)' }}>
              {tr('market.sourceMode', '索引源策略：')}
            </span>
            {(
              [
                {
                  id: 'auto',
                  label: isEn ? 'Auto (jsDelivr → GitHub)' : '自动（jsDelivr CDN 优先）',
                },
                { id: 'jsdelivr', label: 'jsDelivr CDN' },
                { id: 'github', label: 'GitHub Raw' },
                { id: 'custom', label: isEn ? 'Custom URL' : '自定义源' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => ctx.config.set('sourceMode', opt.id)}
                className="rounded px-2 py-1 text-[11px]"
                style={{
                  background:
                    sourceMode === opt.id ? 'var(--looma-accent)' : 'var(--looma-bg-elevated)',
                  color:
                    sourceMode === opt.id ? 'var(--looma-accent-fg)' : 'var(--looma-fg-secondary)',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {sourceMode === 'custom' && (
            <div className="flex items-center gap-2">
              <span className="shrink-0" style={{ color: 'var(--looma-fg-muted)' }}>
                {tr('market.customUrl', '索引 JSON URL：')}
              </span>
              <input
                value={customUrlDraft}
                onChange={(e) => setCustomUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyCustomUrl();
                }}
                placeholder="https://example.com/looma-registry/registry.json"
                data-looma-market-custom-url="true"
                className="min-w-0 flex-1 rounded px-2.5 py-1 font-mono text-[11px] outline-none"
                style={{
                  background: 'var(--looma-bg-canvas)',
                  border: '1px solid var(--looma-border-strong)',
                  color: 'var(--looma-fg-primary)',
                }}
              />
              <button
                type="button"
                data-looma-market-apply-url="true"
                onClick={applyCustomUrl}
                className="rounded px-2.5 py-1 text-[11px] font-medium"
                style={{
                  background: 'var(--looma-accent)',
                  color: 'var(--looma-accent-fg)',
                }}
              >
                {tr('market.apply', '应用')}
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
            <span className="shrink-0" style={{ color: 'var(--looma-fg-muted)' }}>
              {tr('market.mirrorPrefix', '下载加速前缀（可选）：')}
            </span>
            <input
              value={mirrorPrefix}
              onChange={(e) => ctx.config.set('mirrorPrefix', e.target.value)}
              placeholder="https://your-github-mirror.example.com/"
              className="min-w-0 flex-1 rounded px-2.5 py-1 font-mono text-[11px] outline-none"
              style={{
                background: 'var(--looma-bg-canvas)',
                border: '1px solid var(--looma-border-strong)',
                color: 'var(--looma-fg-primary)',
              }}
            />
          </div>
        </div>
      )}

      {/* Category Filter Strip + Official Only Toggle + Active Source Status */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className="rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors"
              style={{
                background: category === cat.id ? 'var(--looma-accent-soft)' : 'transparent',
                color: category === cat.id ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
              }}
            >
              {cat.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setOfficialOnly((v) => !v)}
            className="ml-1 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
            style={{
              background: officialOnly
                ? 'color-mix(in srgb, var(--looma-tok-func, #0369A1) 15%, transparent)'
                : 'var(--looma-bg-sidebar)',
              color: officialOnly ? 'var(--looma-tok-func, #0369A1)' : 'var(--looma-fg-muted)',
              border: '1px solid var(--looma-border-subtle)',
            }}
          >
            <BadgeCheck size={12} /> {tr('market.officialOnly', '仅看官方')}
          </button>
        </div>

        {sourceInfo && (
          <span
            className="inline-flex items-center gap-1 text-[10px]"
            style={{ color: 'var(--looma-fg-muted)' }}
            title={sourceInfo.url}
          >
            <Globe size={11} />
            {sourceInfo.fromCache
              ? tr('market.cachedOffline', '离线缓存')
              : sourceInfo.url.includes('jsdelivr')
                ? 'jsDelivr CDN'
                : sourceInfo.url.includes('githubusercontent')
                  ? 'GitHub'
                  : tr('market.customSource', '自定义源')}
          </span>
        )}
      </div>

      {/* Uninstall Confirmation Banner (P2-8) */}
      {pendingUninstall && (
        <div
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg p-3 text-xs shadow-sm"
          style={{
            background: 'rgba(220, 38, 38, 0.10)',
            border: '1px solid rgba(220, 38, 38, 0.35)',
            color: 'var(--looma-fg-primary)',
          }}
          data-looma-market-uninstall-confirm={pendingUninstall.id}
        >
          <span>
            {isEn
              ? `Uninstall "${pendingUninstall.nameEn ?? pendingUninstall.name}" (${pendingUninstall.id}) and remove its installed files?`
              : `确定要卸载插件「${pendingUninstall.name}」（${pendingUninstall.id}）并移除已安装文件吗？`}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-looma-market-cancel-uninstall="true"
              onClick={() => setPendingUninstall(null)}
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
              data-looma-market-confirm-uninstall="true"
              onClick={() => {
                const target = pendingUninstall;
                setPendingUninstall(null);
                void handleUninstall(target);
              }}
              className="rounded px-2.5 py-1 text-[11px] font-medium"
              style={{
                background: 'var(--looma-danger, #DC2626)',
                color: '#FFFFFF',
              }}
            >
              {tr('plugins.confirmUninstall', '确认卸载')}
            </button>
          </div>
        </div>
      )}

      {/* Permission & SHA-256 Consent Dialog Banner (M1-S2: single, batch-update & local .zip) */}
      {pendingConsent && (
        <div
          className="flex flex-col gap-2.5 rounded-lg p-3.5 text-xs shadow-sm"
          style={{
            background: 'var(--looma-bg-elevated)',
            border: '1px solid var(--looma-accent)',
          }}
          data-looma-market-consent={
            pendingConsent.kind === 'single'
              ? pendingConsent.entry.id
              : pendingConsent.kind === 'local-zip'
                ? pendingConsent.inspected.manifest.id
                : 'batch-update'
          }
        >
          {pendingConsent.kind === 'batch-update' ? (
            <>
              <div className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck size={15} style={{ color: 'var(--looma-accent)' }} />
                <span>
                  {tr('market.consentBatchTitle', '批量更新权限确认')} (
                  {pendingConsent.items.length})
                </span>
              </div>
              <div className="flex max-h-40 flex-col gap-2 overflow-y-auto">
                {pendingConsent.items.map(({ entry, prevCaps }) => (
                  <div
                    key={entry.id}
                    className="rounded p-2"
                    style={{
                      background: 'var(--looma-bg-canvas)',
                      border: '1px solid var(--looma-border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 font-medium">
                      <span>
                        {isEn ? (entry.nameEn ?? entry.name) : entry.name} (v{entry.latestVersion})
                      </span>
                      <span
                        className="font-mono text-[10px]"
                        style={{ color: 'var(--looma-fg-muted)' }}
                      >
                        SHA-256: {entry.sha256.slice(0, 12)}…
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {entry.capabilities.length === 0 ? (
                        <span className="text-[10px]" style={{ color: 'var(--looma-fg-muted)' }}>
                          {tr(
                            'market.noExtraCaps',
                            '该插件不申请任何特权能力（仅基础命令与通知）。',
                          )}
                        </span>
                      ) : (
                        entry.capabilities.map((cap) => {
                          const isNew = !prevCaps.has(cap);
                          const highRisk = HIGH_RISK_CAPS.has(cap);
                          return (
                            <span
                              key={cap}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px]"
                              style={{
                                background:
                                  isNew || highRisk
                                    ? 'rgba(217, 119, 6, 0.16)'
                                    : 'var(--looma-bg-sidebar)',
                                color:
                                  isNew || highRisk
                                    ? 'var(--looma-warning, #D97706)'
                                    : 'var(--looma-fg-secondary)',
                              }}
                            >
                              {cap}
                              {isNew && ` · +${tr('market.newCapBadge', '新增权限')}`}
                            </span>
                          );
                        })
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingConsent(null)}
                  className="rounded-md px-3 py-1 text-xs hover:bg-[var(--looma-bg-hover)]"
                  style={{
                    border: '1px solid var(--looma-border-strong)',
                    color: 'var(--looma-fg-secondary)',
                  }}
                >
                  {tr('dialog.cancel', '取消')}
                </button>
                <button
                  type="button"
                  data-looma-market-confirm-install="true"
                  onClick={async () => {
                    const batch = pendingConsent.items;
                    setPendingConsent(null);
                    for (const item of batch) {
                      await executeInstallOrUpdate(item.entry, 'update');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md px-3.5 py-1 text-xs font-medium"
                  style={{ background: 'var(--looma-accent)', color: 'var(--looma-accent-fg)' }}
                >
                  <Download size={12} />
                  {tr('market.confirmBatchUpdate', '确认权限并全部更新')}
                </button>
              </div>
            </>
          ) : (
            (() => {
              const isLocal = pendingConsent.kind === 'local-zip';
              const titleText = isLocal
                ? `${tr('market.consentLocalZipTitle', '本地 .zip 插件权限确认：')}${pendingConsent.inspected.manifest.name} (v${pendingConsent.inspected.manifest.version})`
                : `${pendingConsent.mode === 'update' ? tr('market.consentUpdateTitle', '确认更新插件权限：') : tr('market.consentInstallTitle', '安装前透明权限确认：')}${isEn ? (pendingConsent.entry.nameEn ?? pendingConsent.entry.name) : pendingConsent.entry.name} (v${pendingConsent.entry.latestVersion})`;
              const sha256 = isLocal
                ? pendingConsent.inspected.sha256
                : pendingConsent.entry.sha256;
              const caps = isLocal
                ? (pendingConsent.inspected.manifest.capabilities ?? [])
                : pendingConsent.entry.capabilities;
              const isUpgrade = isLocal
                ? installedMap.has(pendingConsent.inspected.manifest.id)
                : pendingConsent.mode === 'update';
              const prevCaps = pendingConsent.prevCaps;

              return (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <ShieldCheck size={15} style={{ color: 'var(--looma-accent)' }} />
                      <span>{titleText}</span>
                    </div>
                    <span
                      className="font-mono text-[10px]"
                      style={{ color: 'var(--looma-fg-muted)' }}
                    >
                      SHA-256: {sha256.slice(0, 14)}…
                    </span>
                  </div>

                  <div className="flex flex-col gap-1">
                    {caps.length === 0 ? (
                      <div className="text-[11px]" style={{ color: 'var(--looma-fg-muted)' }}>
                        {tr('market.noExtraCaps', '该插件不申请任何特权能力（仅基础命令与通知）。')}
                      </div>
                    ) : (
                      caps.map((cap) => {
                        const highRisk = HIGH_RISK_CAPS.has(cap);
                        const isNew = isUpgrade && !prevCaps.has(cap);
                        const meta = CAPABILITY_LABELS[cap];
                        return (
                          <div key={cap} className="flex items-center gap-2 text-[11px]">
                            {highRisk || isNew ? (
                              <ShieldAlert
                                size={13}
                                style={{ color: 'var(--looma-warning, #D97706)' }}
                              />
                            ) : (
                              <CheckCircle2
                                size={13}
                                style={{ color: 'var(--looma-success, #16A34A)' }}
                              />
                            )}
                            <code
                              className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                              style={{
                                background:
                                  highRisk || isNew
                                    ? 'rgba(217, 119, 6, 0.14)'
                                    : 'var(--looma-bg-sidebar)',
                                color:
                                  highRisk || isNew
                                    ? 'var(--looma-warning, #D97706)'
                                    : 'var(--looma-fg-secondary)',
                              }}
                            >
                              {cap}
                            </code>
                            {isNew && (
                              <span
                                className="rounded px-1 py-0.5 text-[10px] font-medium"
                                style={{
                                  background: 'rgba(217, 119, 6, 0.18)',
                                  color: 'var(--looma-warning, #D97706)',
                                }}
                              >
                                +{tr('market.newCapBadge', '新增权限')}
                              </span>
                            )}
                            <span style={{ color: 'var(--looma-fg-secondary)' }}>
                              {meta ? (isEn ? meta.en : meta.zh) : cap}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPendingConsent(null)}
                      className="rounded-md px-3 py-1 text-xs hover:bg-[var(--looma-bg-hover)]"
                      style={{
                        border: '1px solid var(--looma-border-strong)',
                        color: 'var(--looma-fg-secondary)',
                      }}
                    >
                      {tr('dialog.cancel', '取消')}
                    </button>
                    <button
                      type="button"
                      data-looma-market-confirm-install="true"
                      onClick={() => {
                        if (isLocal) {
                          void executeConfirmLocalZip(pendingConsent.inspected);
                        } else {
                          void executeInstallOrUpdate(pendingConsent.entry, pendingConsent.mode);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md px-3.5 py-1 text-xs font-medium"
                      style={{ background: 'var(--looma-accent)', color: 'var(--looma-accent-fg)' }}
                    >
                      <Download size={12} />
                      {isLocal
                        ? tr('market.confirmInstall', '校验 SHA-256 并安装')
                        : pendingConsent.mode === 'update'
                          ? tr('market.confirmUpdate', '校验 SHA-256 并热更新')
                          : tr('market.confirmInstall', '校验 SHA-256 并安装')}
                    </button>
                  </div>
                </>
              );
            })()
          )}
        </div>
      )}

      {/* Error State */}
      {loadError && !index && (
        <div
          className="flex flex-col items-center gap-2 rounded-lg p-6 text-center text-xs"
          style={{
            background: 'var(--looma-bg-canvas)',
            border: '1px solid var(--looma-border-subtle)',
          }}
        >
          <AlertTriangle size={20} style={{ color: 'var(--looma-warning, #D97706)' }} />
          <div className="font-medium">{tr('market.fetchFailed', '暂时无法连接插件市场索引')}</div>
          <div className="max-w-md text-[11px]" style={{ color: 'var(--looma-fg-muted)' }}>
            {loadError}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchIndex()}
              className="rounded-md px-3 py-1 text-xs font-medium"
              style={{ background: 'var(--looma-accent)', color: 'var(--looma-accent-fg)' }}
            >
              {tr('market.retry', '重试连接')}
            </button>
            <button
              type="button"
              onClick={() => void handleImportLocalZip()}
              className="rounded-md px-3 py-1 text-xs font-medium"
              style={{
                background: 'var(--looma-bg-sidebar)',
                border: '1px solid var(--looma-border-subtle)',
              }}
            >
              {tr('market.importZip', '本地 .zip 安装')}
            </button>
          </div>
        </div>
      )}

      {/* Plugin Listing */}
      {!loadError && loading && !index && (
        <div className="py-10 text-center text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
          {tr('market.loading', '正在拉取插件市场目录…')}
        </div>
      )}

      {index && (
        <div className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto pr-1">
          {filteredPlugins.length === 0 ? (
            <div
              className="rounded-lg py-10 text-center text-xs"
              style={{
                background: 'var(--looma-bg-canvas)',
                color: 'var(--looma-fg-muted)',
              }}
            >
              {tr('market.empty', '当前筛选条件下暂无插件')}
            </div>
          ) : (
            filteredPlugins.map((entry) => {
              const inst = installedMap.get(entry.id);
              const isInstalled = Boolean(inst);
              const hasUpdate = Boolean(
                inst && compareSemVer(entry.latestVersion, inst.version) > 0,
              );
              const compatible = isSimpleApiCompatible(entry.apiVersion);
              const isBusy = busyPluginId === entry.id;
              const title = isEn ? (entry.nameEn ?? entry.name) : entry.name;
              const desc = isEn ? (entry.descriptionEn ?? entry.description) : entry.description;

              return (
                <div
                  key={entry.id}
                  data-looma-market-card={entry.id}
                  className="flex flex-col gap-1.5 rounded-lg px-3.5 py-3 text-xs"
                  style={{
                    background: 'var(--looma-bg-canvas)',
                    border: '1px solid var(--looma-border-subtle)',
                  }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold">{title}</span>
                        <span
                          className="font-mono text-[10px]"
                          style={{ color: 'var(--looma-fg-muted)' }}
                        >
                          {entry.id} v{entry.latestVersion}
                        </span>
                        {entry.official ? (
                          <span
                            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              background:
                                'color-mix(in srgb, var(--looma-tok-func, #0369A1) 15%, transparent)',
                              color: 'var(--looma-tok-func, #0369A1)',
                            }}
                          >
                            <BadgeCheck size={10} /> {tr('market.official', '官方')}
                          </span>
                        ) : (
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              background: 'var(--looma-bg-sidebar)',
                              color: 'var(--looma-fg-muted)',
                            }}
                          >
                            {tr('market.community', '社区')}
                          </span>
                        )}
                        {entry.sizeBytes && (
                          <span className="text-[10px]" style={{ color: 'var(--looma-fg-muted)' }}>
                            {formatBytes(entry.sizeBytes)}
                          </span>
                        )}
                        {isInstalled && (
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              background: 'rgba(22, 163, 74, 0.14)',
                              color: 'var(--looma-success, #16A34A)',
                            }}
                          >
                            {hasUpdate
                              ? `v${inst!.version} → v${entry.latestVersion}`
                              : `${tr('market.installed', '已安装')} v${inst!.version}`}
                          </span>
                        )}
                      </div>

                      <div
                        className="mt-1 text-[11px]"
                        style={{ color: 'var(--looma-fg-secondary)' }}
                      >
                        {desc}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px]" style={{ color: 'var(--looma-fg-muted)' }}>
                          by {entry.author} · {entry.license}
                        </span>
                        {entry.repository && (
                          <button
                            type="button"
                            onClick={() => void desktop?.openExternalUrl(entry.repository)}
                            className="inline-flex items-center gap-0.5 text-[10px] hover:underline"
                            style={{ color: 'var(--looma-accent)' }}
                          >
                            GitHub <ExternalLink size={9} />
                          </button>
                        )}
                        {entry.capabilities.map((cap) => (
                          <span
                            key={cap}
                            className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                            style={{
                              background: HIGH_RISK_CAPS.has(cap)
                                ? 'rgba(217, 119, 6, 0.12)'
                                : 'var(--looma-bg-sidebar)',
                              color: HIGH_RISK_CAPS.has(cap)
                                ? 'var(--looma-warning, #D97706)'
                                : 'var(--looma-fg-muted)',
                              border: '1px solid var(--looma-border-subtle)',
                            }}
                          >
                            {cap}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Action Controls */}
                    <div className="flex shrink-0 items-center gap-1.5">
                      {!compatible ? (
                        <span
                          className="rounded px-2 py-1 text-[10px]"
                          style={{
                            background: 'rgba(220, 38, 38, 0.12)',
                            color: 'var(--looma-danger, #DC2626)',
                          }}
                        >
                          {tr('market.incompatible', '需升级 Looma')} ({entry.apiVersion})
                        </span>
                      ) : hasUpdate ? (
                        <button
                          type="button"
                          disabled={busyPluginId !== null}
                          data-looma-market-update={entry.id}
                          onClick={() =>
                            setPendingConsent({
                              kind: 'single',
                              entry,
                              mode: 'update',
                              prevCaps: new Set<string>(inst?.capabilities ?? []),
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                          style={{
                            background: 'var(--looma-success, #16A34A)',
                            color: '#FFFFFF',
                          }}
                        >
                          <ArrowUpCircle size={12} />
                          {isBusy ? tr('market.updating', '更新中…') : tr('market.update', '更新')}
                        </button>
                      ) : !isInstalled ? (
                        <button
                          type="button"
                          disabled={busyPluginId !== null}
                          data-looma-market-install={entry.id}
                          onClick={() =>
                            setPendingConsent({
                              kind: 'single',
                              entry,
                              mode: 'install',
                              prevCaps: new Set<string>(),
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md px-3 py-1 text-[11px] font-medium disabled:opacity-50"
                          style={{
                            background: 'var(--looma-accent)',
                            color: 'var(--looma-accent-fg)',
                          }}
                        >
                          <Download size={12} />
                          {isBusy
                            ? tr('market.installing', '安装中…')
                            : tr('market.install', '安装')}
                        </button>
                      ) : null}

                      {isInstalled && inst?.kind === 'external' && (
                        <button
                          type="button"
                          disabled={busyPluginId !== null}
                          data-looma-market-uninstall={entry.id}
                          onClick={() => setPendingUninstall(entry)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] hover:bg-[var(--looma-bg-hover)] disabled:opacity-50"
                          style={{
                            color: 'var(--looma-danger, #DC2626)',
                            border: '1px solid var(--looma-border-subtle)',
                          }}
                        >
                          <Trash2 size={11} /> {tr('market.uninstall', '卸载')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    const actionBridge: MarketplaceActionBridge = {};

    // All-is-Plugin: dynamically contribute the Marketplace tab into Plugin Manager
    // When this plugin is disabled, Plugin Manager automatically returns to 100% pure offline local mode!
    ctx.subscriptions.add(
      ctx.slots.register({
        id: 'official.marketplace.tab',
        slot: 'plugin-manager.tab',
        pluginId: manifest.id,
        label: '插件市场',
        order: 20,
        render: () => <MarketplacePanel ctx={ctx} actionBridge={actionBridge} />,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'marketplace.open',
          title: '打开插件市场',
          category: '插件',
          defaultKeybinding: 'CmdOrCtrl+Shift+M',
        },
        async () => {
          if (ctx.commands.has('plugins.openManager')) {
            await ctx.commands.execute('plugins.openManager', 'official.marketplace.tab');
          }
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('marketplace.open', 'CmdOrCtrl+Shift+M', {
        pluginId: manifest.id,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'marketplace.installLocalZip',
          title: '从本地 .zip 归档安装插件…',
          category: '插件',
        },
        async (zipPathArg?: unknown) => {
          const explicitPath =
            typeof zipPathArg === 'string' && zipPathArg ? zipPathArg : undefined;
          // M1-S2: Always inspect & display transparent capability consent dialog before installing local .zip!
          if (actionBridge.inspectLocalZip) {
            await actionBridge.inspectLocalZip(explicitPath);
            return null;
          }
          actionBridge.pendingLocalZipPath = explicitPath ?? null;
          if (ctx.commands.has('plugins.openManager')) {
            await ctx.commands.execute('plugins.openManager', 'official.marketplace.tab');
          }
          return null;
        },
        manifest.id,
      ),
    );

    // Expose a tiny subtle status hint in Settings Center
    ctx.subscriptions.add(
      ctx.settings.registerSection({
        id: 'section.marketplace',
        pluginId: manifest.id,
        title: '插件市场与镜像源',
        order: 45,
        fields: [
          {
            key: 'sourceMode',
            label: '插件索引源策略',
            description: '默认优先使用 jsDelivr CDN 并在失败时自动回退 GitHub Raw',
            kind: 'select',
            defaultValue: 'auto',
            options: [
              { value: 'auto', label: '自动（jsDelivr CDN → GitHub Raw）' },
              { value: 'jsdelivr', label: '仅 jsDelivr CDN 优先' },
              { value: 'github', label: 'GitHub Raw 直连优先' },
              { value: 'custom', label: '自定义索引 JSON URL' },
            ],
          },
          {
            key: 'customRegistryUrl',
            label: '自定义索引 URL',
            description: '仅在策略为「自定义索引 JSON URL」时生效，支持企业内网或私有市场',
            kind: 'string',
            defaultValue: '',
          },
          {
            key: 'mirrorPrefix',
            label: 'GitHub Release 下载加速前缀（可选）',
            description: '如国内直连 GitHub Release 较慢，可填入受信任的 HTTPS 镜像前缀',
            kind: 'string',
            defaultValue: '',
          },
        ],
      }),
    );

    // Disabling this plugin cleanly unregisters the tab, commands, and settings section
  },
};
