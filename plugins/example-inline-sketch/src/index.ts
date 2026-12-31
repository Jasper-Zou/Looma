import {
  DesktopBridgeToken,
  WorkspaceServiceToken,
  parseFenceTransition,
  toDisposable,
  VfsServiceToken,
  type BlockWidgetMatch,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { createSketchBoardDOM } from './sketch-board.ts';
import {
  createEmptySketch,
  isExternalNonLoomaSvg,
  parseSketchFromSvg,
  serializeSketchToSvg,
  type SketchDocument,
} from './sketch-codec.ts';

export const manifest: PluginManifest = {
  id: 'example.inline-sketch',
  name: '原位矢量画板 (.draw.svg 平面 C/D 示范)',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  engines: { looma: '^1.0.0' },
  kind: 'builtin',
  main: 'src/index.ts',
  description:
    '遵循 Living Markdown 规范：标准 ![](*.draw.svg) 图片在 Looma 内可直接原位手绘/画框/箭头/文字并无损保存回合法 SVG；同时也为 .draw.svg 文件提供独立编辑视角。',
  author: 'Looma Examples',
  license: 'MIT',
  capabilities: ['doc.widget', 'view.provider', 'vfs.read', 'vfs.write', 'style.tokens'],
  defaultEnabled: true,
  essentialInSafeMode: false,
};

export interface SketchMatchData {
  readonly alt: string;
  readonly src: string;
}

export function matchDrawSvgBlocks(docText: string): BlockWidgetMatch[] {
  const matches: BlockWidgetMatch[] = [];
  const lines = docText.split('\n');
  let fence: { char: string; len: number } | null = null;
  let offset = 0;

  for (const line of lines) {
    const transition = parseFenceTransition(line, fence);
    if (transition !== 'unchanged') {
      fence = transition;
      offset += line.length + 1;
      continue;
    }
    if (!fence) {
      const m = /^(!\[([^\]\n]*)\]\(([^)\n]+\.draw\.svg)\))[ \t]*$/i.exec(line);
      if (m) {
        const full = m[1] ?? '';
        matches.push({
          from: offset,
          to: offset + full.length,
          rawText: full,
          language: 'draw.svg',
          data: {
            alt: (m[2] ?? '').trim() || '矢量画板',
            src: (m[3] ?? '').trim(),
          } satisfies SketchMatchData,
        });
      }
    }
    offset += line.length + 1;
  }
  return matches;
}

function normalizeSketchPath(raw: string): string {
  const unified = raw.replace(/\\/g, '/');
  const driveMatch = /^([a-zA-Z]:)(\/.*|$)/.exec(unified);
  const prefix = driveMatch ? driveMatch[1]! : unified.startsWith('/') ? '/' : '';
  const body = driveMatch ? driveMatch[2]! : unified.slice(prefix.length);
  const parts: string[] = [];
  for (const seg of body.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') {
        parts.pop();
      } else if (!prefix) {
        parts.push('..');
      }
    } else {
      parts.push(seg);
    }
  }
  if (driveMatch) return `${prefix}/${parts.join('/')}`;
  return `${prefix}${parts.join('/')}`;
}

function isSketchWithinBoundary(targetPath: string, boundaryDir: string): boolean {
  const isWin = /^[a-zA-Z]:\//.test(boundaryDir) || /^[a-zA-Z]:\//.test(targetPath);
  const normTarget = normalizeSketchPath(targetPath);
  const normBoundary = normalizeSketchPath(boundaryDir).replace(/\/+$/, '');
  const a = isWin ? normTarget.toLowerCase() : normTarget;
  const b = isWin ? normBoundary.toLowerCase() : normBoundary;
  return a === b || a.startsWith(`${b}/`);
}

