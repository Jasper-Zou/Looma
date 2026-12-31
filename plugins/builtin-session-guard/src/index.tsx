import React, { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  DesktopBridgeToken,
  VfsServiceToken,
  WorkspaceServiceToken,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { useLoomaRevision } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.session-guard',
  name: '会话恢复、自动保存与外部变更守护',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.tsx',
  description: '自动恢复上次打开文件与文件夹、可选自动保存、崩溃草稿快照以及外部磁盘修改顶部提醒条',
  author: 'Looma Core',
  capabilities: ['ui.slot', 'vfs.read', 'vfs.write'],
  essentialInSafeMode: true,
};

function ExternalChangeBanner({ ctx }: { readonly ctx: PluginContext }): React.ReactElement | null {
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  const readBannerState = (): {
    readonly id: string;
    readonly name: string;
    readonly externalState: 'changed' | 'deleted';
  } | null => {
    const d = ctx.documents.getActiveDocument();
    if (!d || d.externalState === 'clean') return null;
    return { id: d.id, name: d.name, externalState: d.externalState };
  };

  // Isolate from keystroke storms: only re-render when active doc's externalState actually changes (P2-7)
  const [banner, setBanner] = useState(readBannerState);
  useEffect(() => {
    const sync = (): void => {
      const next = readBannerState();
      setBanner((prev) => {
        if (!prev && !next) return prev;
        if (
          prev &&
          next &&
          prev.id === next.id &&
          prev.name === next.name &&
          prev.externalState === next.externalState
        ) {
          return prev;
        }
        return next;
      });
    };
    sync();
    const sub = ctx.documents.onDidChange(sync);
    return () => sub.dispose();
  }, [ctx]);

  if (!banner) return null;
  const isEn = ctx.i18n.getLocale().startsWith('en');
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };

  return (
    <div
      className="flex items-center justify-between gap-3 px-4 py-2 text-xs"
      style={{
        background: 'rgba(217, 119, 6, 0.14)',
        borderBottom: '1px solid rgba(217, 119, 6, 0.35)',
        color: 'var(--looma-warning, #D97706)',
      }}
      data-looma-external-banner="true"
    >
      <div className="flex items-center gap-2 font-medium">
        <AlertTriangle size={14} />
        <span>
          {banner.externalState === 'deleted'
            ? isEn
              ? `"${banner.name}" was deleted or moved outside Looma. Your edits remain in memory.`
              : `文件「${banner.name}」已在外部被删除或移动，当前编辑内容仍保留在内存中。`
            : isEn
              ? `"${banner.name}" was modified on disk by another program.`
              : `文件「${banner.name}」已在磁盘上被其他程序修改。`}
        </span>
      </div>
      <div className="flex items-center gap-2">
        {banner.externalState === 'changed' && (
          <button
            type="button"
            onClick={() => void ctx.commands.execute('file.reload', banner.id)}
            className="inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium"
            style={{ background: 'var(--looma-accent)', color: 'var(--looma-accent-fg)' }}
          >
            <RefreshCw size={12} /> {tr('session.reloadFromDisk', '从磁盘重新加载')}
          </button>
        )}
        <button
          type="button"
          onClick={() => ctx.documents.setExternalState(banner.id, 'clean')}
          className="rounded px-2.5 py-1 font-medium"
          style={{
            background: 'var(--looma-bg-elevated)',
            color: 'var(--looma-fg-primary)',
            border: '1px solid var(--looma-border-subtle)',
          }}
        >
          {tr('session.keepMemory', '保留当前内容')}
        </button>
      </div>
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    const vfs = ctx.services.tryGet(VfsServiceToken);
    const desktop = ctx.services.tryGet(DesktopBridgeToken);

    ctx.subscriptions.add(
      ctx.slots.register({
        id: 'session-guard.external-banner',
        slot: 'main.banner',
        pluginId: manifest.id,
        order: 5,
        render: () => <ExternalChangeBanner ctx={ctx} />,
      }),
    );

    ctx.subscriptions.add(
      ctx.settings.registerSection({
        id: 'section.session',
        pluginId: manifest.id,
        title: '文件与会话守护',
        order: 30,
        fields: [
          {
            key: 'restoreSession',
            label: '启动时恢复上次会话',
            description: '重新打开上次离开时的工作区文件夹与文档列表',
            kind: 'boolean',
            defaultValue: true,
          },
          {
            key: 'autoSave',
            label: '自动保存已绑定路径的文档',
            description: '停止输入 1.2 秒后静默写盘，不弹窗打扰',
            kind: 'boolean',
            defaultValue: false,
          },
        ],
      }),
    );

    // Subscribe to external VFS change notifications
    if (vfs) {
      ctx.subscriptions.add(
        vfs.onExternalChange((event) => {
          const doc = ctx.documents.findByPath(event.path);
          if (!doc) return;
          ctx.documents.setExternalState(doc.id, event.kind);
        }),
      );
    }

    // Debounced auto-save & crash recovery draft persistence (B-07: per-docId timers + session diffing)
    const autoSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
    let lastSessionSignature = '';

    const persistSession = (force = false): void => {
      const workspace = ctx.services.tryGet(WorkspaceServiceToken);
      const payload = {
        workspaceDir: workspace?.getRootDir() ?? null,
        openPaths: ctx.documents
          .listDocuments()
          .map((d) => d.filePath)
          .filter((p): p is string => Boolean(p)),
        activePath: ctx.documents.getActiveDocument()?.filePath ?? null,
      };
      const sig = JSON.stringify(payload);
      if (!force && sig === lastSessionSignature) return;
      lastSessionSignature = sig;
      ctx.config.set('lastSession', payload);
    };

    ctx.subscriptions.add(
      ctx.documents.onDidChange(() => {
        persistSession();

        const openIds = new Set(ctx.documents.listDocuments().map((d) => d.id));
        for (const [id, timer] of autoSaveTimers.entries()) {
          if (!openIds.has(id)) {
            clearTimeout(timer);
            autoSaveTimers.delete(id);
          }
        }
        for (const [id, timer] of draftTimers.entries()) {
          if (!openIds.has(id)) {
            clearTimeout(timer);
            draftTimers.delete(id);
          }
        }

        const active = ctx.documents.getActiveDocument();
        if (!active) return;
        const docId = active.id;

        // Auto-save backed dirty files when enabled (isolated per docId so switching tabs never cancels Doc A)
        if (ctx.config.get<boolean>('autoSave', false) && active.dirty && active.filePath) {
          const prev = autoSaveTimers.get(docId);
          if (prev) clearTimeout(prev);
          autoSaveTimers.set(
            docId,
            setTimeout(() => {
              autoSaveTimers.delete(docId);
              const cur = ctx.documents.getDocument(docId);
              if (cur && cur.dirty && cur.filePath) {
                void ctx.commands.execute('file.save', docId, { silent: true });
              }
            }, 1200),
          );
        }

        // Crash recovery draft snapshot per docId
        if (desktop) {
          const prev = draftTimers.get(docId);
          if (prev) clearTimeout(prev);
          draftTimers.set(
            docId,
            setTimeout(() => {
              draftTimers.delete(docId);
              const cur = ctx.documents.getDocument(docId);
              if (!cur) return;
              if (cur.dirty) {
                void desktop.saveDraft({
                  id: cur.id,
                  filePath: cur.filePath,
                  name: cur.name,
                  content: cur.content,
                  eol: cur.eol,
                  updatedAt: Date.now(),
                });
              } else {
                void desktop.removeDraft(cur.id);
              }
            }, 1500),
          );
        }
      }),
    );

    ctx.subscriptions.add({
      dispose() {
        for (const timer of autoSaveTimers.values()) clearTimeout(timer);
        for (const timer of draftTimers.values()) clearTimeout(timer);
        autoSaveTimers.clear();
        draftTimers.clear();
      },
    });

    // Flush session cleanly via app:before-close event before host confirms window close
    ctx.subscriptions.add(
      ctx.events.onBefore('app:before-close', () => {
        persistSession(true);
      }),
    );

    // Restore previous session (when enabled) AND always recover unsaved crash drafts (Fixes B-07)
    void (async () => {
      if (ctx.config.get<boolean>('restoreSession', true)) {
        const last = ctx.config.get<{
          workspaceDir?: string | null;
          openPaths?: string[];
          activePath?: string | null;
        }>('lastSession');
        const hadDocsBeforeRestore = ctx.documents.listDocuments().length > 0;
        const activeBeforeRestore = ctx.documents.getActiveDocument()?.id ?? null;

        if (last?.workspaceDir) {
          const workspace = ctx.services.tryGet(WorkspaceServiceToken);
          if (workspace && !workspace.getRootDir()) {
            await workspace.setRootDir(last.workspaceDir);
          }
        }
        if (last?.openPaths && last.openPaths.length > 0 && ctx.commands.has('file.openPath')) {
          for (const p of last.openPaths) {
            await ctx.commands.execute('file.openPath', p);
          }
          // Preserve CLI / user-opened document focus if one arrived before async restore completed
          if (hadDocsBeforeRestore && activeBeforeRestore) {
            ctx.documents.setActiveDocument(activeBeforeRestore);
          } else if (last.activePath) {
            const match = ctx.documents.findByPath(last.activePath);
            if (match) ctx.documents.setActiveDocument(match.id);
          }
        }
      }

      // Always recover unsaved crash drafts even when `restoreSession` is disabled (Fixes B-07)
      if (desktop) {
        const drafts = await desktop.listDrafts();
        let recoveredCount = 0;
        for (const draft of drafts) {
          const existing = draft.filePath ? ctx.documents.findByPath(draft.filePath) : undefined;
          if (existing) {
            if (draft.content !== existing.content) {
              ctx.documents.applyTransaction({
                docId: existing.id,
                changes: [{ from: 0, to: existing.content.length, insert: draft.content }],
                origin: 'session-guard:draft-recovery',
                addToHistory: false,
              });
              recoveredCount++;
            }
            await desktop.removeDraft(draft.id);
            continue;
          }
          const opened = ctx.documents.openDocument({
            filePath: draft.filePath,
            name: draft.filePath ? draft.name : `[恢复草稿] ${draft.name}`,
            content: '',
            eol: draft.eol,
            activate: recoveredCount === 0 && ctx.documents.listDocuments().length === 0,
          });
          if (draft.content.length > 0) {
            ctx.documents.applyTransaction({
              docId: opened.id,
              changes: [{ from: 0, to: 0, insert: draft.content }],
              origin: 'session-guard:draft-recovery',
              addToHistory: false,
            });
          }
          await desktop.removeDraft(draft.id);
          recoveredCount++;
        }
        if (recoveredCount > 0) {
          const isEn = ctx.i18n.getLocale().startsWith('en');
          ctx.notifications.notify(
            'info',
            isEn
              ? `Recovered ${recoveredCount} unsaved draft(s) from the previous crash`
              : `已从上次异常退出自动恢复 ${recoveredCount} 份未保存草稿`,
          );
        }
      }
    })();
  },
};
