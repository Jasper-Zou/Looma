import React, { useMemo, useState } from 'react';
import { Command, FileText, Search } from 'lucide-react';
import {
  ModalHostToken,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { formatShortcutDisplay } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.command-palette',
  name: '命令面板与快速跳文件',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.tsx',
  description: '提供 Ctrl+Shift+P 全局命令面板与 Ctrl+P 文件快速跳转',
  author: 'Looma Core',
  capabilities: ['ui.slot'],
  essentialInSafeMode: true,
};

function fuzzyMatch(text: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = text.toLowerCase();
  if (hay.includes(q)) return true;
  let qi = 0;
  for (let i = 0; i < hay.length && qi < q.length; i++) {
    if (hay[i] === q[qi]) qi++;
  }
  return qi === q.length;
}

function CommandPaletteModal({
  ctx,
  close,
}: {
  readonly ctx: PluginContext;
  readonly close: () => void;
}): React.ReactElement {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };

  const items = useMemo(() => {
    return ctx.commands
      .list()
      .filter((c) => !c.descriptor.hiddenInPalette && ctx.commands.canExecute(c.descriptor.id))
      .map((c) => ({
        ...c,
        displayTitle: tr(`cmd.${c.descriptor.id}`, c.descriptor.title),
        displayCategory: c.descriptor.category
          ? tr(`cmdCat.${c.descriptor.category}`, c.descriptor.category)
          : undefined,
      }))
      .filter((c) =>
        fuzzyMatch(
          `${c.displayCategory ?? ''} ${c.descriptor.category ?? ''} ${c.displayTitle} ${c.descriptor.title} ${c.descriptor.id}`,
          query,
        ),
      )
      .sort((a, b) => a.displayTitle.localeCompare(b.displayTitle, 'zh-CN'));
  }, [ctx, query]);

  const safeIdx = Math.min(selected, Math.max(0, items.length - 1));

  const run = (cmdId: string): void => {
    close();
    void ctx.commands.execute(cmdId).catch((err) => {
      ctx.notifications.notify('error', err instanceof Error ? err.message : String(err));
    });
  };

  return (
    <div className="flex flex-col" data-looma-palette="commands">
      <div
        className="flex items-center gap-2.5 px-4 py-3"
        style={{ borderBottom: '1px solid var(--looma-border-subtle)' }}
      >
        <Command size={15} style={{ color: 'var(--looma-accent)' }} />
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSelected((i) => (items.length ? (i + 1) % items.length : 0));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSelected((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
            } else if (e.key === 'Enter' && items[safeIdx]) {
              e.preventDefault();
              run(items[safeIdx]!.descriptor.id);
            }
          }}
          placeholder={tr('palette.placeholder', '输入命令名称或关键词搜索…')}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          style={{ color: 'var(--looma-fg-primary)' }}
        />
        <span className="text-[11px]" style={{ color: 'var(--looma-fg-muted)' }}>
          {items.length} {tr('palette.count', '条命令')}
        </span>
      </div>

      <div className="max-h-[54vh] overflow-y-auto p-1.5">
        {items.length === 0 ? (
          <div className="py-8 text-center text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
            {tr('palette.empty', '未找到匹配的命令')}
          </div>
        ) : (
          items.map((item, idx) => {
            const combo = ctx.keybindings.getEffectiveCombo(item.descriptor.id);
            const active = idx === safeIdx;
            return (
              <button
                key={item.descriptor.id}
                ref={(el) => {
                  if (active) el?.scrollIntoView({ block: 'nearest' });
                }}
                type="button"
                onMouseEnter={() => setSelected(idx)}
                onClick={() => run(item.descriptor.id)}
                className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs transition-colors"
                style={{
                  background: active ? 'var(--looma-accent-soft)' : 'transparent',
                  color: active ? 'var(--looma-accent)' : 'var(--looma-fg-primary)',
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {item.displayCategory && (
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px]"
                      style={{
                        background: 'var(--looma-bg-sidebar)',
                        color: 'var(--looma-fg-muted)',
                      }}
                    >
                      {item.displayCategory}
                    </span>
                  )}
                  <span className="truncate font-medium">{item.displayTitle}</span>
                  <span className="hidden truncate font-mono text-[10px] opacity-50 sm:inline">
                    {item.descriptor.id}
                  </span>
                </div>
                {combo && (
                  <kbd
                    className="ml-2 shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px]"
                    style={{
                      background: 'var(--looma-bg-sidebar)',
                      color: 'var(--looma-fg-secondary)',
                    }}
                  >
                    {formatShortcutDisplay(combo)}
                  </kbd>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function QuickOpenModal({
  ctx,
  close,
}: {
  readonly ctx: PluginContext;
  readonly close: () => void;
}): React.ReactElement {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };

  const items = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{
      key: string;
      name: string;
      sub: string;
      docId?: string;
      filePath?: string;
    }> = [];

    for (const d of ctx.documents.listDocuments()) {
      const k = (d.filePath ?? d.id).toLowerCase();
      seen.add(k);
      list.push({
        key: k,
        name: d.name,
        sub: d.filePath ?? tr('quickOpen.unsaved', '未保存文档'),
        docId: d.id,
        filePath: d.filePath ?? undefined,
      });
    }

    for (const entry of ctx.workspaceIndex.listEntries()) {
      const k = entry.path.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      list.push({
        key: k,
        name: entry.name,
        sub: entry.path,
        filePath: entry.path,
      });
    }

    return list.filter((item) => fuzzyMatch(`${item.name} ${item.sub}`, query));
  }, [ctx, query]);

  const safeIdx = Math.min(selected, Math.max(0, items.length - 1));

  const openSelected = (item: (typeof items)[number]): void => {
    close();
    if (item.docId) {
      ctx.documents.setActiveDocument(item.docId);
    } else if (item.filePath) {
      void ctx.commands.execute('file.openPath', item.filePath);
    }
  };

  return (
    <div className="flex flex-col" data-looma-palette="quick-open">
      <div
        className="flex items-center gap-2.5 px-4 py-3"
        style={{ borderBottom: '1px solid var(--looma-border-subtle)' }}
      >
        <Search size={15} style={{ color: 'var(--looma-accent)' }} />
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSelected((i) => (items.length ? (i + 1) % items.length : 0));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSelected((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
            } else if (e.key === 'Enter' && items[safeIdx]) {
              e.preventDefault();
              openSelected(items[safeIdx]!);
            }
          }}
          placeholder={tr('quickOpen.placeholder', '输入文件名快速跳转…')}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          style={{ color: 'var(--looma-fg-primary)' }}
        />
      </div>

      <div className="max-h-[54vh] overflow-y-auto p-1.5">
        {items.length === 0 ? (
          <div className="py-8 text-center text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
            {tr('quickOpen.empty', '没有匹配的文件')}
          </div>
        ) : (
          items.map((item, idx) => {
            const active = idx === safeIdx;
            return (
              <button
                key={item.key}
                ref={(el) => {
                  if (active) el?.scrollIntoView({ block: 'nearest' });
                }}
                type="button"
                onMouseEnter={() => setSelected(idx)}
                onClick={() => openSelected(item)}
                className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs transition-colors"
                style={{
                  background: active ? 'var(--looma-accent-soft)' : 'transparent',
                  color: active ? 'var(--looma-accent)' : 'var(--looma-fg-primary)',
                }}
              >
                <FileText size={14} className="shrink-0 opacity-75" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{item.name}</div>
                  <div className="truncate text-[10px]" style={{ color: 'var(--looma-fg-muted)' }}>
                    {item.sub}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'palette.openCommands',
          title: '打开命令面板',
          category: '导航',
          defaultKeybinding: 'CmdOrCtrl+Shift+P',
        },
        () => {
          const modalHost = ctx.services.tryGet(ModalHostToken);
          modalHost?.open({
            id: 'modal.command-palette',
            width: 'md',
            bare: true,
            render: (close) => <CommandPaletteModal ctx={ctx} close={close} />,
          });
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('palette.openCommands', 'CmdOrCtrl+Shift+P', {
        pluginId: manifest.id,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'palette.quickOpen',
          title: '快速打开文件',
          category: '导航',
          defaultKeybinding: 'CmdOrCtrl+P',
        },
        () => {
          const modalHost = ctx.services.tryGet(ModalHostToken);
          modalHost?.open({
            id: 'modal.quick-open',
            width: 'md',
            bare: true,
            render: (close) => <QuickOpenModal ctx={ctx} close={close} />,
          });
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('palette.quickOpen', 'CmdOrCtrl+P', {
        pluginId: manifest.id,
      }),
    );
  },
};