export function resolveLocalSketchPath(
  src: string,
  docPath: string | null,
  workspaceRoot?: string | null,
): string | null {
  if (!src) return null;
  if (/^https?:|^data:/i.test(src)) return null;

  const docDir = docPath ? normalizeSketchPath(docPath.replace(/[\\/][^\\/]+$/, '')) : null;
  const wsDir = workspaceRoot ? normalizeSketchPath(workspaceRoot) : null;
  const boundary =
    wsDir && docDir
      ? isSketchWithinBoundary(docDir, wsDir)
        ? wsDir
        : docDir
      : (wsDir ?? docDir ?? null);

  let resolved: string | null = null;
  if (src.startsWith('file:///')) {
    const stripped = decodeURIComponent(src.slice('file:///'.length));
    // Windows drive letter (e.g. D:/foo) vs POSIX (/Users/foo)
    resolved = normalizeSketchPath(/^[a-zA-Z]:/.test(stripped) ? stripped : `/${stripped}`);
  } else if (/^[a-zA-Z]:[\\/]/.test(src) || src.startsWith('/')) {
    resolved = normalizeSketchPath(src);
  } else if (docDir) {
    resolved = normalizeSketchPath(`${docDir}/${src.replace(/^\.\//, '')}`);
  } else {
    return null;
  }

  // Prevent untrusted Markdown documents from reading/writing `.draw.svg` outside their doc/workspace boundary
  if (boundary && !isSketchWithinBoundary(resolved, boundary)) {
    return null;
  }
  return resolved;
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    // In-memory cache so untitled/headless sessions reflect edits immediately
    const memoryCache = new Map<string, SketchDocument>();

    ctx.subscriptions.add(
      ctx.styles.registerScopedCss(
        'inline-sketch',
        `
.looma-sketch-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
}
.looma-sketch-full {
  height: 100%;
  padding: 18px 24px;
  background: var(--looma-bg-canvas);
}
.looma-sketch-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-right: 44px;
}
.looma-sketch-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--looma-fg-primary);
  margin-right: 4px;
}
.looma-sketch-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px;
  border-radius: 8px;
  background: var(--looma-bg-sidebar);
  border: 1px solid var(--looma-border-subtle);
}
.looma-sketch-actions {
  margin-left: auto;
  background: transparent;
  border: none;
  padding: 0;
  gap: 6px;
}
.looma-sketch-btn {
  padding: 3px 9px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  background: transparent;
  color: var(--looma-fg-secondary);
  border: 1px solid transparent;
  transition: all 0.12s ease;
}
.looma-sketch-btn:hover:not(:disabled) {
  background: var(--looma-bg-hover);
  color: var(--looma-fg-primary);
}
.looma-sketch-btn:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}
.looma-sketch-btn.is-active {
  background: var(--looma-bg-elevated);
  color: var(--looma-accent);
  border-color: var(--looma-border-strong);
  box-shadow: 0 1px 2px rgba(0,0,0,0.06);
}
.looma-sketch-btn-primary {
  background: var(--looma-accent);
  color: var(--looma-accent-fg);
}
.looma-sketch-btn-primary:hover {
  background: var(--looma-accent);
  color: var(--looma-accent-fg);
  opacity: 0.9;
}
.looma-sketch-color {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  border: 2px solid transparent;
  cursor: pointer;
  margin: 0 2px;
}
.looma-sketch-color.is-active {
  transform: scale(1.18);
  border-color: var(--looma-fg-primary);
}
.looma-sketch-status {
  font-size: 11px;
  color: var(--looma-fg-muted);
  margin-right: 4px;
}
.looma-sketch-stage {
  position: relative;
  width: 100%;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--looma-border-subtle);
  background: var(--looma-bg-elevated);
}
.looma-sketch-external-img {
  display: block;
  max-width: 100%;
  max-height: 360px;
  margin: 0 auto;
  object-fit: contain;
}
.looma-sketch-full .looma-sketch-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.looma-sketch-svg {
  display: block;
  width: 100%;
  height: auto;
  max-height: 360px;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}
.looma-sketch-full .looma-sketch-svg {
  max-height: 100%;
  height: 100%;
}
.looma-sketch-text-input {
  position: absolute;
  z-index: 20;
  width: 170px;
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 13px;
  background: var(--looma-bg-elevated);
  color: var(--looma-fg-primary);
  border: 1.5px solid var(--looma-accent);
  box-shadow: 0 6px 18px rgba(0,0,0,0.16);
  outline: none;
}
        `,
        manifest.id,
      ),
    );

    const createNewSketchAndInsert = async (
      docId: string,
      replaceRange?: { readonly from: number; readonly to: number },
    ): Promise<string> => {
      const doc = ctx.documents.getDocument(docId);
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      const initial = createEmptySketch();
      const svgText = serializeSketchToSvg(initial);

      let mdPath: string;
      if (desktop) {
        const baseDir = doc?.filePath ? doc.filePath.replace(/[\\/][^\\/]+$/, '') : null;
        const saved = await desktop.saveImageAsset({ baseDir, svgText });
        mdPath = saved.mdPath;
        memoryCache.set(mdPath, initial);
        memoryCache.set(saved.absPath, initial);
      } else {
        mdPath = `./assets/sketch-${Date.now()}.draw.svg`;
        memoryCache.set(mdPath, initial);
      }

      const pos = replaceRange
        ? replaceRange.from
        : (doc?.selectionHead ?? doc?.content.length ?? 0);
      const to = replaceRange ? replaceRange.to : pos;
      const needsLeadNl = !replaceRange && pos > 0 && doc?.content[pos - 1] !== '\n';
      const snippet = `${needsLeadNl ? '\n' : ''}![手绘草图](${mdPath})\n`;

      ctx.docExtensions.dispatchTransaction({
        docId,
        changes: [{ from: pos, to, insert: snippet }],
        selection: { anchor: pos + snippet.length },
        origin: `plugin:${manifest.id}`,
        addToHistory: true,
      });

      const isEn = ctx.i18n.getLocale().startsWith('en');
      ctx.notifications.notify(
        'success',
        isEn ? 'Inserted inline vector sketch (.draw.svg)' : '已插入原位矢量画板 (.draw.svg)',
      );
      return mdPath;
    };

    // 1. Plane C Block Widget: Turn standard `![alt](*.draw.svg)` into live inline canvas
    ctx.subscriptions.add(
      ctx.docExtensions.registerBlockWidget({
        id: 'example.inline-sketch.block',
        pluginId: manifest.id,
        priority: 60,
        match: (docText) => matchDrawSvgBlocks(docText),
        render: (renderCtx) => {
          const data = renderCtx.match.data as SketchMatchData;
          const vfs = ctx.services.tryGet(VfsServiceToken);
          const workspaceRoot = ctx.services.tryGet(WorkspaceServiceToken)?.getRootDir() ?? null;
          const resolvedPath = resolveLocalSketchPath(data.src, renderCtx.docPath, workspaceRoot);
          const trustedDiskWrite = Boolean(
            resolvedPath && (renderCtx.docPath || workspaceRoot || memoryCache.has(resolvedPath)),
          );
          const cached =
            (resolvedPath ? memoryCache.get(resolvedPath) : undefined) ??
            memoryCache.get(data.src) ??
            createEmptySketch();

          const board = createSketchBoardDOM({
            title: `${data.alt} (${data.src.split(/[\\/]/).pop() ?? data.src})`,
            initialSketch: cached,
            locale: ctx.i18n.getLocale(),
            onSave: async (nextSketch, svgText) => {
              memoryCache.set(data.src, nextSketch);
              if (resolvedPath && trustedDiskWrite) {
                memoryCache.set(resolvedPath, nextSketch);
                if (vfs) {
                  await vfs.writeFile(resolvedPath, svgText, 'LF');
                  await ctx.events.emit('asset:saved', { path: resolvedPath });
                }
              } else if (!resolvedPath) {
                const isEn = ctx.i18n.getLocale().startsWith('en');
                ctx.notifications.notify(
                  'warning',
                  isEn
                    ? 'Blocked writing .draw.svg outside the current document or workspace directory'
                    : '已拦截工作区外的 .draw.svg 写入路径，请将画板文件保存在当前文档或工作区目录内',
                );
              }
            },
          });

          // Async load existing `.draw.svg` from disk if available (B-11: never clobber user strokes!)
          if (vfs && resolvedPath) {
            void vfs
              .readFile(resolvedPath)
              .then((payload) => {
                if (board.hasLocalEdits()) return;
                if (isExternalNonLoomaSvg(payload.content)) {
                  board.showReadOnlyExternalSvg(payload.content);
                  return;
                }
                const parsed = parseSketchFromSvg(payload.content);
                memoryCache.set(resolvedPath, parsed);
                board.loadSketch(parsed);
              })
              .catch(() => {
                // Keep cached or empty sketch if file doesn't exist yet
              });
          }

          return board.element;
        },
      }),
    );

    // 2. Plane D Multi-File ViewProvider: Direct full-canvas editor for `.draw.svg` files
    ctx.subscriptions.add(
      ctx.views.register({
        id: 'example.inline-sketch.view',
        pluginId: manifest.id,
        displayName: '矢量画板编辑器 (.draw.svg)',
        supportedExtensions: ['.draw.svg'],
        priority: 120,
        mount({ container, doc }) {
          const host = container as HTMLElement;
          const externalRaw = isExternalNonLoomaSvg(doc.content) ? doc.content : null;
          const parsed = externalRaw ? createEmptySketch() : parseSketchFromSvg(doc.content);
          const vfs = ctx.services.tryGet(VfsServiceToken);

          let lastSyncedContent = doc.content;
          const board = createSketchBoardDOM({
            title: doc.name,
            initialSketch: parsed,
            initialExternalSvg: externalRaw,
            fullHeight: true,
            locale: ctx.i18n.getLocale(),
            onSave: async (nextSketch, svgText) => {
              lastSyncedContent = svgText;
              if (doc.filePath) memoryCache.set(doc.filePath, nextSketch);
              const cur = ctx.documents.getDocument(doc.id);
              if (cur && cur.content !== svgText) {
                ctx.documents.applyTransaction({
                  docId: doc.id,
                  changes: [{ from: 0, to: cur.content.length, insert: svgText }],
                  origin: `plugin:${manifest.id}`,
                  addToHistory: true,
                });
              }
              if (vfs && doc.filePath) {
                const saved = await vfs.writeFile(doc.filePath, svgText, 'LF');
                ctx.documents.markSaved(doc.id, { mtime: saved.mtime });
                await ctx.events.emit('asset:saved', { path: doc.filePath });
              }
            },
          });

          // B-11: Refresh standalone .draw.svg canvas when document is reloaded from disk (F5)
          const docSub = ctx.documents.onDidChange(() => {
            const cur = ctx.documents.getDocument(doc.id);
            if (!cur || cur.content === lastSyncedContent) return;
            lastSyncedContent = cur.content;
            if (isExternalNonLoomaSvg(cur.content)) {
              board.showReadOnlyExternalSvg(cur.content);
            } else {
              board.loadSketch(parseSketchFromSvg(cur.content));
            }
          });

          host.appendChild(board.element);
          return toDisposable(() => {
            docSub.dispose();
            board.dispose();
            board.element.remove();
          });
        },
      }),
    );

    // 3. Slash `/` menu item + Command Palette command
    ctx.subscriptions.add(
      ctx.docExtensions.registerSlashMenuItem({
        id: 'example.slash.sketch',
        pluginId: manifest.id,
        label: '原位矢量画板 (.draw.svg)',
        keywords: ['sketch', 'draw', 'svg', 'canvas', 'huaban', '画板', '画图'],
        description: '插入标准 ![](*.draw.svg) 并在正文直接绘制矢量草图',
        order: 35,
        execute: async ({ docId, range }) => {
          await createNewSketchAndInsert(docId, range);
        },
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'sketch.insert',
          title: '插入原位矢量画板 (.draw.svg)',
          category: '活文档',
          when: 'hasActiveDoc',
        },
        async () => {
          const doc = ctx.documents.getActiveDocument();
          if (!doc) return;
          return createNewSketchAndInsert(doc.id);
        },
        manifest.id,
      ),
    );

    // Plane B: Contribute sketch insertion into editor right-click menu
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'example.sketch.ctxInsert',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '插入原位矢量画板 (.draw.svg)',
        group: '40.living',
        order: 30,
        action: async () => {
          await ctx.commands.execute('sketch.insert');
        },
      }),
    );
  },
};

export { createEmptySketch, parseSketchFromSvg, serializeSketchToSvg };
