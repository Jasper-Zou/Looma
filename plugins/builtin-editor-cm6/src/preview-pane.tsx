import React, { useEffect, useMemo, useRef, useState } from 'react';
import { marked, type Token, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
import {
  DesktopBridgeToken,
  VfsServiceToken,
  WorkspaceServiceToken,
  extractFootnotes,
  extractFrontmatter,
  normalizePathKey,
  parseFenceTransition,
  type DocumentViewMode,
  type FootnoteDefinition,
  type LocateScrollOptions,
  type PluginContext,
  type PreviewBlockAnchor,
  type PreviewPaneHandle,
} from '@looma/plugin-sdk';
import { useLoomaRevision } from '@looma/ui-kit';

export type { PreviewPaneHandle };

// Configure strict GFM with breaks:false (MarkPad Invariant #1: hard break requires two trailing spaces)
marked.setOptions({ gfm: true, breaks: false });

type AnnotatedToken = Token & {
  loomaLine?: number;
  loomaLineEnd?: number;
  loomaTableLines?: { readonly header: number; readonly rows: ReadonlyArray<number> };
};

function buildLineStarts(text: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts: ReadonlyArray<number>, offset: number, baseLine: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return baseLine + lo;
}

function computeSpanForRaw(
  raw: string,
  startOffset: number,
  lineStarts: ReadonlyArray<number>,
  baseLine: number,
): { readonly startLine: number; readonly endLine: number } {
  let lead = 0;
  while (lead < raw.length && (raw[lead] === '\n' || raw[lead] === '\r')) lead++;
  let trail = raw.length;
  while (trail > lead && (raw[trail - 1] === '\n' || raw[trail - 1] === '\r')) trail--;
  const startLine = offsetToLine(lineStarts, startOffset + lead, baseLine);
  const endOffset = trail > lead ? startOffset + trail - 1 : startOffset + lead;
  const endLine = Math.max(startLine, offsetToLine(lineStarts, endOffset, baseLine));
  return { startLine, endLine };
}

function stripBlockquotePrefixWithLines(
  raw: string,
  startLine: number,
): {
  readonly stripped: string;
  readonly lineNumbers: number[];
} {
  const rawLines = raw.split('\n');
  const outLines: string[] = [];
  const lineNumbers: number[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]!;
    outLines.push(line.replace(/^ {0,3}> ?/, ''));
    lineNumbers.push(startLine + i);
  }
  return { stripped: outLines.join('\n'), lineNumbers };
}

/**
 * Walk `marked.lexer` tokens and stamp exact 1-based `[loomaLine, loomaLineEnd]` source lines
 * onto every block (headings, paragraphs, code blocks, blockquotes, list items, table rows, hr, html).
 */
export function annotateTokensWithSourceLines(
  tokens: ReadonlyArray<Token>,
  sourceText: string,
  baseLine: number,
  lineMap?: ReadonlyArray<number>,
): void {
  const lineStarts = buildLineStarts(sourceText);
  const mapLine = (relLine: number): number => {
    if (!lineMap) return relLine;
    const idx = Math.max(0, Math.min(lineMap.length - 1, relLine - baseLine));
    return lineMap[idx] ?? relLine;
  };

  let cursor = 0;
  for (const rawTok of tokens) {
    const tok = rawTok as AnnotatedToken;
    const raw = typeof tok.raw === 'string' ? tok.raw : '';
    let pos = raw ? sourceText.indexOf(raw, cursor) : cursor;
    // M2-B1 fallback: if marked normalized leading indentation differently, locate by first non-empty line
    if (pos < 0 && raw) {
      const firstNonEmpty = raw
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 0);
      if (firstNonEmpty) {
        const approx = sourceText.indexOf(firstNonEmpty, cursor);
        if (approx >= 0) {
          const lineStart = sourceText.lastIndexOf('\n', approx) + 1;
          pos = Math.max(cursor, lineStart);
        }
      }
    }
    if (pos < 0) pos = cursor;
    if (raw) {
      const advance = sourceText.startsWith(raw, pos) ? raw.length : 0;
      cursor = pos + advance;
    }

    const span = computeSpanForRaw(raw, pos, lineStarts, baseLine);
    const startLine = mapLine(span.startLine);
    const endLine = mapLine(span.endLine);
    tok.loomaLine = startLine;
    tok.loomaLineEnd = endLine;

    if (tok.type === 'list') {
      const listTok = tok as Tokens.List & AnnotatedToken;
      let itemCursor = 0;
      for (const item of listTok.items) {
        const itemRaw = item.raw ?? '';
        let itemPos = itemRaw ? raw.indexOf(itemRaw, itemCursor) : itemCursor;
        if (itemPos < 0) itemPos = itemCursor;
        if (itemRaw) itemCursor = itemPos + itemRaw.length;
        const itemSpan = computeSpanForRaw(itemRaw, pos + itemPos, lineStarts, baseLine);
        const annotatedItem = item as Tokens.ListItem & AnnotatedToken;
        annotatedItem.loomaLine = mapLine(itemSpan.startLine);
        annotatedItem.loomaLineEnd = mapLine(itemSpan.endLine);

        // Recursively annotate nested sub-lists or block children inside list items (M2-B1 dedent fix)
        if (Array.isArray(item.tokens) && item.tokens.length > 0) {
          const itemRelBase = itemSpan.startLine;
          const itemLineCount = Math.max(1, itemSpan.endLine - itemSpan.startLine + 1);
          const itemLineMap = Array.from({ length: itemLineCount }, (_, i) =>
            mapLine(itemRelBase + i),
          );
          const trimmedItemRaw = itemRaw.replace(/^\n+/, '');
          const rawItemLines = trimmedItemRaw.split('\n');
          const firstLine = rawItemLines[0] ?? '';
          const markerPrefixMatch = /^( {0,3}(?:[-+*]|\d+[.)]) +)/.exec(firstLine);
          const firstLineStripMatch = /^( {0,3}(?:[-+*]|\d+[.)]) +(?:\[[ xX]\] )?)/.exec(firstLine);
          const indentWidth = markerPrefixMatch ? markerPrefixMatch[0].length : 0;
          const cleanItemText = rawItemLines
            .map((ln, idx) => {
              if (idx === 0) {
                return firstLineStripMatch ? ln.slice(firstLineStripMatch[0].length) : ln;
              }
              if (indentWidth <= 0) return ln;
              let stripped = 0;
              let cols = 0;
              while (cols < indentWidth && stripped < ln.length) {
                if (ln[stripped] === ' ') {
                  stripped++;
                  cols++;
                } else if (ln[stripped] === '\t') {
                  stripped++;
                  cols += 4 - (cols % 4);
                } else {
                  break;
                }
              }
              return ln.slice(stripped);
            })
            .join('\n');
          annotateTokensWithSourceLines(item.tokens, cleanItemText, 1, itemLineMap);
        }
      }
    } else if (tok.type === 'table') {
      const tableTok = tok as Tokens.Table & AnnotatedToken;
      const headerLine = startLine;
      const rowLines: number[] = [];
      for (let r = 0; r < tableTok.rows.length; r++) {
        rowLines.push(Math.min(endLine, startLine + 2 + r));
      }
      tableTok.loomaTableLines = { header: headerLine, rows: rowLines };
    } else if (tok.type === 'blockquote') {
      const bqTok = tok as Tokens.Blockquote & AnnotatedToken;
      if (Array.isArray(bqTok.tokens) && bqTok.tokens.length > 0) {
        let leadNl = 0;
        while (leadNl < raw.length && raw[leadNl] === '\n') leadNl++;
        const trimmedRaw = raw.slice(leadNl);
        const { stripped, lineNumbers } = stripBlockquotePrefixWithLines(trimmedRaw, startLine);
        annotateTokensWithSourceLines(bqTok.tokens, stripped, 1, lineNumbers);
      }
    }
  }
}

