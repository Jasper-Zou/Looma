import {
  parseFenceTransition,
  type BlockWidgetMatch,
  type InlineWidgetMatch,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
  type TextChange,
} from '@looma/plugin-sdk';

export const manifest: PluginManifest = {
  id: 'example.inline-actions',
  name: '正文交互按钮与行内状态胶囊（平面 C 示范）',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  engines: { looma: '^1.0.0' },
  kind: 'builtin',
  main: 'src/index.ts',
  description:
    '支持 :::actions 块级多按钮面板、[status:TODO] 行内点击切换状态胶囊与 [btn:文字|cmd:...] 行内按钮；全部变更走统一文档事务并支持 Ctrl+Z 撤销。',
  author: 'Looma Examples',
  license: 'MIT',
  capabilities: ['doc.widget', 'doc.pipeline', 'style.tokens'],
  defaultEnabled: true,
  essentialInSafeMode: false,
};

export interface ParsedActionItem {
  readonly label: string;
  readonly spec: string;
  readonly lineOffset: number;
  readonly lineLength: number;
}

const STATUS_CYCLE = ['TODO', 'DOING', 'DONE', 'BLOCKED'] as const;
type StatusKind = (typeof STATUS_CYCLE)[number];

const STATUS_META: Record<StatusKind, { readonly text: string; readonly cls: string }> = {
  TODO: { text: '○ 待办 TODO', cls: 'looma-status-TODO' },
  DOING: { text: '◔ 进行中 DOING', cls: 'looma-status-DOING' },
  DONE: { text: '● 已完成 DONE', cls: 'looma-status-DONE' },
  BLOCKED: { text: '✕ 已阻塞 BLOCKED', cls: 'looma-status-BLOCKED' },
};

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, '').trim();
}

/**
 * Read-only HTML renderer for Split Preview & Reading mode (`widget-render` pipeline stage).
 * Strictly skips `<pre>` / `<code>` blocks and HTML tags, preserving `data-looma-line` anchors (P2-5).
 */
