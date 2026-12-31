import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Crosshair,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  DesktopBridgeToken,
  extractHeadings,
  ModalHostToken,
  normalizePathKey,
  toDisposable,
  VfsServiceToken,
  WorkspaceServiceToken,
  type Disposable,
  type IPlugin,
  type IWorkspaceService,
  type PluginContext,
  type PluginManifest,
  type VfsSearchHit,
  type VfsTreeNode,
} from '@looma/plugin-sdk';
import { formatShortcutDisplay, useLoomaRevision } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.sidebar-explorer',
  name: '静默手风琴三段式左侧栏',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.tsx',
  description:
    '「已打开 / 文件夹」与「大纲」采用稳定上下分区 + 可拖拽分割线，收起文件夹时大纲位置纹丝不动；支持新建/F2重命名/Del回收站/拖拽归档/全文检索',
  author: 'Looma Core',
  capabilities: ['ui.slot', 'vfs.read', 'vfs.write'],
  essentialInSafeMode: true,
};

class WorkspaceServiceImpl implements IWorkspaceService {
  private rootDir: string | null = null;
  private rootName: string | null = null;
  private tree: ReadonlyArray<VfsTreeNode> = [];
  private truncated = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly ctx: PluginContext) {}

  getRootDir(): string | null {
    return this.rootDir;
  }

  getRootName(): string | null {
    return this.rootName;
  }

  getTree(): ReadonlyArray<VfsTreeNode> {
    return this.tree;
  }

  isTruncated(): boolean {
    return this.truncated;
  }

  async setRootDir(dir: string | null): Promise<void> {
    this.rootDir = dir;
    this.ctx.contextKeys.set('folderOpen', Boolean(dir));
    this.ctx.config.set('workspaceDir', dir);
    if (!dir) {
      this.rootName = null;
      this.tree = [];
      this.truncated = false;
      this.ctx.workspaceIndex.clear();
      this.notify();
      return;
    }
    await this.refresh();
  }

  async refresh(): Promise<void> {
    const vfs = this.ctx.services.tryGet(VfsServiceToken);
    if (!this.rootDir || !vfs) return;
    try {
      const extraExtensions = this.ctx.views.list().flatMap((p) => p.supportedExtensions);
      const scan = await vfs.scanDirectory(this.rootDir, { extraExtensions });
      this.rootName = scan.name;
      this.tree = scan.children;
      this.truncated = scan.truncated;
      this.notify();
      void this.syncWorkspaceIndex(scan.children);
    } catch (err) {
      const isEn = this.ctx.i18n.getLocale().startsWith('en');
      this.ctx.notifications.notify(
        'error',
        `${isEn ? 'Failed to scan folder: ' : '扫描文件夹失败：'}${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private async syncWorkspaceIndex(nodes: ReadonlyArray<VfsTreeNode>): Promise<void> {
    const vfs = this.ctx.services.tryGet(VfsServiceToken);
    if (!vfs) return;
    const files: Array<{ path: string; name: string; mtime?: number }> = [];
    const walk = (list: ReadonlyArray<VfsTreeNode>): void => {
      for (const n of list) {
        if (n.type === 'file') files.push({ path: n.path, name: n.name, mtime: n.mtime });
        else if (n.children) walk(n.children);
      }
    };
    walk(nodes);
    const liveKeys = new Set(files.map((f) => normPath(f.path)));
    // Prune orphaned index entries for files deleted or moved externally
    for (const entry of this.ctx.workspaceIndex.listEntries()) {
      if (!liveKeys.has(normPath(entry.path))) {
        this.ctx.workspaceIndex.removeDocument(entry.path);
      }
    }
    for (const file of files.slice(0, 200)) {
      try {
        const existing = this.ctx.workspaceIndex.getEntry(file.path);
        // Zero-read skip whenever scanDirectory's mtime already matches the indexed entry
        if (existing && typeof file.mtime === 'number' && existing.mtime === file.mtime) {
          continue;
        }
        const loaded = await vfs.readFile(file.path);
        if (existing && existing.mtime === loaded.mtime) continue;
        this.ctx.workspaceIndex.indexDocument(file.path, file.name, loaded.content, loaded.mtime);
      } catch {
        // Ignore unreadable or binary files
      }
    }
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}

function normPath(p: string | null | undefined): string {
  return p ? normalizePathKey(p) : '';
}

function filterTreeNodes(nodes: ReadonlyArray<VfsTreeNode>, q: string): VfsTreeNode[] {
  const lower = q.trim().toLowerCase();
  if (!lower) return [...nodes];
  const out: VfsTreeNode[] = [];
  for (const node of nodes) {
    if (node.type === 'file') {
      if (node.name.toLowerCase().includes(lower)) out.push(node);
    } else {
      const matchedChildren = filterTreeNodes(node.children ?? [], lower);
      if (node.name.toLowerCase().includes(lower) || matchedChildren.length > 0) {
        out.push({ ...node, children: matchedChildren });
      }
    }
  }
  return out;
}

function QuietSectionHeader({
  title,
  count,
  collapsed,
  onToggle,
  actions,
}: {
  readonly title: string;
  readonly count?: number;
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly actions?: React.ReactNode;
}): React.ReactElement {
  return (
    <div
      className="group flex h-8 shrink-0 cursor-pointer items-center justify-between rounded-lg px-2 text-xs font-semibold tracking-wide transition-colors hover:bg-[var(--looma-bg-hover)]"
      style={{ color: 'var(--looma-fg-secondary)' }}
      onClick={onToggle}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span style={{ color: 'var(--looma-fg-muted)' }}>
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </span>
        <span className="truncate">{title}</span>
        {typeof count === 'number' && count > 0 && (
          <span
            className="rounded-full px-1.5 py-0.5 text-[11px] leading-none font-medium"
            style={{
              background: 'var(--looma-bg-hover)',
              color: 'var(--looma-fg-muted)',
            }}
          >
            {count}
          </span>
        )}
      </div>
      {/* Quiet hover-reveal actions: zero width taken at rest so folder title stays untruncated */}
      {actions && (
        <div
          className="hidden shrink-0 items-center gap-0.5 group-hover:flex"
          onClick={(e) => e.stopPropagation()}
        >
          {actions}
        </div>
      )}
    </div>
  );
}

interface SidebarController {
  startRename(targetPath: string, currentName: string): void;
  createFileIn(dir: string): Promise<void>;
  createSubfolderIn(dir: string): Promise<void>;
  trashItem(targetPath: string, name: string): Promise<void>;
  locatePath(targetPath: string): void;
}

function SidebarExplorerView({
  ctx,
  workspace,
  controllerRef,
}: {
  readonly ctx: PluginContext;
  readonly workspace: WorkspaceServiceImpl;
  readonly controllerRef: React.MutableRefObject<SidebarController | null>;
}): React.ReactElement {
  // P2-7: Selective document subscription so normal typing NEVER re-renders the entire file tree!
  const getMetaSig = (): string => {
    const active = ctx.documents.getActiveDocument();
    const list = ctx.documents
      .listDocuments()
      .map((d) => `${d.id}:${d.name}:${d.dirty ? 1 : 0}:${d.filePath ?? ''}`)
      .join('|');
    return `${active?.id ?? ''}#${list}`;
  };
  const [, setDocMetaSig] = useState(getMetaSig);
  const [headings, setHeadings] = useState<ReturnType<typeof extractHeadings>>(() => {
    const active = ctx.documents.getActiveDocument();
    return active ? extractHeadings(active.content) : [];
  });

  useEffect(() => {
    let prevMetaSig = getMetaSig();
    let prevDocId = ctx.documents.getActiveDocument()?.id ?? null;
    let prevHeadingsSig = headings.map((h) => `${h.level}:${h.line}:${h.text}`).join('\0');
    let timer: ReturnType<typeof setTimeout> | null = null;

    const refreshHeadings = (): void => {
      const active = ctx.documents.getActiveDocument();
      const next = active ? extractHeadings(active.content) : [];
      const nextSig = next.map((h) => `${h.level}:${h.line}:${h.text}`).join('\0');
      if (nextSig !== prevHeadingsSig) {
        prevHeadingsSig = nextSig;
        setHeadings(next);
      }
    };

    const sub = ctx.documents.onDidChange(() => {
      const nextMetaSig = getMetaSig();
      if (nextMetaSig !== prevMetaSig) {
        prevMetaSig = nextMetaSig;
        setDocMetaSig(nextMetaSig);
      }
      const nextDocId = ctx.documents.getActiveDocument()?.id ?? null;
      if (nextDocId !== prevDocId) {
        prevDocId = nextDocId;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        refreshHeadings();
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        refreshHeadings();
      }, 140);
    });
    return () => {
      sub.dispose();
      if (timer) clearTimeout(timer);
    };
  }, [ctx]);

  useLoomaRevision((cb) => workspace.onDidChange(cb));
  useLoomaRevision((cb) => ctx.layout.onDidChange(cb));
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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchSeqRef = useRef(0);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bp = ctx.layout.getBlueprint();
  const openCollapsed = bp.regions['sidebar.open']?.collapsed ?? false;
  const folderCollapsed = bp.regions['sidebar.folder']?.collapsed ?? false;
  const outlineCollapsed = bp.regions['sidebar.outline']?.collapsed ?? false;
  // Stable percentage ratio for upper files zone vs lower outline zone (MarkPad Invariant #13)
  const splitRatio = Math.max(0.25, Math.min(0.82, bp.regions['sidebar.split']?.ratio ?? 0.58));

  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [dragOverDir, setDragOverDir] = useState<string | null>(null);

  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [fullTextMode, setFullTextMode] = useState(false);
  const [searchHits, setSearchHits] = useState<ReadonlyArray<VfsSearchHit>>([]);
  const [outlineFolded, setOutlineFolded] = useState(false);

  const openDocs = ctx.documents.listDocuments();
  const activeDoc = ctx.documents.getActiveDocument();
  const rootDir = workspace.getRootDir();
  const rootName = workspace.getRootName();
  const rawTree = workspace.getTree();

  const displayedTree = useMemo(
    () => (showSearch && !fullTextMode ? filterTreeNodes(rawTree, searchQuery) : rawTree),
    [rawTree, showSearch, fullTextMode, searchQuery],
  );

  const visibleHeadings = useMemo(
    () => (outlineFolded ? headings.filter((h) => h.level <= 1) : headings),
    [headings, outlineFolded],
  );

  const toggleSection = (key: 'sidebar.open' | 'sidebar.folder' | 'sidebar.outline'): void => {
    const cur = bp.regions[key]?.collapsed ?? false;
    ctx.layout.updateRegion(key, { collapsed: !cur });
  };

  // Drag horizontal divider between Upper Files Zone and Lower Outline Zone (percentage persisted)
  const startVerticalSplitDrag = (e: React.MouseEvent): void => {
    e.preventDefault();
    const box = containerRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const onMove = (ev: MouseEvent): void => {
      const nextRatio = Math.max(0.25, Math.min(0.82, (ev.clientY - rect.top) / rect.height));
      ctx.layout.updateRegion('sidebar.split', {
        visible: true,
        ratio: Math.round(nextRatio * 1000) / 1000,
      });
    };
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const toggleDir = (dirPath: string): void => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const locatePath = (targetPath: string): void => {
    if (!targetPath || !rootDir) return;
    const normTarget = normPath(targetPath);
    const toExpand = new Set(expandedDirs);
    const findAncestors = (nodes: ReadonlyArray<VfsTreeNode>): boolean => {
      for (const n of nodes) {
        if (normPath(n.path) === normTarget) return true;
        if (n.type === 'dir' && n.children && findAncestors(n.children)) {
          toExpand.add(n.path);
          return true;
        }
      }
      return false;
    };
    if (findAncestors(rawTree)) {
      setExpandedDirs(toExpand);
      setSelectedPath(targetPath);
      ctx.layout.updateRegion('sidebar.folder', { collapsed: false });
      requestAnimationFrame(() => {
        const el = containerRef.current?.querySelector<HTMLElement>(
          `[data-looma-tree-path="${CSS.escape(targetPath)}"]`,
        );
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    }
  };

  const locateActiveFile = (): void => {
    if (!activeDoc?.filePath) return;
    locatePath(activeDoc.filePath);
  };

  const createFileIn = async (targetDir: string): Promise<void> => {
    const vfs = ctx.services.tryGet(VfsServiceToken);
    if (!vfs) return;
    try {
      const created = await vfs.createFileInDir(targetDir);
      ctx.documents.openDocument({
        filePath: created.path,
        name: created.name,
        content: created.content,
        eol: created.eol,
        mtime: created.mtime,
        activate: true,
      });
      vfs.watchFile(created.path);
      setExpandedDirs((prev) => new Set(prev).add(targetDir));
      await workspace.refresh();
    } catch (err) {
      ctx.notifications.notify(
        'error',
        `${isEn ? 'Failed to create file: ' : '新建文件失败：'}${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const createSubfolderIn = async (targetDir: string): Promise<void> => {
    const vfs = ctx.services.tryGet(VfsServiceToken);
    if (!vfs) return;
    try {
      const created = await vfs.createFolder(targetDir);
      setExpandedDirs((prev) => new Set(prev).add(targetDir).add(created.path));
      await workspace.refresh();
      setRenamingPath(created.path);
      setRenameDraft(created.name);
    } catch (err) {
      ctx.notifications.notify(
        'error',
        `${isEn ? 'Failed to create folder: ' : '新建文件夹失败：'}${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const pruneIndexUnder = (targetPath: string, isDir: boolean): void => {
    const targetNorm = normPath(targetPath);
    for (const entry of ctx.workspaceIndex.listEntries()) {
      const en = normPath(entry.path);
      if (en === targetNorm || (isDir && en.startsWith(targetNorm + '/'))) {
        ctx.workspaceIndex.removeDocument(entry.path);
      }
    }
  };

  const commitRename = async (): Promise<void> => {
    const target = renamingPath;
    const nextName = renameDraft.trim();
    setRenamingPath(null);
    if (!target || !nextName) return;
    const vfs = ctx.services.tryGet(VfsServiceToken);
    if (!vfs) return;
    try {
      const res = await vfs.rename(target, nextName);
      if (!res.unchanged) {
        pruneIndexUnder(res.oldPath, res.isDir);
        ctx.documents.updatePathPrefix(res.oldPath, res.newPath, res.isDir);
        await workspace.refresh();
      }
    } catch (err) {
      ctx.notifications.notify(
        'error',
        `${isEn ? 'Failed to rename: ' : '重命名失败：'}${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const confirmTrashWithDirtyDocs = (
    label: string,
    dirtyNames: ReadonlyArray<string>,
  ): Promise<boolean> => {
    const modalHost = ctx.services.tryGet(ModalHostToken);
    if (!modalHost) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        modalHost.close('modal.trash-dirty-confirm');
        resolve(ok);
      };
      const sub = modalHost.onDidChange((active) => {
        if (!active || active.id !== 'modal.trash-dirty-confirm') {
          sub.dispose();
          if (!settled) {
            settled = true;
            resolve(false);
          }
        }
      });
      const listStr = dirtyNames
        .map((n) => (isEn ? `"${n}"` : `「${n}」`))
        .join(isEn ? ', ' : '、');
      modalHost.open({
        id: 'modal.trash-dirty-confirm',
        title: tr('dialog.trashDirtyTitle', '存在未保存修改，确认移入回收站？'),
        width: 'sm',
        render: () => (
          <div className="flex flex-col gap-4 p-4 text-sm" data-looma-trash-dirty-dialog="true">
            <p style={{ color: 'var(--looma-fg-secondary)' }}>
              {isEn
                ? `Moving "${label}" to Trash will close and discard unsaved changes in: ${listStr}.`
                : `将「${label}」移入回收站会关闭并丢失以下文档尚未保存的修改：${listStr}。`}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                data-looma-trash-dirty-cancel="true"
                onClick={() => finish(false)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium hover:bg-[var(--looma-bg-hover)]"
                style={{
                  border: '1px solid var(--looma-border-strong)',
                  color: 'var(--looma-fg-secondary)',
                }}
              >
                {tr('dialog.cancel', '取消')}
              </button>
              <button
                type="button"
                data-looma-trash-dirty-confirm="true"
                onClick={() => finish(true)}
                className="rounded-lg px-3.5 py-1.5 text-xs font-medium"
                style={{
                  background: 'rgba(220, 38, 38, 0.14)',
                  color: 'var(--looma-danger, #DC2626)',
                  border: '1px solid rgba(220, 38, 38, 0.35)',
                }}
              >
                {tr('dialog.trashDirtyConfirm', '放弃修改并移入回收站')}
              </button>
            </div>
          </div>
        ),
      });
    });
  };

  const trashItem = async (targetPath: string, label: string): Promise<void> => {
    const vfs = ctx.services.tryGet(VfsServiceToken);
    if (!vfs) return;
    // P2-8: Guard unsaved dirty documents matching the target file or residing under a target folder
    const targetNorm = normPath(targetPath);
    const affectedDirty = ctx.documents.listDocuments().filter((d) => {
      if (!d.dirty || !d.filePath) return false;
      const dn = normPath(d.filePath);
      return dn === targetNorm || dn.startsWith(targetNorm + '/');
    });
    if (affectedDirty.length > 0) {
      const confirmed = await confirmTrashWithDirtyDocs(
        label,
        affectedDirty.map((d) => d.name),
      );
      if (!confirmed) return;
    }

    try {
      const res = await vfs.trash(targetPath);
      for (const d of ctx.documents.listDocuments()) {
        const dn = normPath(d.filePath);
        if (dn === targetNorm || (res.isDir && dn.startsWith(targetNorm + '/'))) {
          ctx.documents.closeDocument(d.id);
        }
      }
      pruneIndexUnder(targetPath, res.isDir);
      await workspace.refresh();
      ctx.notifications.notify(
        'info',
        isEn ? `Moved to Trash: ${label}` : `已移入回收站：${label}`,
      );
    } catch (err) {
      ctx.notifications.notify(
        'error',
        `${isEn ? 'Failed to delete: ' : '删除失败：'}${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const moveItem = async (srcPath: string, destDir: string): Promise<void> => {
    const vfs = ctx.services.tryGet(VfsServiceToken);
    if (!vfs) return;
    try {
      const res = await vfs.move(srcPath, destDir);
      if (!res.unchanged) {
        pruneIndexUnder(res.oldPath, res.isDir);
        ctx.documents.updatePathPrefix(res.oldPath, res.newPath, res.isDir);
        setExpandedDirs((prev) => new Set(prev).add(destDir));
        await workspace.refresh();
        const destName = destDir.split(/[\\/]/).pop() ?? destDir;
        ctx.notifications.notify('success', isEn ? `Moved to ${destName}` : `已移动至 ${destName}`);
      }
    } catch (err) {
      ctx.notifications.notify(
        'error',
        `${isEn ? 'Failed to move: ' : '移动失败：'}${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const runFullTextSearch = (query: string): void => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    const vfs = ctx.services.tryGet(VfsServiceToken);
    if (!rootDir || !vfs || !query.trim()) {
      searchSeqRef.current++;
      setSearchHits([]);
      return;
    }
    const seq = ++searchSeqRef.current;
    searchTimerRef.current = setTimeout(() => {
      void (async () => {
        try {
          const hits = await vfs.searchInDirectory(rootDir, query.trim());
          if (seq === searchSeqRef.current) {
            setSearchHits(hits);
          }
        } catch (err) {
          if (seq === searchSeqRef.current) {
            setSearchHits([]);
            ctx.notifications.notify(
              'warning',
              `${isEn ? 'Full-text search failed: ' : '全文搜索失败：'}${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      })();
    }, 200);
  };

  const handleTreeKeyDown = (e: React.KeyboardEvent): void => {
    if (!selectedPath || renamingPath) return;
    if (e.key === 'F2') {
      e.preventDefault();
      const base = selectedPath.split(/[\\/]/).pop() ?? '';
      setRenamingPath(selectedPath);
      setRenameDraft(base);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      const base = selectedPath.split(/[\\/]/).pop() ?? selectedPath;
      void trashItem(selectedPath, base);
    }
  };

  controllerRef.current = {
    startRename(targetPath: string, currentName: string) {
      setSelectedPath(targetPath);
      setRenamingPath(targetPath);
      setRenameDraft(currentName);
    },
    createFileIn,
    createSubfolderIn,
    trashItem,
    locatePath,
  };

  const renderTreeNodes = (nodes: ReadonlyArray<VfsTreeNode>, depth: number): React.ReactNode =>
    nodes.map((node) => {
      const isDir = node.type === 'dir';
      const isExpanded =
        expandedDirs.has(node.path) ||
        (showSearch && !fullTextMode && searchQuery.trim().length > 0);
      const isSelected = normPath(selectedPath) === normPath(node.path);
      const isActive =
        !isDir && activeDoc?.filePath && normPath(activeDoc.filePath) === normPath(node.path);
      const isRenaming = renamingPath === node.path;
      const isDragTarget = isDir && dragOverDir === node.path;

      return (
        <div key={node.path}>
          <div
            draggable={!isRenaming}
            onDragStart={(e) => {
              e.dataTransfer.setData('text/looma-fs-path', node.path);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (!isDir) return;
              if (e.dataTransfer.types.includes('text/looma-fs-path')) {
                e.preventDefault();
                setDragOverDir(node.path);
              }
            }}
            onDragLeave={() => {
              if (dragOverDir === node.path) setDragOverDir(null);
            }}
            onDrop={(e) => {
              if (!isDir) return;
              const src = e.dataTransfer.getData('text/looma-fs-path');
              setDragOverDir(null);
              if (src && normPath(src) !== normPath(node.path)) {
                e.preventDefault();
                void moveItem(src, node.path);
              }
            }}
            onClick={() => {
              setSelectedPath(node.path);
              if (isDir) toggleDir(node.path);
              else void ctx.commands.execute('file.openPath', node.path);
            }}
            onContextMenu={(e) => {
              if (isRenaming) return;
              e.preventDefault();
              e.stopPropagation();
              setSelectedPath(node.path);
              ctx.contextMenu.show(
                'file-tree',
                {
                  nodeType: isDir ? 'dir' : 'file',
                  path: node.path,
                  name: node.name,
                  rootDir,
                },
                { x: e.clientX, y: e.clientY },
              );
            }}
            data-looma-tree-path={node.path}
            className="group flex h-8 cursor-pointer items-center gap-1.5 rounded-lg pr-2 text-sm transition-colors"
            style={{
              paddingLeft: `${10 + depth * 14}px`,
              background: isDragTarget
                ? 'var(--looma-accent-soft)'
                : isActive
                  ? 'var(--looma-bg-active)'
                  : isSelected
                    ? 'var(--looma-bg-hover)'
                    : 'transparent',
              color: isActive ? 'var(--looma-accent)' : 'var(--looma-fg-primary)',
              fontWeight: isActive ? 500 : 400,
              outline: isDragTarget ? '1px dashed var(--looma-accent)' : 'none',
            }}
          >
            {isDir ? (
              <>
                {isExpanded ? (
                  <ChevronDown size={13} style={{ color: 'var(--looma-fg-muted)' }} />
                ) : (
                  <ChevronRight size={13} style={{ color: 'var(--looma-fg-muted)' }} />
                )}
                {isExpanded ? (
                  <FolderOpen size={15} style={{ color: 'var(--looma-accent)' }} />
                ) : (
                  <Folder size={15} style={{ color: 'var(--looma-fg-muted)' }} />
                )}
              </>
            ) : (
              <FileText
                size={15}
                className="ml-3.5 shrink-0"
                style={{ color: isActive ? 'var(--looma-accent)' : 'var(--looma-fg-muted)' }}
              />
            )}

            {isRenaming ? (
              <input
                autoFocus
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={() => void commitRename()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void commitRename();
                  if (e.key === 'Escape') setRenamingPath(null);
                }}
                onClick={(e) => e.stopPropagation()}
                className="min-w-0 flex-1 rounded px-1.5 py-0.5 text-sm outline-none"
                style={{
                  background: 'var(--looma-bg-canvas)',
                  border: '1px solid var(--looma-accent)',
                  color: 'var(--looma-fg-primary)',
                }}
              />
            ) : (
              <span className="min-w-0 flex-1 truncate">{node.name}</span>
            )}

            {!isRenaming && (
              <div
                className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
                onClick={(e) => e.stopPropagation()}
              >
                {isDir && (
                  <button
                    type="button"
                    title={tr('sidebar.newFileHere', '在此文件夹下新建文档')}
                    onClick={() => void createFileIn(node.path)}
                    className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
                    style={{ color: 'var(--looma-fg-muted)' }}
                  >
                    <FilePlus size={12} />
                  </button>
                )}
                <button
                  type="button"
                  title={tr('sidebar.renameHint', '重命名 (F2)')}
                  onClick={() => {
                    setRenamingPath(node.path);
                    setRenameDraft(node.name);
                  }}
                  className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
                  style={{ color: 'var(--looma-fg-muted)' }}
                >
                  <Pencil size={12} />
                </button>
                <button
                  type="button"
                  title={tr('sidebar.trashHint', '移入回收站 (Del)')}
                  onClick={() => void trashItem(node.path, node.name)}
                  className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
                  style={{ color: 'var(--looma-fg-muted)' }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )}
          </div>
          {isDir && isExpanded && node.children && node.children.length > 0 && (
            <div>{renderTreeNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });

  return (
    <div
      ref={containerRef}
      className="flex min-h-0 flex-1 flex-col overflow-hidden px-1 py-1"
      data-looma-sidebar-explorer="true"
    >
      {/*
        UPPER STABLE ZONE: 「已打开」 + 「文件夹」
        Height is anchored to `splitRatio` whenever Outline is open, so collapsing/expanding
        「文件夹」 or 「已打开」 NEVER jumps 「大纲」's position!
      */}
      <div
        className="flex min-h-0 flex-col gap-1 overflow-y-auto"
        style={
          outlineCollapsed
            ? { flex: '1 1 0%' }
            : { flex: `0 0 ${Math.round(splitRatio * 1000) / 10}%` }
        }
        tabIndex={0}
        onKeyDown={handleTreeKeyDown}
        data-looma-sidebar-upper="true"
      >
        {/* Section 1: Open Documents */}
        <div className="flex shrink-0 flex-col">
          <QuietSectionHeader
            title={ctx.i18n.t('sidebar.openFiles')}
            count={openDocs.length}
            collapsed={openCollapsed}
            onToggle={() => toggleSection('sidebar.open')}
            actions={
              <>
                <button
                  type="button"
                  title={tipWithKey('file.new', 'file.new', '新建文档')}
                  onClick={() => void ctx.commands.execute('file.new')}
                  className="rounded p-1 hover:bg-[var(--looma-bg-active)]"
                >
                  <FilePlus size={13} />
                </button>
                <button
                  type="button"
                  title={tipWithKey('file.open', 'file.open', '打开文件')}
                  onClick={() => void ctx.commands.execute('file.open')}
                  className="rounded p-1 hover:bg-[var(--looma-bg-active)]"
                >
                  <FolderOpen size={13} />
                </button>
              </>
            }
          />
          {!openCollapsed && (
            <div className="flex flex-col gap-0.5 px-0.5 py-0.5">
              {openDocs.length === 0 ? (
                <div className="px-3 py-1.5 text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
                  {ctx.i18n.t('sidebar.emptyOpen')}
                </div>
              ) : (
                openDocs.map((doc) => {
                  const isActive = activeDoc?.id === doc.id;
                  return (
                    <div
                      key={doc.id}
                      data-looma-open-doc={doc.id}
                      onClick={() => ctx.documents.setActiveDocument(doc.id)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        ctx.contextMenu.show(
                          'open-tabs',
                          {
                            docId: doc.id,
                            filePath: doc.filePath,
                            name: doc.name,
                            dirty: doc.dirty,
                            totalOpen: openDocs.length,
                          },
                          { x: e.clientX, y: e.clientY },
                        );
                      }}
                      onMouseDown={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          void ctx.commands.execute('file.close', doc.id);
                        }
                      }}
                      className="group flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-sm transition-colors"
                      style={{
                        background: isActive ? 'var(--looma-bg-active)' : 'transparent',
                        color: isActive ? 'var(--looma-accent)' : 'var(--looma-fg-primary)',
                        fontWeight: isActive ? 500 : 400,
                      }}
                    >
                      <FileText
                        size={15}
                        className="shrink-0"
                        style={{
                          color: isActive ? 'var(--looma-accent)' : 'var(--looma-fg-muted)',
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate">{doc.name}</span>
                      {doc.dirty && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full group-hover:hidden"
                          style={{ background: 'var(--looma-accent)' }}
                        />
                      )}
                      <button
                        type="button"
                        title={tr('shell.winClose', '关闭')}
                        onClick={(e) => {
                          e.stopPropagation();
                          void ctx.commands.execute('file.close', doc.id);
                        }}
                        className="hidden rounded p-1 hover:bg-[var(--looma-bg-hover)] group-hover:flex"
                        style={{ color: 'var(--looma-fg-muted)' }}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Section 2: Workspace Folder */}
        <div
          className="flex min-h-0 flex-1 flex-col"
          onContextMenu={(e) => {
            if (!rootDir || e.defaultPrevented) return;
            e.preventDefault();
            e.stopPropagation();
            ctx.contextMenu.show(
              'file-tree',
              {
                nodeType: 'root',
                path: rootDir,
                name: rootName ?? rootDir,
                rootDir,
              },
              { x: e.clientX, y: e.clientY },
            );
          }}
          onDragOver={(e) => {
            if (rootDir && e.dataTransfer.types.includes('text/looma-fs-path')) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            if (!rootDir) return;
            const src = e.dataTransfer.getData('text/looma-fs-path');
            if (src) {
              e.preventDefault();
              void moveItem(src, rootDir);
            }
          }}
        >
          <QuietSectionHeader
            title={
              rootName
                ? `${ctx.i18n.t('sidebar.folder')} · ${rootName}`
                : ctx.i18n.t('sidebar.folder')
            }
            collapsed={folderCollapsed}
            onToggle={() => toggleSection('sidebar.folder')}
            actions={
              <>
                {rootDir && (
                  <>
                    <button
                      type="button"
                      title={tr('sidebar.newFileInWorkspace', '在工作区新建文档')}
                      onClick={() => void createFileIn(rootDir)}
                      className="rounded p-1 hover:bg-[var(--looma-bg-active)]"
                    >
                      <FilePlus size={13} />
                    </button>
                    <button
                      type="button"
                      title={tr('sidebar.newSubfolder', '新建子文件夹')}
                      onClick={() => void createSubfolderIn(rootDir)}
                      className="rounded p-1 hover:bg-[var(--looma-bg-active)]"
                    >
                      <FolderPlus size={13} />
                    </button>
                    <button
                      type="button"
                      title={tr('sidebar.toggleSearch', '展开 / 隐藏过滤与全文检索')}
                      onClick={() => setShowSearch((v) => !v)}
                      className="rounded p-1 hover:bg-[var(--looma-bg-active)]"
                      style={{ color: showSearch ? 'var(--looma-accent)' : undefined }}
                    >
                      <Search size={13} />
                    </button>
                    <button
                      type="button"
                      title={tr('sidebar.locateActive', '定位当前打开的文件')}
                      onClick={locateActiveFile}
                      className="rounded p-1 hover:bg-[var(--looma-bg-active)]"
                    >
                      <Crosshair size={13} />
                    </button>
                    <button
                      type="button"
                      title={tr('sidebar.refreshFolder', '刷新目录')}
                      onClick={() => void workspace.refresh()}
                      className="rounded p-1 hover:bg-[var(--looma-bg-active)]"
                    >
                      <RefreshCw size={13} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  title={tr('sidebar.openAnotherFolder', '打开其他文件夹')}
                  onClick={() => void ctx.commands.execute('workspace.openFolder')}
                  className="rounded p-1 hover:bg-[var(--looma-bg-active)]"
                >
                  <FolderOpen size={13} />
                </button>
              </>
            }
          />

          {!folderCollapsed && (
            <div className="flex flex-col px-0.5 py-0.5">
              {showSearch && rootDir && (
                <div className="mb-1.5 flex items-center gap-1.5 px-1">
                  <input
                    value={searchQuery}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSearchQuery(val);
                      if (fullTextMode) void runFullTextSearch(val);
                    }}
                    placeholder={ctx.i18n.t('sidebar.searchPlaceholder')}
                    className="min-w-0 flex-1 rounded-lg px-2.5 py-1 text-xs outline-none"
                    style={{
                      background: 'var(--looma-bg-canvas)',
                      border: '1px solid var(--looma-border-strong)',
                      color: 'var(--looma-fg-primary)',
                    }}
                  />
                  <button
                    type="button"
                    title={tr('sidebar.toggleFullText', '切换文件名过滤 / 全文检索')}
                    onClick={() => {
                      const next = !fullTextMode;
                      setFullTextMode(next);
                      if (next) void runFullTextSearch(searchQuery);
                      else setSearchHits([]);
                    }}
                    className="rounded-lg px-2 py-1 text-xs font-medium"
                    style={{
                      background: fullTextMode ? 'var(--looma-accent)' : 'var(--looma-bg-canvas)',
                      color: fullTextMode ? 'var(--looma-accent-fg)' : 'var(--looma-fg-secondary)',
                      border: '1px solid var(--looma-border-subtle)',
                    }}
                  >
                    {tr('sidebar.fullTextBtn', '全文')}
                  </button>
                </div>
              )}

              {!rootDir ? (
                <div
                  className="flex flex-col items-start gap-2.5 px-3 py-2 text-xs"
                  style={{ color: 'var(--looma-fg-muted)' }}
                >
                  <span>{ctx.i18n.t('sidebar.emptyFolder')}</span>
                  <button
                    type="button"
                    onClick={() => void ctx.commands.execute('workspace.openFolder')}
                    className="rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
                    style={{
                      background: 'var(--looma-accent-soft)',
                      color: 'var(--looma-accent)',
                    }}
                  >
                    {ctx.i18n.t('file.openFolder')}
                  </button>
                </div>
              ) : showSearch && fullTextMode ? (
                searchHits.length === 0 ? (
                  <div className="px-3 py-2 text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
                    {searchQuery.trim()
                      ? tr('sidebar.noSearchMatches', '未找到匹配内容')
                      : tr('sidebar.searchTypeHint', '输入关键词进行全文检索')}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1">
                    {searchHits.map((hit, idx) => (
                      <button
                        key={`${hit.path}:${hit.line}:${idx}`}
                        type="button"
                        onClick={async () => {
                          await ctx.commands.execute('file.openPath', hit.path);
                          if (ctx.commands.has('editor.goToLine')) {
                            await ctx.commands.execute('editor.goToLine', hit.line);
                          }
                        }}
                        className="flex flex-col rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--looma-bg-hover)]"
                      >
                        <div className="flex items-center justify-between text-xs font-medium">
                          <span className="truncate" style={{ color: 'var(--looma-accent)' }}>
                            {hit.name}
                          </span>
                          <span
                            className="font-mono text-[11px]"
                            style={{ color: 'var(--looma-fg-muted)' }}
                          >
                            L{hit.line}
                          </span>
                        </div>
                        <div
                          className="truncate text-xs"
                          style={{ color: 'var(--looma-fg-secondary)' }}
                        >
                          {hit.preview}
                        </div>
                      </button>
                    ))}
                  </div>
                )
              ) : displayedTree.length === 0 ? (
                <div className="px-3 py-2 text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
                  {tr('sidebar.noMarkdownFiles', '暂无 Markdown 文档')}
                </div>
              ) : (
                renderTreeNodes(displayedTree, 0)
              )}
            </div>
          )}
        </div>
      </div>

      {/* Draggable Subtle Horizontal Splitter (keeps Outline stably anchored!) */}
      {!outlineCollapsed && (
        <div
          role="separator"
          aria-orientation="horizontal"
          onMouseDown={startVerticalSplitDrag}
          title={tr('sidebar.dragSplitHint', '拖动调节文件区与大纲区比例')}
          className="group my-1 flex h-2 shrink-0 cursor-row-resize items-center justify-center px-2"
        >
          <div
            className="h-px w-full transition-all group-hover:h-0.5 group-hover:bg-[var(--looma-accent)]"
            style={{ background: 'var(--looma-border-subtle)' }}
          />
        </div>
      )}

      {/* LOWER STABLE ZONE: Global Single Outline (never teleports when Folder collapses!) */}
      <div
        className="flex min-h-0 flex-col"
        style={{
          flex: outlineCollapsed ? '0 0 auto' : '1 1 0%',
          borderTop: outlineCollapsed ? '1px solid var(--looma-border-subtle)' : undefined,
        }}
        data-looma-sidebar-outline="true"
      >
        <QuietSectionHeader
          title={ctx.i18n.t('sidebar.outline')}
          count={headings.length}
          collapsed={outlineCollapsed}
          onToggle={() => toggleSection('sidebar.outline')}
          actions={
            headings.length > 0 ? (
              <button
                type="button"
                title={
                  outlineFolded
                    ? tr('sidebar.outlineExpandAll', '展开全部层级大纲')
                    : tr('sidebar.outlineFoldTop', '折叠至一级大纲')
                }
                onClick={() => setOutlineFolded((v) => !v)}
                className="rounded p-1 hover:bg-[var(--looma-bg-active)]"
              >
                {outlineFolded ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
              </button>
            ) : undefined
          }
        />
        {!outlineCollapsed && (
          <div className="min-h-0 flex-1 overflow-y-auto px-0.5 py-0.5">
            {visibleHeadings.length === 0 ? (
              <div className="px-3 py-2 text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
                {ctx.i18n.t('sidebar.emptyOutline')}
              </div>
            ) : (
              visibleHeadings.map((h, i) => (
                <button
                  key={`${h.line}-${i}`}
                  type="button"
                  data-looma-outline-line={h.line}
                  onMouseDown={(e) => {
                    // Preserve active editing pane focus so Outline routing knows which side the user is editing
                    e.preventDefault();
                  }}
                  onClick={() => {
                    if (ctx.commands.has('editor.goToLine')) {
                      void ctx.commands.execute('editor.goToLine', h.line, { source: 'outline' });
                    }
                  }}
                  className="flex h-7 w-full items-center truncate rounded-lg px-2 text-left text-sm transition-colors hover:bg-[var(--looma-bg-hover)]"
                  style={{
                    paddingLeft: `${10 + (h.level - 1) * 12}px`,
                    color: h.level === 1 ? 'var(--looma-fg-primary)' : 'var(--looma-fg-secondary)',
                    fontWeight: h.level === 1 ? 500 : 400,
                  }}
                >
                  <span className="truncate">{h.text}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    const workspace = new WorkspaceServiceImpl(ctx);
    const controllerRef: React.MutableRefObject<SidebarController | null> = { current: null };

    const writeClipboard = async (text: string): Promise<void> => {
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      if (desktop) {
        await desktop.writeClipboardText(text);
      } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
    };

    ctx.subscriptions.add(
      ctx.services.register(WorkspaceServiceToken, workspace, {
        pluginId: manifest.id,
        priority: 0,
      }),
    );

    // Keep workspace index fresh whenever an open workspace document is saved cleanly
    ctx.subscriptions.add(
      ctx.documents.onDidChange(() => {
        const root = workspace.getRootDir();
        if (!root) return;
        for (const doc of ctx.documents.listDocuments()) {
          if (!doc.filePath || doc.dirty) continue;
          const existing = ctx.workspaceIndex.getEntry(doc.filePath);
          if (existing && existing.mtime !== doc.mtime) {
            ctx.workspaceIndex.indexDocument(doc.filePath, doc.name, doc.content, doc.mtime);
          }
        }
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'workspace.openFolder',
          title: '打开工作区文件夹…',
          category: '文件',
          defaultKeybinding: 'CmdOrCtrl+Shift+K',
        },
        async (dirArg?: unknown) => {
          if (typeof dirArg === 'string' && dirArg) {
            await workspace.setRootDir(dirArg);
            ctx.layout.updateRegion('sidebar', { visible: true });
            return;
          }
          const desktop = ctx.services.tryGet(DesktopBridgeToken);
          const picked = await desktop?.openFolderDialog(workspace.getRootDir() ?? undefined);
          if (picked) {
            await workspace.setRootDir(picked);
            ctx.layout.updateRegion('sidebar', { visible: true });
          }
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('workspace.openFolder', 'CmdOrCtrl+Shift+K', {
        pluginId: manifest.id,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'workspace.refresh', title: '刷新工作区文件夹', category: '文件' },
        () => workspace.refresh(),
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.slots.register({
        id: 'sidebar.explorer.accordion',
        slot: 'sidebar.section',
        pluginId: manifest.id,
        order: 10,
        render: () => (
          <SidebarExplorerView ctx={ctx} workspace={workspace} controllerRef={controllerRef} />
        ),
      }),
    );

    // Plane B: File-tree context menu items (all extensible by third-party plugins!)
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.fileTree.open',
        menuId: 'file-tree',
        pluginId: manifest.id,
        label: '打开文件',
        group: '10.primary',
        order: 10,
        isVisible: (t) => t.nodeType === 'file',
        action: async (t) => {
          if (typeof t.path === 'string') await ctx.commands.execute('file.openPath', t.path);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.fileTree.newFile',
        menuId: 'file-tree',
        pluginId: manifest.id,
        label: '在此新建文档',
        group: '10.primary',
        order: 20,
        isVisible: (t) => t.nodeType === 'dir' || t.nodeType === 'root',
        action: async (t) => {
          if (typeof t.path === 'string') await controllerRef.current?.createFileIn(t.path);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.fileTree.newFolder',
        menuId: 'file-tree',
        pluginId: manifest.id,
        label: '在此新建子文件夹',
        group: '10.primary',
        order: 30,
        isVisible: (t) => t.nodeType === 'dir' || t.nodeType === 'root',
        action: async (t) => {
          if (typeof t.path === 'string') await controllerRef.current?.createSubfolderIn(t.path);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.fileTree.rename',
        menuId: 'file-tree',
        pluginId: manifest.id,
        label: '重命名',
        shortcut: 'F2',
        group: '20.edit',
        order: 10,
        isVisible: (t) => t.nodeType === 'file' || t.nodeType === 'dir',
        action: (t) => {
          if (typeof t.path === 'string' && typeof t.name === 'string') {
            controllerRef.current?.startRename(t.path, t.name);
          }
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.fileTree.copyPath',
        menuId: 'file-tree',
        pluginId: manifest.id,
        label: '复制绝对路径',
        group: '30.copy',
        order: 10,
        isVisible: (t) => typeof t.path === 'string',
        action: async (t) => {
          if (typeof t.path === 'string') {
            await writeClipboard(t.path);
            const isEn = ctx.i18n.getLocale().startsWith('en');
            ctx.notifications.notify('info', isEn ? 'Copied path' : '已复制路径');
          }
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.fileTree.copyRelPath',
        menuId: 'file-tree',
        pluginId: manifest.id,
        label: '复制相对路径',
        group: '30.copy',
        order: 20,
        isVisible: (t) =>
          (t.nodeType === 'file' || t.nodeType === 'dir') &&
          typeof t.path === 'string' &&
          typeof t.rootDir === 'string',
        action: async (t) => {
          const full = String(t.path ?? '');
          const root = String(t.rootDir ?? '').replace(/[\\/]+$/, '');
          const rel = full.toLowerCase().startsWith(root.toLowerCase())
            ? full
                .slice(root.length)
                .replace(/^[\\/]+/, '')
                .replace(/\\/g, '/')
            : full;
          await writeClipboard(rel);
          const isEn = ctx.i18n.getLocale().startsWith('en');
          ctx.notifications.notify(
            'info',
            isEn ? `Copied relative path: ${rel}` : `已复制相对路径：${rel}`,
          );
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.fileTree.reveal',
        menuId: 'file-tree',
        pluginId: manifest.id,
        label: '在系统文件管理器中显示',
        group: '40.system',
        order: 10,
        isVisible: (t) => typeof t.path === 'string',
        action: async (t) => {
          if (typeof t.path === 'string') {
            await ctx.services.tryGet(DesktopBridgeToken)?.revealInExplorer(t.path);
          }
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.fileTree.refresh',
        menuId: 'file-tree',
        pluginId: manifest.id,
        label: '刷新工作区',
        group: '40.system',
        order: 20,
        isVisible: (t) => t.nodeType === 'dir' || t.nodeType === 'root',
        action: async () => {
          await workspace.refresh();
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.fileTree.trash',
        menuId: 'file-tree',
        pluginId: manifest.id,
        label: '移入回收站',
        shortcut: 'Del',
        danger: true,
        group: '90.danger',
        order: 10,
        isVisible: (t) => t.nodeType === 'file' || t.nodeType === 'dir',
        action: async (t) => {
          if (typeof t.path === 'string' && typeof t.name === 'string') {
            await controllerRef.current?.trashItem(t.path, t.name);
          }
        },
      }),
    );

    // Plane B: Open-tabs context menu items
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.openTabs.save',
        menuId: 'open-tabs',
        pluginId: manifest.id,
        label: '保存文档',
        shortcut: 'Ctrl+S',
        group: '10.file',
        order: 10,
        action: async (t) => {
          if (typeof t.docId === 'string') await ctx.commands.execute('file.save', t.docId);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.openTabs.locate',
        menuId: 'open-tabs',
        pluginId: manifest.id,
        label: '在文件夹树中定位',
        group: '20.nav',
        order: 10,
        isVisible: (t) => typeof t.filePath === 'string' && Boolean(workspace.getRootDir()),
        action: (t) => {
          if (typeof t.filePath === 'string') controllerRef.current?.locatePath(t.filePath);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.openTabs.copyPath',
        menuId: 'open-tabs',
        pluginId: manifest.id,
        label: '复制文件路径',
        group: '20.nav',
        order: 20,
        isVisible: (t) => typeof t.filePath === 'string',
        action: async (t) => {
          if (typeof t.filePath === 'string') {
            await writeClipboard(t.filePath);
            const isEn = ctx.i18n.getLocale().startsWith('en');
            ctx.notifications.notify('info', isEn ? 'Copied file path' : '已复制文件路径');
          }
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.openTabs.close',
        menuId: 'open-tabs',
        pluginId: manifest.id,
        label: '关闭',
        shortcut: 'Ctrl+W',
        group: '90.close',
        order: 10,
        action: async (t) => {
          if (typeof t.docId === 'string') await ctx.commands.execute('file.close', t.docId);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.openTabs.closeOthers',
        menuId: 'open-tabs',
        pluginId: manifest.id,
        label: '关闭其他文档',
        group: '90.close',
        order: 20,
        isVisible: (t) => Number(t.totalOpen ?? 0) > 1,
        action: async (t) => {
          const keepId = String(t.docId ?? '');
          for (const d of ctx.documents.listDocuments()) {
            if (d.id !== keepId) {
              const closed = await ctx.commands.execute<boolean>('file.close', d.id);
              if (closed === false) break;
            }
          }
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'sidebar.openTabs.closeAll',
        menuId: 'open-tabs',
        pluginId: manifest.id,
        label: '关闭全部文档',
        danger: true,
        group: '90.close',
        order: 30,
        isVisible: (t) => Number(t.totalOpen ?? 0) > 1,
        action: async () => {
          for (const d of ctx.documents.listDocuments()) {
            const closed = await ctx.commands.execute<boolean>('file.close', d.id);
            if (closed === false) break;
          }
        },
      }),
    );

    // F11: Refresh folder tree automatically whenever a custom IViewProvider registers new file extensions
    ctx.subscriptions.add(
      ctx.views.onDidChange(() => {
        if (workspace.getRootDir()) {
          void workspace.refresh();
        }
      }),
    );
  },
};