function lineAttrsOf(tok: unknown): string {
  const t = tok as AnnotatedToken | undefined;
  if (typeof t?.loomaLine !== 'number') return '';
  const end = typeof t.loomaLineEnd === 'number' ? t.loomaLineEnd : t.loomaLine;
  return ` data-looma-line="${t.loomaLine}" data-looma-line-end="${end}"`;
}

function injectAttrsOnRootTag(html: string, tagName: string, attrs: string): string {
  if (!attrs) return html;
  const re = new RegExp(`^<(${tagName})(\\s|>|\\/)`, 'i');
  return html.replace(re, `<$1${attrs}$2`);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function slugifyHeading(text: string): string {
  const clean = text
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return clean || 'section';
}

const HASH_COMMENT_LANGS = new Set([
  'py',
  'python',
  'sh',
  'bash',
  'zsh',
  'shell',
  'yaml',
  'yml',
  'toml',
  'rb',
  'ruby',
  'pl',
  'perl',
  'r',
  'makefile',
  'cmake',
  'dockerfile',
  'conf',
  'ini',
  'powershell',
  'ps1',
]);

/**
 * Lightweight, entity-safe syntax tokenizer for preview fenced code blocks (Fixes R2).
 * Tokenizes RAW unescaped code first, then HTML-escapes every slice individually so
 * single/double quotes and `<>&` are NEVER corrupted or mistaken for `#` comments.
 */
export function highlightCodeHtml(rawCode: string, lang: string): string {
  const normLang = lang.trim().toLowerCase();
  if (!normLang || normLang === 'text' || normLang === 'txt' || normLang === 'plain') {
    return escapeHtml(rawCode);
  }

  const hashComment = HASH_COMMENT_LANGS.has(normLang) ? '|#[^\\n]*' : '';
  const tokenRe = new RegExp(
    `(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/${hashComment}|"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`|\\b(?:const|let|var|function|return|if|else|for|while|class|struct|enum|interface|type|import|export|from|async|await|try|catch|throw|new|public|private|protected|virtual|override|template|typename|namespace|using|auto|void|int|float|double|bool|char|string|true|false|null|nullptr|undefined|def|elif|pass|with|as|in|not|and|or|yield|lambda)\\b|\\b\\d+(?:\\.\\d+)?\\b)`,
    'g',
  );

  let out = '';
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(rawCode)) !== null) {
    if (m.index > lastIndex) {
      out += escapeHtml(rawCode.slice(lastIndex, m.index));
    }
    const tok = m[0];
    const escapedTok = escapeHtml(tok);
    let cls = 'looma-tok-keyword';
    if (tok.startsWith('//') || tok.startsWith('/*') || tok.startsWith('#')) {
      cls = 'looma-tok-comment';
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) {
      cls = 'looma-tok-string';
    } else if (/^\d/.test(tok)) {
      cls = 'looma-tok-number';
    }
    out += `<span class="${cls}">${escapedTok}</span>`;
    lastIndex = m.index + tok.length;
  }
  if (lastIndex < rawCode.length) {
    out += escapeHtml(rawCode.slice(lastIndex));
  }
  return out;
}

/**
 * Replace inline GFM footnote references `[^id]` strictly outside fenced code blocks,
 * indented code blocks, multi-backtick inline code spans, and backslash escapes (Fixes R3).
 */
export function replaceFootnotesOutsideCode(
  markdown: string,
  fnDefs: ReadonlyMap<string, FootnoteDefinition>,
): { readonly text: string; readonly usedOrder: ReadonlyArray<string> } {
  if (fnDefs.size === 0) return { text: markdown, usedOrder: [] };

  const lines = markdown.split('\n');
  const outLines: string[] = [];
  const usedOrder: string[] = [];
  const citeCounts = new Map<string, number>();

  let fence: { char: string; len: number } | null = null;
  let prevBlank = true;

  const replaceInLine = (line: string): string => {
    let out = '';
    let i = 0;
    while (i < line.length) {
      // Skip backslash escapes
      if (line[i] === '\\' && i + 1 < line.length) {
        out += line.slice(i, i + 2);
        i += 2;
        continue;
      }
      // Skip CommonMark §6.1 backtick code spans of arbitrary backtick count
      if (line[i] === '`') {
        let tickLen = 0;
        while (i + tickLen < line.length && line[i + tickLen] === '`') tickLen++;
        const openEnd = i + tickLen;
        let j = openEnd;
        let foundClose = -1;
        while (j < line.length) {
          if (line[j] === '`') {
            let closeLen = 0;
            while (j + closeLen < line.length && line[j + closeLen] === '`') closeLen++;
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
          out += line.slice(i, foundClose);
          i = foundClose;
          continue;
        }
        out += line.slice(i, openEnd);
        i = openEnd;
        continue;
      }

      if (line[i] === '[' && line[i + 1] === '^') {
        const rest = line.slice(i);
        const fnMatch = /^\[\^([^\]\s]+)\]/.exec(rest);
        if (fnMatch) {
          const id = fnMatch[1] ?? '';
          if (fnDefs.has(id)) {
            if (!usedOrder.includes(id)) usedOrder.push(id);
            const num = usedOrder.indexOf(id) + 1;
            const citeIdx = (citeCounts.get(id) ?? 0) + 1;
            citeCounts.set(id, citeIdx);
            const safeId = escapeHtml(id);
            const refId = citeIdx === 1 ? `fnref-${safeId}` : `fnref-${safeId}-${citeIdx}`;
            out += `<sup class="looma-fn-sup" id="${refId}"><a href="#fn-${safeId}" class="looma-fn-ref">[${num}]</a></sup>`;
            i += fnMatch[0].length;
            continue;
          }
        }
      }

      out += line[i]!;
      i++;
    }
    return out;
  };

  for (const line of lines) {
    const transition = parseFenceTransition(line, fence);
    if (transition !== 'unchanged') {
      fence = transition;
      outLines.push(line);
      prevBlank = false;
      continue;
    }
    if (fence) {
      outLines.push(line);
      continue;
    }
    // Preserve indented code blocks (4+ spaces or tab after a blank line)
    if (prevBlank && /^(?: {4}|\t)/.test(line)) {
      outLines.push(line);
      continue;
    }
    const isBlank = line.trim().length === 0;
    outLines.push(isBlank ? line : replaceInLine(line));
    prevBlank = isBlank;
  }

  return { text: outLines.join('\n'), usedOrder };
}