export function renderLivingActionsInHtml(
  html: string,
  tr: (key: string, fallback: string) => string,
): string {
  // Split out <pre>...</pre> and <code>...</code> so code samples are never transformed
  const segments = html.split(/(<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>)/gi);

  const buildActionsCardHtml = (
    items: ReadonlyArray<{ readonly label: string; readonly spec: string }>,
    lineStart: string,
    lineEnd: string,
  ): string => {
    const hdr = escapeHtmlAttr(
      tr('actions.previewHeader', '⚡ 活文档交互操作栏（切换至「实时预览」模式可点击执行）'),
    );
    const lineAttrs =
      lineStart && lineEnd
        ? ` data-looma-line="${escapeHtmlAttr(lineStart)}" data-looma-line-end="${escapeHtmlAttr(lineEnd)}"`
        : '';
    const buttons = items
      .map(
        (it) =>
          `<span class="looma-action-btn looma-action-readonly" title="${escapeHtmlAttr(it.spec)}">${escapeHtmlAttr(it.label)}</span>`,
      )
      .join('');
    return `<div class="looma-actions-card looma-actions-preview" data-looma-actions-preview="true"${lineAttrs}><div class="looma-actions-header">${hdr}</div><div class="looma-actions-row">${buttons}</div></div>`;
  };

  for (let i = 0; i < segments.length; i++) {
    if (i % 2 === 1) continue; // Inside <pre> or <code>
    let chunk = segments[i] ?? '';

    // Form A: <p>:::actions</p> <ul><li>Label | spec</li>...</ul> [<p>:::</p>]
    chunk = chunk.replace(
      /<p([^>]*)>\s*:::actions\s*<\/p>\s*<ul[^>]*>([\s\S]*?)<\/ul>(?:\s*<p([^>]*)>\s*:::\s*<\/p>)?/gi,
      (full, openAttrs: string, ulInner: string, closeAttrs: string | undefined) => {
        const hasTrailingCloseP = typeof closeAttrs === 'string';
        const liMatches = Array.from(ulInner.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi));
        const lastLiText =
          liMatches.length > 0 ? stripTags(liMatches[liMatches.length - 1]![1] ?? '') : '';
        const closedInLastLi = /(?:^|\n)\s*:::\s*$/.test(lastLiText);
        if (!hasTrailingCloseP && !closedInLastLi) return full;

        const items: Array<{ label: string; spec: string }> = [];
        for (const lm of liMatches) {
          const clean = stripTags(lm[1] ?? '')
            .replace(/(?:^|\n)\s*:::\s*$/, '')
            .trim();
          const sep = clean.indexOf('|');
          if (sep > 0) {
            items.push({
              label: clean.slice(0, sep).trim(),
              spec: clean.slice(sep + 1).trim(),
            });
          }
        }
        const startM = /data-looma-line="(\d+)"/.exec(openAttrs);
        const ulEndMatches = Array.from(ulInner.matchAll(/data-looma-line-end="(\d+)"/g));
        const lastUlEnd =
          ulEndMatches.length > 0 ? ulEndMatches[ulEndMatches.length - 1]![1] : undefined;
        const endM =
          (closeAttrs && /data-looma-line-end="(\d+)"/.exec(closeAttrs)?.[1]) ||
          lastUlEnd ||
          /data-looma-line-end="(\d+)"/.exec(openAttrs)?.[1];
        return buildActionsCardHtml(items, startM?.[1] ?? '', endM ?? startM?.[1] ?? '');
      },
    );

    // Form B: single <p>:::actions\n...\n:::</p>
    chunk = chunk.replace(
      /<p([^>]*)>\s*:::actions\r?\n([\s\S]*?)\r?\n:::\s*<\/p>/gi,
      (_full, attrs: string, body: string) => {
        const items: Array<{ label: string; spec: string }> = [];
        for (const line of stripTags(body).split('\n')) {
          const m = /^\s*[-*]\s+([^|\n]+?)\s*\|\s*(.+?)\s*$/.exec(line);
          if (m) items.push({ label: (m[1] ?? '').trim(), spec: (m[2] ?? '').trim() });
        }
        const startM = /data-looma-line="(\d+)"/.exec(attrs);
        const endM = /data-looma-line-end="(\d+)"/.exec(attrs);
        return buildActionsCardHtml(items, startM?.[1] ?? '', endM?.[1] ?? startM?.[1] ?? '');
      },
    );

    // Inline `[status:TODO]` and `[btn:Label|spec]` strictly in non-tag text runs
    const parts = chunk.split(/(<[^>]+>)/g);
    for (let j = 0; j < parts.length; j += 2) {
      let text = parts[j] ?? '';
      if (!text.includes('[')) continue;
      text = text.replace(/\[status:(TODO|DOING|DONE|BLOCKED)\]/gi, (_m, rawStatus: string) => {
        const st = rawStatus.toUpperCase() as StatusKind;
        const meta = STATUS_META[st] ?? STATUS_META.TODO;
        const label = tr(`status.pill.${st}`, meta.text);
        return `<span class="looma-inline-status-pill ${meta.cls}" data-looma-status-pill="${st}">${escapeHtmlAttr(label)}</span>`;
      });
      text = text.replace(
        /\[btn:([^|\]]+?)\|([^\]]+?)\]/g,
        (_m, rawLabel: string, rawSpec: string) => {
          const label = rawLabel.trim();
          const spec = rawSpec.trim();
          return `<span class="looma-inline-cmd-btn looma-action-readonly" data-looma-inline-btn="${escapeHtmlAttr(label)}" title="${escapeHtmlAttr(spec)}">⚡ ${escapeHtmlAttr(label)}</span>`;
        },
      );
      parts[j] = text;
    }
    segments[i] = parts.join('');
  }

  return segments.join('');
}