function normalizeFsPath(raw: string): string {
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

function isWithinBoundary(targetPath: string, boundaryDir: string): boolean {
  const isWin = /^[a-zA-Z]:\//.test(boundaryDir) || /^[a-zA-Z]:\//.test(targetPath);
  const normTarget = normalizeFsPath(targetPath);
  const normBoundary = normalizeFsPath(boundaryDir).replace(/\/+$/, '');
  const a = isWin ? normTarget.toLowerCase() : normTarget;
  const b = isWin ? normBoundary.toLowerCase() : normBoundary;
  return a === b || a.startsWith(`${b}/`);
}

function stripFileProtocol(raw: string): string {
  if (!raw.startsWith('file://')) return raw;
  const stripped = raw.replace(/^file:\/{2,3}/i, '');
  return /^[a-zA-Z]:/.test(stripped) ? stripped : `/${stripped}`;
}

export function resolveLocalAssetPath(
  rawSrc: string,
  docPath: string | null,
  workspaceRoot?: string | null,
): string | null {
  if (!rawSrc || /^https?:|^data:|^blob:/i.test(rawSrc)) return null;
  let decoded = rawSrc;
  try {
    decoded = decodeURIComponent(rawSrc);
  } catch {
    decoded = rawSrc;
  }

  const docDir = docPath ? normalizeFsPath(docPath.replace(/[\\/][^\\/]+$/, '')) : null;
  const wsDir = workspaceRoot ? normalizeFsPath(workspaceRoot) : null;
  const boundary =
    wsDir && docDir
      ? isWithinBoundary(docDir, wsDir)
        ? wsDir
        : docDir
      : (wsDir ?? docDir ?? null);

  let resolved: string | null = null;
  if (decoded.startsWith('file://')) {
    resolved = normalizeFsPath(stripFileProtocol(decoded));
  } else if (/^[a-zA-Z]:[\\/]/.test(decoded) || decoded.startsWith('/')) {
    resolved = normalizeFsPath(decoded);
  } else if (docDir) {
    resolved = normalizeFsPath(`${docDir}/${decoded.replace(/^\.\//, '')}`);
  } else {
    return null;
  }

  // Enforce workspace/document directory containment whenever a saved document or workspace context exists
  if (boundary && !isWithinBoundary(resolved, boundary)) {
    return null;
  }
  return resolved;
}

export interface PreviewFindQuery {
  readonly query: string;
  readonly caseSensitive: boolean;
  readonly regex: boolean;
  readonly wholeWord: boolean;
}

const MAX_IMAGE_CACHE_ENTRIES = 150;
const localImageDataUrlCache = new Map<string, string>();

function rememberCachedImage(key: string, dataUrl: string): void {
  const normKey = normalizePathKey(key);
  if (localImageDataUrlCache.size >= MAX_IMAGE_CACHE_ENTRIES) {
    const oldest = localImageDataUrlCache.keys().next().value;
    if (oldest !== undefined) localImageDataUrlCache.delete(oldest);
  }
  localImageDataUrlCache.set(normKey, dataUrl);
}

export function invalidateLocalImageCache(filePath?: string): void {
  if (!filePath) {
    localImageDataUrlCache.clear();
    return;
  }
  localImageDataUrlCache.delete(normalizePathKey(filePath));
}

export function MarkdownPreviewPane({
  ctx,
  docId,
  viewMode,
  content,
  docPath,
  findQuery,
  findActiveIdx,
  previewHandleRef,
  onPreviewScroll,
  onPreviewClick,
}: {
  readonly ctx: PluginContext;
  readonly docId: string;
  readonly viewMode: DocumentViewMode;
  readonly content: string;
  readonly docPath: string | null;
  readonly findQuery?: PreviewFindQuery;
  readonly findActiveIdx?: number;
  readonly previewHandleRef?: React.MutableRefObject<PreviewPaneHandle | null>;
  readonly onPreviewScroll?: (scrollTop: number) => void;
  readonly onPreviewClick?: (info: {
    readonly line: number;
    readonly endLine: number;
    readonly fraction: number;
  }) => void;
}): React.ReactElement {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const leafLineNodesRef = useRef<HTMLElement[]>([]);
  const flashTimerRef = useRef<number | null>(null);
  const onPreviewScrollRef = useRef(onPreviewScroll);
  onPreviewScrollRef.current = onPreviewScroll;
  const onPreviewClickRef = useRef(onPreviewClick);
  onPreviewClickRef.current = onPreviewClick;
  const pipelineRev = useLoomaRevision((cb) => ctx.markdownPipeline.onDidChange(cb));
  const i18nRev = useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  const [assetRev, setAssetRev] = useState(0);

  // R-01: Invalidate cached local image data URLs immediately on `.draw.svg` save or external disk change
  useEffect(() => {
    const evSub = ctx.events.onAfter<{ path?: string }>('asset:saved', (payload) => {
      invalidateLocalImageCache(payload?.path);
      setAssetRev((v) => v + 1);
    });
    const vfs = ctx.services.tryGet(VfsServiceToken);
    const vfsSub = vfs?.onExternalChange((ev) => {
      invalidateLocalImageCache(ev.path);
      setAssetRev((v) => v + 1);
    });
    return () => {
      evSub.dispose();
      vfsSub?.dispose();
    };
  }, [ctx]);

  // Debounce split-mode preview rendering (140ms) during typing while keeping Reading mode & tab switch instant!
  const [renderedContent, setRenderedContent] = useState<{
    readonly docId: string;
    readonly text: string;
  }>(() => ({ docId, text: content }));

  useEffect(() => {
    if (viewMode !== 'split' || renderedContent.docId !== docId) {
      if (renderedContent.docId !== docId || renderedContent.text !== content) {
        setRenderedContent({ docId, text: content });
      }
      return;
    }
    if (renderedContent.text === content) return;
    const t = setTimeout(() => {
      setRenderedContent({ docId, text: content });
    }, 140);
    return () => clearTimeout(t);
  }, [docId, content, viewMode]);

  const effectiveContent = renderedContent.docId === docId ? renderedContent.text : content;

  // Build pure HTML through ALL 4 MarkdownPipeline stages + Frontmatter + Footnotes + Top-level Heading Line IDs
  const safeHtml = useMemo(() => {
    const pipelineCtx = { docId, docPath };
    const pre = ctx.markdownPipeline.runStage('pre-parse', effectiveContent, pipelineCtx);

    // 1. YAML Frontmatter extraction (Fixes M7)
    const fm = extractFrontmatter(pre);
    const bodyAfterFm = fm ? fm.rest : pre;
    const fmLineOffset = fm ? fm.lineCount : 0;

    // 2. GFM Footnote extraction preserving exact 1-based line numbers (M2-B1 & MarkPad Invariant #6)
    const { text: bodyNoFnDefs, defs: fnDefs } = extractFootnotes(bodyAfterFm, fmLineOffset + 1);
    const afterAst = ctx.markdownPipeline.runStage('ast-transform', bodyNoFnDefs, pipelineCtx);

    // 3. Safe footnote reference replacement strictly outside fenced & inline code (Fixes R3)
    const { text: bodyWithFnRefs, usedOrder: usedFnOrder } = replaceFootnotesOutsideCode(
      afterAst,
      fnDefs,
    );

    // 4. Stamp exact 1-based [loomaLine, loomaLineEnd] onto EVERY block token (headings, paragraphs,
    // code fences, blockquotes, list items, table rows, hr, block html) for strict scroll alignment!
    const tokens = marked.lexer(bodyWithFnRefs);
    annotateTokensWithSourceLines(tokens, bodyWithFnRefs, fmLineOffset + 1);

    const slugCounts = new Map<string, number>();
    const renderer = new marked.Renderer();

    renderer.heading = function (headingToken) {
      const inner = this.parser.parseInline(headingToken.tokens);
      const plain = inner.replace(/<[^>]+>/g, '');
      const baseSlug = slugifyHeading(plain);
      const count = slugCounts.get(baseSlug) ?? 0;
      slugCounts.set(baseSlug, count + 1);
      const slug = count === 0 ? baseSlug : `${baseSlug}-${count}`;
      return `<h${headingToken.depth} id="${escapeHtml(slug)}"${lineAttrsOf(headingToken)}>${inner}</h${headingToken.depth}>\n`;
    };

    renderer.paragraph = function (token) {
      const base = marked.Renderer.prototype.paragraph.call(this, token);
      return injectAttrsOnRootTag(base, 'p', lineAttrsOf(token));
    };

    renderer.blockquote = function (token) {
      const base = marked.Renderer.prototype.blockquote.call(this, token);
      return injectAttrsOnRootTag(base, 'blockquote', lineAttrsOf(token));
    };

    renderer.hr = function (token) {
      return `<hr${lineAttrsOf(token)} />\n`;
    };

    renderer.list = function (token) {
      const base = marked.Renderer.prototype.list.call(this, token);
      return injectAttrsOnRootTag(base, token.ordered ? 'ol' : 'ul', lineAttrsOf(token));
    };

    renderer.listitem = function (item) {
      const base = marked.Renderer.prototype.listitem.call(this, item);
      return injectAttrsOnRootTag(base, 'li', lineAttrsOf(item));
    };

    renderer.table = function (token) {
      const ann = token as Tokens.Table & AnnotatedToken;
      const tblLines = ann.loomaTableLines;
      let headerCells = '';
      for (let j = 0; j < token.header.length; j++) {
        headerCells += this.tablecell(token.header[j]!);
      }
      const headerLineAttr = tblLines
        ? ` data-looma-line="${tblLines.header}" data-looma-line-end="${tblLines.header}"`
        : '';
      const headerHtml = `<tr${headerLineAttr}>\n${headerCells}</tr>\n`;

      let bodyHtml = '';
      for (let r = 0; r < token.rows.length; r++) {
        const row = token.rows[r]!;
        let cells = '';
        for (let c = 0; c < row.length; c++) {
          cells += this.tablecell(row[c]!);
        }
        const rLine = tblLines?.rows[r];
        const rowAttr =
          typeof rLine === 'number'
            ? ` data-looma-line="${rLine}" data-looma-line-end="${rLine}"`
            : '';
        bodyHtml += `<tr${rowAttr}>\n${cells}</tr>\n`;
      }
      const tbody = bodyHtml ? `<tbody>${bodyHtml}</tbody>` : '';
      return `<table${lineAttrsOf(token)}>\n<thead>\n${headerHtml}</thead>\n${tbody}</table>\n`;
    };

    renderer.code = function (codeToken) {
      const { text, lang } = codeToken;
      const cleanLang = (lang ?? '').trim().split(/\s+/)[0] ?? '';
      const highlighted = highlightCodeHtml(text, cleanLang);
      const langClass = cleanLang ? ` class="language-${escapeHtml(cleanLang)}"` : '';
      return `<pre${lineAttrsOf(codeToken)}><code${langClass}>${highlighted}</code></pre>\n`;
    };

    renderer.html = function (htmlToken) {
      const rawHtml = htmlToken.text;
      if ('block' in htmlToken && htmlToken.block) {
        const attrs = lineAttrsOf(htmlToken);
        if (attrs) {
          return rawHtml.replace(/^(\s*<[a-zA-Z][\w-]*)(\s|>|\/)/, `$1${attrs}$2`);
        }
      }
      return rawHtml;
    };

    // Preserve local paths (including Windows `C:/...`) via `data-looma-src` so DOMPurify never strips them (Fixes L1)
    renderer.image = function ({ href, title, text }) {
      const rawHref = href ?? '';
      const altAttr = ` alt="${escapeHtml(text ?? '')}"`;
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      if (/^(https?:|data:|blob:)/i.test(rawHref)) {
        return `<img src="${escapeHtml(rawHref)}"${altAttr}${titleAttr} />`;
      }
      return `<img data-looma-src="${escapeHtml(rawHref)}"${altAttr}${titleAttr} />`;
    };

    const rawBodyHtml = marked.parser(tokens, { renderer });

    // Frontmatter metadata card HTML
    let fmHtml = '';
    if (fm && fm.entries.length > 0) {
      const rows = fm.entries
        .map(
          (entry) =>
            `<div class="looma-fm-row"><span class="looma-fm-key">${escapeHtml(entry.key)}</span><span class="looma-fm-val">${escapeHtml(entry.value)}</span></div>`,
        )
        .join('');
      fmHtml = `<aside class="looma-frontmatter-card" data-looma-frontmatter="true" data-looma-line="1" data-looma-line-end="${fm.lineCount}">${rows}</aside>\n`;
    }

    // Footnote definitions section HTML
    let fnSectionHtml = '';
    if (usedFnOrder.length > 0) {
      const totalLines = Math.max(1, pre.split('\n').length);
      let firstFnLine = totalLines;
      for (const id of usedFnOrder) {
        const def = fnDefs.get(id);
        if (def && typeof def.line === 'number' && def.line < firstFnLine) {
          firstFnLine = def.line;
        }
      }
      const items = usedFnOrder
        .map((id) => {
          const def = fnDefs.get(id);
          const safeId = escapeHtml(id);
          const renderedDef = marked.parseInline(def?.text ?? '', { async: false }) as string;
          const fnLineAttr =
            def && typeof def.line === 'number'
              ? ` data-looma-line="${def.line}" data-looma-line-end="${def.line}"`
              : '';
          const backTitleVal = ctx.i18n.t('preview.backToText');
          const backTitle = backTitleVal === 'preview.backToText' ? '返回正文' : backTitleVal;
          return `<li id="fn-${safeId}"${fnLineAttr}><span class="looma-fn-text">${renderedDef}</span> <a href="#fnref-${safeId}" class="looma-fn-back" title="${escapeHtml(backTitle)}">↩</a></li>`;
        })
        .join('');
      fnSectionHtml = `\n<section class="looma-footnotes" data-looma-footnotes="true" data-looma-line="${firstFnLine}" data-looma-line-end="${totalLines}"><hr /><ol>${items}</ol></section>`;
    }

    const widgetStage = ctx.markdownPipeline.runStage(
      'widget-render',
      `${fmHtml}${rawBodyHtml}${fnSectionHtml}`,
      pipelineCtx,
    );

    const sanitized = DOMPurify.sanitize(widgetStage, {
      USE_PROFILES: { html: true },
      ADD_ATTR: [
        'open',
        'target',
        'id',
        'align',
        'data-looma-line',
        'data-looma-line-end',
        'data-looma-src',
        'data-looma-frontmatter',
        'data-looma-footnotes',
      ],
    });
    return ctx.markdownPipeline.runStage('post-sanitize', sanitized, pipelineCtx);
  }, [effectiveContent, docId, docPath, ctx, pipelineRev, i18nRev]);

  // M2-E1: Cache leaf `[data-looma-line]` DOM elements once per render so scroll sync avoids O(N^2) queries
  useEffect(() => {
    const article = articleRef.current;
    if (!article) {
      leafLineNodesRef.current = [];
      return;
    }
    const all = Array.from(article.querySelectorAll<HTMLElement>('[data-looma-line]'));
    leafLineNodesRef.current = all.filter((el) => !el.querySelector('[data-looma-line]'));
  }, [safeHtml]);

  // Expose full SDK PreviewPaneHandle: block anchor metrics, smooth/aligned scrollToLine, flash highlight
  useEffect(() => {
    if (!previewHandleRef) return;

    const getLeafNodes = (article: HTMLElement): ReadonlyArray<HTMLElement> => {
      const cached = leafLineNodesRef.current;
      if (cached.length > 0 && cached[0]?.isConnected && article.contains(cached[0])) {
        return cached;
      }
      const fresh = Array.from(article.querySelectorAll<HTMLElement>('[data-looma-line]')).filter(
        (el) => !el.querySelector('[data-looma-line]'),
      );
      leafLineNodesRef.current = fresh;
      return fresh;
    };

    const findBestElementForLine = (article: HTMLElement, line: number): HTMLElement | null => {
      const candidates = getLeafNodes(article);
      let bestMatch: { el: HTMLElement; span: number } | null = null;
      let nearestBefore: { el: HTMLElement; dist: number } | null = null;
      let nearestAfter: { el: HTMLElement; dist: number } | null = null;

      for (const el of candidates) {
        const start = Number(el.dataset.loomaLine);
        const end = Number(el.dataset.loomaLineEnd ?? start);
        if (!Number.isFinite(start)) continue;

        if (line >= start && line <= end) {
          const span = Math.max(0, end - start);
          if (!bestMatch || span <= bestMatch.span) {
            bestMatch = { el, span };
          }
        } else if (end < line) {
          const dist = line - end;
          if (!nearestBefore || dist < nearestBefore.dist) {
            nearestBefore = { el, dist };
          }
        } else if (start > line) {
          const dist = start - line;
          if (!nearestAfter || dist < nearestAfter.dist) {
            nearestAfter = { el, dist };
          }
        }
      }

      if (bestMatch) return bestMatch.el;
      if (nearestBefore && nearestAfter) {
        return nearestBefore.dist <= nearestAfter.dist ? nearestBefore.el : nearestAfter.el;
      }
      return nearestBefore?.el ?? nearestAfter?.el ?? null;
    };

    const flashElement = (el: HTMLElement | null): void => {
      if (!el) return;
      const article = articleRef.current;
      if (article) {
        article.querySelectorAll('.looma-locate-flash').forEach((n) => {
          n.classList.remove('looma-locate-flash');
        });
      }
      // Force reflow so rapid repeated clicks retrigger the animation cleanly
      void el.offsetWidth;
      el.classList.add('looma-locate-flash');
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => {
        el.classList.remove('looma-locate-flash');
        flashTimerRef.current = null;
      }, 980);
    };

    const getBlockAnchors = (): ReadonlyArray<PreviewBlockAnchor> => {
      const scroller = scrollContainerRef.current;
      const article = articleRef.current;
      if (!scroller || !article) return [];
      const scrollerRect = scroller.getBoundingClientRect();
      const baseScroll = scroller.scrollTop;
      const nodes = getLeafNodes(article);
      const anchors: PreviewBlockAnchor[] = [];
      for (const el of nodes) {
        const startLine = Number(el.dataset.loomaLine);
        const endLine = Number(el.dataset.loomaLineEnd ?? startLine);
        if (!Number.isFinite(startLine) || startLine < 1) continue;
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0 && rect.width <= 0) continue;
        const top = rect.top - scrollerRect.top + baseScroll;
        anchors.push({
          startLine,
          endLine: Number.isFinite(endLine) && endLine >= startLine ? endLine : startLine,
          top,
          height: rect.height,
        });
      }
      anchors.sort((a, b) => a.startLine - b.startLine || a.top - b.top);
      return anchors;
    };

    const handle: PreviewPaneHandle = {
      get scrollEl() {
        return scrollContainerRef.current;
      },
      get articleEl() {
        return articleRef.current;
      },
      getBlockAnchors,
      flashLine(line: number) {
        const article = articleRef.current;
        if (!article) return;
        flashElement(findBestElementForLine(article, line));
      },
      scrollToLine(line: number, options?: LocateScrollOptions) {
        const scroller = scrollContainerRef.current;
        const article = articleRef.current;
        if (!scroller || !article) return;
        const align = options?.align ?? 'top';
        const behavior: ScrollBehavior = options?.smooth ? 'smooth' : 'auto';
        const targetEl = findBestElementForLine(article, line);
        if (targetEl) {
          const scrollerRect = scroller.getBoundingClientRect();
          const elRect = targetEl.getBoundingClientRect();
          const elTop = elRect.top - scrollerRect.top + scroller.scrollTop;
          const start = Number(targetEl.dataset.loomaLine);
          const end = Number(targetEl.dataset.loomaLineEnd ?? start);
          let intraFrac = 0;
          if (typeof options?.fraction === 'number') {
            intraFrac = Math.max(0, Math.min(1, options.fraction));
          } else if (end > start && line >= start && line <= end) {
            intraFrac = (line - start) / Math.max(1, end - start);
          }
          const focusY = elTop + intraFrac * elRect.height;
          const targetTop =
            align === 'center'
              ? Math.max(0, focusY - scroller.clientHeight * 0.42)
              : Math.max(0, elTop - 16);
          scroller.scrollTo({ top: Math.round(targetTop), behavior });
          if (options?.highlight) flashElement(targetEl);
          return;
        }
        const totalLines = Math.max(1, content.split('\n').length);
        const ratio = Math.max(0, Math.min(1, (line - 1) / totalLines));
        const fallbackTop = Math.round(
          ratio * Math.max(0, scroller.scrollHeight - scroller.clientHeight),
        );
        scroller.scrollTo({ top: fallbackTop, behavior });
      },
      setScrollTop(scrollTop: number, smooth = false) {
        const scroller = scrollContainerRef.current;
        if (!scroller) return;
        const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        const clamped = Math.max(0, Math.min(max, Math.round(scrollTop)));
        if (smooth) {
          scroller.scrollTo({ top: clamped, behavior: 'smooth' });
        } else {
          scroller.scrollTop = clamped;
        }
      },
      setScrollRatio(ratio: number) {
        const scroller = scrollContainerRef.current;
        if (!scroller) return;
        const clamped = Math.max(0, Math.min(1, ratio));
        scroller.scrollTop = Math.round(
          clamped * Math.max(0, scroller.scrollHeight - scroller.clientHeight),
        );
      },
    };
    previewHandleRef.current = handle;
    return () => {
      if (flashTimerRef.current) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      previewHandleRef.current = null;
    };
  }, [content, previewHandleRef]);

  // Render clean HTML, resolve local images, apply clean find highlights, then attach hover code copy buttons
  useEffect(() => {
    const el = articleRef.current;
    if (!el) return;
    // ALWAYS reset to pristine HTML before mutating DOM -> eliminates nested <mark> & stale highlights (Fixes P0-3)
    el.innerHTML = safeHtml;

    const desktop = ctx.services.tryGet(DesktopBridgeToken);

    // 1. Resolve local relative, %20-encoded, Windows C:/... absolute & file:/// images via data URL (Fixes M10, L1 & R-01)
    let cancelled = false;
    if (desktop) {
      const workspaceRoot = ctx.services.tryGet(WorkspaceServiceToken)?.getRootDir() ?? null;
      const imgs = el.querySelectorAll<HTMLImageElement>('img[data-looma-src], img[src]');
      imgs.forEach((img) => {
        const src = img.getAttribute('data-looma-src') || img.getAttribute('src') || '';
        const resolved = resolveLocalAssetPath(src, docPath, workspaceRoot);
        if (!resolved) return;
        const cacheKey = normalizePathKey(resolved);
        const cachedUrl = localImageDataUrlCache.get(cacheKey);
        if (cachedUrl) {
          img.src = cachedUrl;
        }
        // Always revalidate against main-process mtime+size cache so overwritten images / .draw.svg never stay stale
        void desktop.readImageAsDataUrl(resolved).then((dataUrl) => {
          if (cancelled || !dataUrl) return;
          if (dataUrl !== cachedUrl) {
            rememberCachedImage(cacheKey, dataUrl);
            img.src = dataUrl;
          }
        });
      });
    }

    // 2. Tag GFM task list items cleanly so bullets never overlap checkboxes (Fixes M9)
    el.querySelectorAll<HTMLLIElement>('li').forEach((li) => {
      if (li.querySelector(':scope > input[type="checkbox"]')) {
        li.classList.add('looma-task-item');
      }
    });

    // 3. Highlight search matches cleanly on pristine DOM (before injecting UI buttons!)
    if (findQuery && findQuery.query) {
      try {
        const esc = findQuery.regex
          ? findQuery.query
          : findQuery.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        let pat = esc;
        if (findQuery.wholeWord) {
          const left = /^[A-Za-z0-9_]/.test(findQuery.query) ? '(?<![A-Za-z0-9_])' : '';
          const right = /[A-Za-z0-9_]$/.test(findQuery.query) ? '(?![A-Za-z0-9_])' : '';
          pat = `${left}(?:${esc})${right}`;
        }
        const re = new RegExp(pat, findQuery.caseSensitive ? 'gu' : 'giu');
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        let cur: Node | null;
        while ((cur = walker.nextNode())) nodes.push(cur as Text);
        let hitIndex = 0;
        for (const textNode of nodes) {
          const text = textNode.nodeValue ?? '';
          re.lastIndex = 0;
          if (!re.test(text)) continue;
          re.lastIndex = 0;
          const frag = document.createDocumentFragment();
          let last = 0;
          let m: RegExpExecArray | null;
          while ((m = re.exec(text)) !== null) {
            if (m[0].length === 0) break;
            if (m.index > last) {
              frag.appendChild(document.createTextNode(text.slice(last, m.index)));
            }
            const mark = document.createElement('mark');
            mark.className =
              hitIndex === findActiveIdx
                ? 'looma-find-hit looma-find-hit-active'
                : 'looma-find-hit';
            mark.textContent = m[0];
            frag.appendChild(mark);
            hitIndex++;
            last = m.index + m[0].length;
          }
          if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
          textNode.parentNode?.replaceChild(frag, textNode);
        }
        const activeMark = el.querySelector<HTMLElement>('mark.looma-find-hit-active');
        activeMark?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch {
        // Ignore invalid regex during typing
      }
    }

    // 4. Wrap every <pre> in .looma-pre-wrap with sibling copy button so pre.textContent stays 100% pure! (Fixes M10)
    const copyLabelVal = ctx.i18n.t('preview.copyCode');
    const copyLabel = copyLabelVal === 'preview.copyCode' ? '复制代码' : copyLabelVal;
    const copiedLabelVal = ctx.i18n.t('preview.copiedCode');
    const copiedLabel = copiedLabelVal === 'preview.copiedCode' ? '已复制 ✓' : copiedLabelVal;
    const preBlocks = el.querySelectorAll<HTMLPreElement>('pre');
    preBlocks.forEach((pre) => {
      if (pre.parentElement?.classList.contains('looma-pre-wrap')) return;
      const codeEl = pre.querySelector('code');
      const codeText = codeEl ? (codeEl.textContent ?? '') : (pre.textContent ?? '');

      const wrap = document.createElement('div');
      wrap.className = 'looma-pre-wrap';
      pre.parentNode?.insertBefore(wrap, pre);
      wrap.appendChild(pre);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'looma-code-copy-btn';
      btn.textContent = copyLabel;
      btn.setAttribute('data-looma-code-copy', 'true');
      let resetTimer: number | null = null;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void (async () => {
          if (desktop) {
            await desktop.writeClipboardText(codeText);
          } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
            await navigator.clipboard.writeText(codeText);
          }
          btn.textContent = copiedLabel;
          btn.classList.add('is-copied');
          if (resetTimer) window.clearTimeout(resetTimer);
          resetTimer = window.setTimeout(() => {
            btn.textContent = copyLabel;
            btn.classList.remove('is-copied');
          }, 1500);
        })();
      });
      wrap.appendChild(btn);
    });
    return () => {
      cancelled = true;
    };
  }, [safeHtml, docPath, findQuery, findActiveIdx, ctx, assetRev, i18nRev]);

  // Intercept all link clicks inside preview AND forward non-interactive block clicks for Click-to-Locate
  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
    if (anchor) {
      const href = anchor.getAttribute('href') ?? '';
      if (!href) return;
      e.preventDefault();
      e.stopPropagation();

      if (href.startsWith('#')) {
        const rawId = href.slice(1);
        let decoded = rawId;
        try {
          decoded = decodeURIComponent(rawId);
        } catch {
          decoded = rawId;
        }
        const root = articleRef.current;
        const targetEl =
          root?.querySelector<HTMLElement>(`[id="${CSS.escape(decoded)}"]`) ??
          root?.querySelector<HTMLElement>(`[id="${CSS.escape(slugifyHeading(decoded))}"]`);
        targetEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }

      if (/^(https?|mailto):/i.test(href)) {
        void ctx.services.tryGet(DesktopBridgeToken)?.openExternalUrl(href);
        return;
      }

      const workspaceRoot = ctx.services.tryGet(WorkspaceServiceToken)?.getRootDir() ?? null;
      const resolved = resolveLocalAssetPath(href.split('#')[0] ?? href, docPath, workspaceRoot);
      if (resolved && ctx.commands.has('file.openPath')) {
        void ctx.commands.execute('file.openPath', resolved);
      }
      return;
    }

    // Ignore clicks on interactive controls (code copy buttons, checkboxes) or text drag selections
    if (!onPreviewClickRef.current || !target) return;
    if (target.closest('button, input, textarea, select, .looma-code-copy-btn')) return;
    const selText = window.getSelection()?.toString() ?? '';
    if (selText.trim().length > 0) return;

    const blockEl = target.closest<HTMLElement>('[data-looma-line]');
    if (!blockEl) return;
    const startLine = Number(blockEl.dataset.loomaLine);
    const endLine = Number(blockEl.dataset.loomaLineEnd ?? startLine);
    if (!Number.isFinite(startLine) || startLine < 1) return;
    const rect = blockEl.getBoundingClientRect();
    const fraction =
      rect.height > 0 ? Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) : 0;
    onPreviewClickRef.current({
      line: startLine,
      endLine: Number.isFinite(endLine) && endLine >= startLine ? endLine : startLine,
      fraction,
    });
  };

  const handlePreviewScroll = (): void => {
    const scroller = scrollContainerRef.current;
    if (!scroller) return;
    onPreviewScrollRef.current?.(scroller.scrollTop);
  };

  const handlePreviewContextMenu = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    const targetEl = e.target as HTMLElement | null;
    const preWrap = targetEl?.closest('.looma-pre-wrap');
    const preEl = preWrap?.querySelector('pre') ?? targetEl?.closest('pre') ?? null;
    const codeEl = preEl?.querySelector('code') ?? null;
    const codeText = preEl ? (codeEl ? (codeEl.textContent ?? '') : (preEl.textContent ?? '')) : '';
    const linkEl = targetEl?.closest('a[href]') as HTMLAnchorElement | null;
    const linkHref = linkEl?.getAttribute('href') ?? '';
    const selectedText = window.getSelection()?.toString() ?? '';

    ctx.contextMenu.show(
      'preview',
      {
        docId,
        viewMode,
        selectedText,
        hasSelection: selectedText.length > 0,
        inCodeBlock: Boolean(preEl && codeText.length > 0),
        codeText,
        linkHref,
        previewEl: articleRef.current,
      },
      { x: e.clientX, y: e.clientY },
    );
  };

  return (
    <div
      ref={scrollContainerRef}
      className="h-full w-full overflow-y-auto"
      style={{ background: 'var(--looma-bg-canvas)' }}
      onClick={handlePreviewClick}
      onScroll={handlePreviewScroll}
      onContextMenu={handlePreviewContextMenu}
      data-looma-preview-pane="true"
    >
      <article ref={articleRef} className="looma-markdown" />
    </div>
  );
}