export function parseActionsBlock(rawText: string): ParsedActionItem[] {
  const items: ParsedActionItem[] = [];
  const lines = rawText.split('\n');
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (i > 0 && i < lines.length - 1) {
      const m = /^\s*[-*]\s+([^|\n]+?)\s*\|\s*(.+?)\s*$/.exec(line);
      if (m) {
        items.push({
          label: (m[1] ?? '').trim(),
          spec: (m[2] ?? '').trim(),
          lineOffset: offset,
          lineLength: line.length,
        });
      }
    }
    offset += line.length + 1;
  }
  return items;
}

export function matchActionsBlocks(docText: string): BlockWidgetMatch[] {
  const matches: BlockWidgetMatch[] = [];
  const lines = docText.split('\n');
  let fence: { char: string; len: number } | null = null;
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const transition = parseFenceTransition(line, fence);
    if (transition !== 'unchanged') {
      fence = transition;
      offset += line.length + 1;
      continue;
    }
    if (fence) {
      offset += line.length + 1;
      continue;
    }

    if (/^:::actions[ \t]*$/.test(line)) {
      const startOffset = offset;
      const collected: string[] = [line];
      let endOffset = offset + line.length;
      let closed = false;
      for (let j = i + 1; j < lines.length; j++) {
        const nextLine = lines[j] ?? '';
        collected.push(nextLine);
        endOffset += 1 + nextLine.length;
        if (/^:::[ \t]*$/.test(nextLine)) {
          closed = true;
          i = j;
          break;
        }
      }
      if (closed) {
        const full = collected.join('\n');
        matches.push({
          from: startOffset,
          to: endOffset,
          rawText: full,
          language: 'actions',
          data: parseActionsBlock(full),
        });
        offset = endOffset + 1;
        continue;
      }
    }
    offset += line.length + 1;
  }
  return matches;
}

/**
 * Compute excluded inline ranges (CommonMark multi-backtick code spans & Markdown links/images)
 * so `[status:...]` inside `` `` `[status:DONE]` `` `` or `[status:TODO](url)` is NEVER hijacked (Fixes M6).
 */
function getExcludedInlineRanges(lineText: string): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = [];

  // 1. CommonMark §6.1 backtick code spans of arbitrary backtick length (1, 2, 3...)
  let i = 0;
  while (i < lineText.length) {
    if (lineText[i] === '`') {
      let tickLen = 0;
      while (i + tickLen < lineText.length && lineText[i + tickLen] === '`') tickLen++;
      const openEnd = i + tickLen;
      let j = openEnd;
      let foundClose = -1;
      while (j < lineText.length) {
        if (lineText[j] === '`') {
          let closeLen = 0;
          while (j + closeLen < lineText.length && lineText[j + closeLen] === '`') closeLen++;
          if (closeLen === tickLen) {
            foundClose = j + closeLen;
            break;
          }
          j += closeLen;
          continue;
        }
        j++;
      }
      if (foundClose !== -1) {
        ranges.push({ from: i, to: foundClose });
        i = foundClose;
        continue;
      }
      i = openEnd;
      continue;
    }
    i++;
  }

  // 2. Standard Markdown links & images `[...](...)`
  const linkRe = /!?\[[^\]\n]+\]\([^)\n]+\)/g;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(lineText)) !== null) {
    ranges.push({ from: lm.index, to: lm.index + lm[0].length });
  }

  return ranges;
}

function isInsideExcluded(
  start: number,
  end: number,
  excluded: ReadonlyArray<{ from: number; to: number }>,
): boolean {
  return excluded.some((r) => start < r.to && end > r.from);
}

export function matchInlineStatusAndButtons(
  lineText: string,
  lineFrom: number,
): InlineWidgetMatch[] {
  const matches: InlineWidgetMatch[] = [];
  const excluded = getExcludedInlineRanges(lineText);

  const statusRe = /\[status:(TODO|DOING|DONE|BLOCKED)\]/gi;
  let sm: RegExpExecArray | null;
  while ((sm = statusRe.exec(lineText)) !== null) {
    const start = sm.index;
    const end = start + sm[0].length;
    if (isInsideExcluded(start, end, excluded)) continue;
    const status = (sm[1] ?? 'TODO').toUpperCase() as StatusKind;
    matches.push({
      from: lineFrom + start,
      to: lineFrom + end,
      rawText: sm[0],
      data: { kind: 'status', status },
    });
  }

  const btnRe = /\[btn:([^|\]]+?)\|([^\]]+?)\]/g;
  let bm: RegExpExecArray | null;
  while ((bm = btnRe.exec(lineText)) !== null) {
    const start = bm.index;
    const end = start + bm[0].length;
    if (isInsideExcluded(start, end, excluded)) continue;
    matches.push({
      from: lineFrom + start,
      to: lineFrom + end,
      rawText: bm[0],
      data: {
        kind: 'button',
        label: (bm[1] ?? '').trim(),
        spec: (bm[2] ?? '').trim(),
      },
    });
  }

  return matches.sort((a, b) => a.from - b.from);
}

function formatNow(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function nextStatus(current: StatusKind): StatusKind {
  const idx = STATUS_CYCLE.indexOf(current);
  return STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length] ?? 'TODO';
}

const DEFAULT_ACTIONS_TEMPLATE = [
  ':::actions',
  '- 切换左侧栏 | cmd:view.toggleSidebar',
  '- 全部任务标已完成 | replace:- [ ]=>- [x]',
  '- 插入当前时间 | insert:timestamp',
  '- 追加新待办 | append:- [ ] 新增行动项',
  ':::',
].join('\n');

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    // Scoped styling for interactive pills & action buttons
    ctx.subscriptions.add(
      ctx.styles.registerScopedCss(
        'inline-actions',
        `
.looma-actions-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
}
.looma-actions-preview {
  margin: 0 0 1.1em;
  border-radius: var(--looma-radius-md, 10px);
  background: var(--looma-bg-sidebar);
  border: 1px solid var(--looma-border-subtle);
}
.looma-action-readonly {
  cursor: default;
}
.looma-actions-header {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--looma-fg-muted);
}
.looma-actions-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.looma-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  background: var(--looma-bg-canvas);
  color: var(--looma-fg-primary);
  border: 1px solid var(--looma-border-strong);
  transition: transform 0.1s ease, border-color 0.15s ease, background 0.15s ease;
}
.looma-action-btn:not(.looma-action-readonly):hover {
  border-color: var(--looma-accent);
  background: var(--looma-accent-soft);
  color: var(--looma-accent);
  transform: translateY(-1px);
}
.looma-inline-status-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 9px;
  margin: 0 2px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.45;
  cursor: pointer;
  vertical-align: baseline;
  transition: filter 0.12s ease, transform 0.1s ease;
}
.looma-status-TODO {
  background: color-mix(in srgb, var(--looma-accent, #5E6AD2) 14%, transparent);
  color: var(--looma-accent, #5E6AD2);
  border: 1px solid color-mix(in srgb, var(--looma-accent, #5E6AD2) 38%, transparent);
}
.looma-status-DOING {
  background: color-mix(in srgb, var(--looma-warning, #B45309) 15%, transparent);
  color: var(--looma-warning, #B45309);
  border: 1px solid color-mix(in srgb, var(--looma-warning, #B45309) 40%, transparent);
}
.looma-status-DONE {
  background: color-mix(in srgb, var(--looma-success, #15803D) 15%, transparent);
  color: var(--looma-success, #15803D);
  border: 1px solid color-mix(in srgb, var(--looma-success, #15803D) 40%, transparent);
}
.looma-status-BLOCKED {
  background: color-mix(in srgb, var(--looma-danger, #DC2626) 15%, transparent);
  color: var(--looma-danger, #DC2626);
  border: 1px solid color-mix(in srgb, var(--looma-danger, #DC2626) 40%, transparent);
}
.looma-inline-status-pill:hover {
  filter: brightness(1.06);
  transform: translateY(-0.5px);
}
.looma-inline-cmd-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 9px;
  margin: 0 2px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  background: var(--looma-accent-soft);
  color: var(--looma-accent);
  border: 1px solid color-mix(in srgb, var(--looma-accent) 35%, transparent);
}
.looma-inline-cmd-btn:not(.looma-action-readonly):hover {
  background: var(--looma-accent);
  color: var(--looma-accent-fg);
}
        `,
        manifest.id,
      ),
    );

    // Helper: run action spec (`cmd:`, `insert:`, `append:`, `replace:`, `toggle:`)
    const runActionSpec = async (
      spec: string,
      opts: {
        readonly docId: string;
        readonly blockFrom: number;
        readonly blockTo: number;
        readonly item?: ParsedActionItem;
        readonly commit: (changes: ReadonlyArray<TextChange>) => void;
        readonly executeCommand: (cmdId: string, ...args: unknown[]) => Promise<unknown>;
      },
    ): Promise<void> => {
      if (spec.startsWith('cmd:')) {
        const cmdId = spec.slice(4).trim();
        if (!cmdId) return;
        const entry = ctx.commands.list().find((c) => c.descriptor.id === cmdId);
        const isEn = ctx.i18n.getLocale().startsWith('en');
        if (!entry) {
          ctx.notifications.notify(
            'warning',
            isEn
              ? `Executable document command not found: ${cmdId}`
              : `未找到可执行的文档命令：${cmdId}`,
          );
          return;
        }
        // Security boundary: untrusted Markdown `cmd:` actions may only trigger allowlisted commands
        if (!entry.descriptor.allowExternalDeepLink) {
          ctx.notifications.notify(
            'warning',
            isEn
              ? `Blocked unauthorized inline command "${cmdId}" (only commands with allowExternalDeepLink are allowed)`
              : `已拦截未授权的文档内联命令 "${cmdId}"（仅允许声明 allowExternalDeepLink 的安全命令）`,
          );
          return;
        }
        await opts.executeCommand(cmdId);
        return;
      }

      if (spec === 'insert:timestamp') {
        const isEn = ctx.i18n.getLocale().startsWith('en');
        const stamp = `\n- 🕒 ${formatNow()}`;
        opts.commit([{ from: opts.blockTo, to: opts.blockTo, insert: stamp }]);
        ctx.notifications.notify(
          'success',
          isEn
            ? 'Inserted timestamp via document transaction (Ctrl+Z undoable)'
            : '已通过统一文档事务插入时间戳（支持 Ctrl+Z 撤销）',
        );
        return;
      }

      if (spec.startsWith('insert:')) {
        const text = spec.slice(7);
        opts.commit([{ from: opts.blockTo, to: opts.blockTo, insert: text }]);
        return;
      }

      if (spec.startsWith('append:')) {
        const line = `\n${spec.slice(7)}`;
        opts.commit([{ from: opts.blockTo, to: opts.blockTo, insert: line }]);
        return;
      }

      if (spec.startsWith('replace:')) {
        const body = spec.slice(8);
        const sep = body.indexOf('=>');
        if (sep < 0) return;
        const fromStr = body.slice(0, sep);
        const toStr = body.slice(sep + 2);
        const doc = ctx.documents.getDocument(opts.docId);
        if (!doc || !fromStr) return;

        // Replace all occurrences outside fenced code blocks, :::actions blocks, inline code spans & inline widgets
        const protectedRanges: Array<{ from: number; to: number }> = [
          { from: opts.blockFrom, to: opts.blockTo },
          ...matchActionsBlocks(doc.content).map((b) => ({ from: b.from, to: b.to })),
        ];
        const lines = doc.content.split('\n');
        let fence: { char: string; len: number } | null = null;
        let fenceStart = -1;
        let lineOff = 0;
        for (const line of lines) {
          const tr = parseFenceTransition(line, fence);
          if (tr !== 'unchanged') {
            if (!fence && tr) {
              fenceStart = lineOff;
            } else if (fence && !tr && fenceStart >= 0) {
              protectedRanges.push({ from: fenceStart, to: lineOff + line.length });
              fenceStart = -1;
            }
            fence = tr;
          } else if (!fence) {
            for (const r of getExcludedInlineRanges(line)) {
              protectedRanges.push({ from: lineOff + r.from, to: lineOff + r.to });
            }
            for (const iw of matchInlineStatusAndButtons(line, lineOff)) {
              protectedRanges.push({ from: iw.from, to: iw.to });
            }
          }
          lineOff += line.length + 1;
        }
        if (fence && fenceStart >= 0) {
          protectedRanges.push({ from: fenceStart, to: doc.content.length });
        }

        const changes: TextChange[] = [];
        let cursor = 0;
        while (cursor <= doc.content.length) {
          const hit = doc.content.indexOf(fromStr, cursor);
          if (hit === -1) break;
          const hitEnd = hit + fromStr.length;
          const overlapsProtected = protectedRanges.some((r) => hit < r.to && hitEnd > r.from);
          if (!overlapsProtected) {
            changes.push({ from: hit, to: hitEnd, insert: toStr });
          }
          cursor = hitEnd;
        }

        const isEn = ctx.i18n.getLocale().startsWith('en');
        if (changes.length > 0) {
          opts.commit(changes);
          ctx.notifications.notify(
            'success',
            isEn
              ? `Atomically replaced ${changes.length} occurrence(s) (Ctrl+Z undoable)`
              : `已原子替换 ${changes.length} 处内容（支持 Ctrl+Z 一键撤销）`,
          );
        } else {
          ctx.notifications.notify(
            'info',
            isEn
              ? `No replaceable occurrences of "${fromStr}" found in body`
              : `未在正文中找到可替换项「${fromStr}」`,
          );
        }
        return;
      }

      if (spec.startsWith('toggle:') && opts.item) {
        const [a, b] = spec.slice(7).split('|');
        if (!a || !b) return;
        const nextLabel = opts.item.label.includes(a)
          ? opts.item.label.replace(a, b)
          : opts.item.label.includes(b)
            ? opts.item.label.replace(b, a)
            : `${opts.item.label} (${a})`;
        const lineStart = opts.blockFrom + opts.item.lineOffset;
        const lineEnd = lineStart + opts.item.lineLength;
        opts.commit([{ from: lineStart, to: lineEnd, insert: `- ${nextLabel} | ${spec}` }]);
      }
    };

    // 1. Register Plane C Block Widget (`:::actions ... :::`)
    ctx.subscriptions.add(
      ctx.docExtensions.registerBlockWidget({
        id: 'example.inline-actions.block',
        pluginId: manifest.id,
        priority: 50,
        match: (docText) => matchActionsBlocks(docText),
        render: (renderCtx) => {
          const items = (renderCtx.match.data as ParsedActionItem[]) ?? [];
          const root = document.createElement('div');
          root.className = 'looma-actions-card';
          root.setAttribute('data-looma-actions-block', 'true');

          const header = document.createElement('div');
          header.className = 'looma-actions-header';
          const hdrText = ctx.i18n.t('actions.header');
          header.textContent =
            hdrText === 'actions.header'
              ? '⚡ 活文档交互操作栏（点击触发命令或原地事务更新，可 Ctrl+Z 撤销）'
              : hdrText;
          root.appendChild(header);

          const row = document.createElement('div');
          row.className = 'looma-actions-row';

          for (const item of items) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'looma-action-btn';
            btn.textContent = item.label;
            btn.setAttribute('data-looma-action-spec', item.spec);
            btn.addEventListener('mousedown', (e) => {
              e.preventDefault();
              e.stopPropagation();
              void runActionSpec(item.spec, {
                docId: renderCtx.docId,
                blockFrom: renderCtx.match.from,
                blockTo: renderCtx.match.to,
                item,
                commit: renderCtx.commit,
                executeCommand: renderCtx.executeCommand,
              });
            });
            row.appendChild(btn);
          }

          if (items.length === 0) {
            const empty = document.createElement('span');
            empty.style.fontSize = '12px';
            empty.style.color = 'var(--looma-fg-muted)';
            const emptyVal = ctx.i18n.t('actions.emptyHint');
            empty.textContent =
              emptyVal === 'actions.emptyHint'
                ? '暂无动作条目，点击右上角「源码」添加 `- 按钮名 | cmd:命令ID`'
                : emptyVal;
            row.appendChild(empty);
          }

          root.appendChild(row);
          return root;
        },
      }),
    );

    // 1b. Read-only MarkdownPipeline hook so Split Preview & Reading Mode also render pills & action bars cleanly (P2-5)
    ctx.subscriptions.add(
      ctx.markdownPipeline.registerHook({
        id: 'example.inline-actions.preview',
        pluginId: manifest.id,
        stage: 'widget-render',
        priority: 50,
        transform: (html) =>
          renderLivingActionsInHtml(html, (key, fallback) => {
            const val = ctx.i18n.t(key);
            return val === key ? fallback : val;
          }),
      }),
    );

    // 2. Register Plane C Inline Widget (`[status:TODO]` & `[btn:Label|cmd:...]`)
    ctx.subscriptions.add(
      ctx.docExtensions.registerInlineWidget({
        id: 'example.inline-actions.inline',
        pluginId: manifest.id,
        priority: 50,
        matchLine: (lineText, lineFrom) => matchInlineStatusAndButtons(lineText, lineFrom),
        render: (renderCtx) => {
          const data = renderCtx.match.data as
            | { readonly kind: 'status'; readonly status: StatusKind }
            | { readonly kind: 'button'; readonly label: string; readonly spec: string };

          if (data.kind === 'status') {
            const meta = STATUS_META[data.status] ?? STATUS_META.TODO;
            const pill = document.createElement('button');
            pill.type = 'button';
            pill.className = `looma-inline-status-pill ${meta.cls}`;
            const pillKey = `status.pill.${data.status}`;
            const pillLabel = ctx.i18n.t(pillKey);
            pill.textContent = pillLabel === pillKey ? meta.text : pillLabel;
            const tipVal = ctx.i18n.t('actions.statusTooltip');
            pill.title =
              tipVal === 'actions.statusTooltip' ? '点击原地切换状态（支持 Ctrl+Z 撤销）' : tipVal;
            pill.setAttribute('data-looma-status-pill', data.status);
            pill.addEventListener('mousedown', (e) => {
              e.preventDefault();
              e.stopPropagation();
              const next = nextStatus(data.status);
              renderCtx.commit([
                {
                  from: renderCtx.match.from,
                  to: renderCtx.match.to,
                  insert: `[status:${next}]`,
                },
              ]);
            });
            return pill;
          }

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'looma-inline-cmd-btn';
          btn.textContent = `⚡ ${data.label}`;
          const btnPrefixVal = ctx.i18n.t('actions.runTooltip');
          const btnPrefix = btnPrefixVal === 'actions.runTooltip' ? '执行动作：' : btnPrefixVal;
          btn.title = `${btnPrefix}${data.spec}`;
          btn.setAttribute('data-looma-inline-btn', data.label);
          btn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            void runActionSpec(data.spec, {
              docId: renderCtx.docId,
              blockFrom: renderCtx.match.from,
              blockTo: renderCtx.match.to,
              commit: renderCtx.commit,
              executeCommand: renderCtx.executeCommand,
            });
          });
          return btn;
        },
      }),
    );

    // 3. Slash `/` menu items & Command Palette commands
    ctx.subscriptions.add(
      ctx.docExtensions.registerSlashMenuItem({
        id: 'example.slash.actions',
        pluginId: manifest.id,
        label: '多按钮操作栏 (:::actions)',
        keywords: ['actions', 'button', 'toolbar', 'anniu', '按钮', '操作栏'],
        description: '插入可点击触发命令或修改文档的块级按钮面板',
        order: 30,
        execute: ({ docId, range, dispatch }) => {
          const insert = `${DEFAULT_ACTIONS_TEMPLATE}\n`;
          dispatch({
            docId,
            changes: [{ from: range.from, to: range.to, insert }],
            selection: { anchor: range.from + insert.length },
            origin: `plugin:${manifest.id}`,
            addToHistory: true,
          });
        },
      }),
    );

    ctx.subscriptions.add(
      ctx.docExtensions.registerSlashMenuItem({
        id: 'example.slash.status',
        pluginId: manifest.id,
        label: '行内状态切换胶囊 ([status:TODO])',
        keywords: ['status', 'badge', 'pill', 'todo', 'zhuangtai', '状态'],
        description: '插入可原地点击切换 TODO/DOING/DONE 的交互胶囊',
        order: 31,
        execute: ({ docId, range, dispatch }) => {
          const insert = '[status:TODO] ';
          dispatch({
            docId,
            changes: [{ from: range.from, to: range.to, insert }],
            selection: { anchor: range.from + insert.length },
            origin: `plugin:${manifest.id}`,
            addToHistory: true,
          });
        },
      }),
    );

    ctx.subscriptions.add(
      ctx.docExtensions.registerSlashMenuItem({
        id: 'example.slash.inlineBtn',
        pluginId: manifest.id,
        label: '行内命令按钮 ([btn:...])',
        keywords: ['btn', 'inline', 'command', '行内按钮'],
        description: '在句子中插入可直接触发内核命令的微件按钮',
        order: 32,
        execute: ({ docId, range, dispatch }) => {
          const insert = '[btn:切换侧栏|cmd:view.toggleSidebar] ';
          dispatch({
            docId,
            changes: [{ from: range.from, to: range.to, insert }],
            selection: { anchor: range.from + insert.length },
            origin: `plugin:${manifest.id}`,
            addToHistory: true,
          });
        },
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'actions.insertToolbar',
          title: '插入多按钮交互操作栏 (:::actions)',
          category: '活文档',
          when: 'hasActiveDoc',
        },
        () => {
          const doc = ctx.documents.getActiveDocument();
          if (!doc) return;
          const pos = doc.selectionHead ?? doc.content.length;
          const prefix = pos > 0 && doc.content[pos - 1] !== '\n' ? '\n' : '';
          const insert = `${prefix}${DEFAULT_ACTIONS_TEMPLATE}\n`;
          ctx.docExtensions.dispatchTransaction({
            docId: doc.id,
            changes: [{ from: pos, to: pos, insert }],
            selection: { anchor: pos + insert.length },
            origin: `plugin:${manifest.id}`,
            addToHistory: true,
          });
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'actions.insertStatusPill',
          title: '插入行内状态胶囊 ([status:TODO])',
          category: '活文档',
          when: 'hasActiveDoc',
        },
        () => {
          const doc = ctx.documents.getActiveDocument();
          if (!doc) return;
          const pos = doc.selectionHead ?? doc.content.length;
          const insert = '[status:TODO] ';
          ctx.docExtensions.dispatchTransaction({
            docId: doc.id,
            changes: [{ from: pos, to: pos, insert }],
            selection: { anchor: pos + insert.length },
            origin: `plugin:${manifest.id}`,
            addToHistory: true,
          });
        },
        manifest.id,
      ),
    );

    // Plane B: Contribute living-doc insertion actions into editor right-click menu
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'example.actions.ctxInsertToolbar',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '插入多按钮交互操作栏 (:::actions)',
        group: '40.living',
        order: 10,
        action: async () => {
          await ctx.commands.execute('actions.insertToolbar');
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'example.actions.ctxInsertStatus',
        menuId: 'editor',
        pluginId: manifest.id,
        label: '插入行内状态胶囊 ([status:TODO])',
        group: '40.living',
        order: 20,
        action: async () => {
          await ctx.commands.execute('actions.insertStatusPill');
        },
      }),
    );
  },
};
