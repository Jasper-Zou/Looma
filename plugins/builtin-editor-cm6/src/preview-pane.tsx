import React, { useEffect, useMemo, useRef, useState } from 'react';
import { marked, type Token } from 'marked';
import DOMPurify from 'dompurify';
import {
  DesktopBridgeToken,
  VfsServiceToken,
  WorkspaceServiceToken,
  extractFootnotes,
  extractFrontmatter,
  extractHeadings,
  normalizePathKey,
  parseFenceTransition,
  type DocumentViewMode,
  type FootnoteDefinition,
  type PluginContext,
} from '@looma/plugin-sdk';
import { useLoomaRevision } from '@looma/ui-kit';

// Configure strict GFM with breaks:false (MarkPad Invariant #1: hard break requires two trailing spaces)
marked.setOptions({ gfm: true, breaks: false });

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

export interface PreviewPaneHandle {
  scrollToLine(line: number): void;
  setScrollRatio(ratio: number): void;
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
}: {
  readonly ctx: PluginContext;
  readonly docId: string;
  readonly viewMode: DocumentViewMode;
  readonly content: string;
  readonly docPath: string | null;
  readonly findQuery?: PreviewFindQuery;
  readonly findActiveIdx?: number;
  readonly previewHandleRef?: React.MutableRefObject<PreviewPaneHandle | null>;
}): React.ReactElement {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const pipelineRev = useLoomaRevision((cb) => ctx.markdownPipeline.onDidChange(cb));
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

    // 2. GFM Footnote extraction preserving exact line numbers (Fixes M7 & MarkPad Invariant #6)
    const { text: bodyNoFnDefs, defs: fnDefs } = extractFootnotes(bodyAfterFm, fmLineOffset);
    const afterAst = ctx.markdownPipeline.runStage('ast-transform', bodyNoFnDefs, pipelineCtx);

    // 3. Safe footnote reference replacement strictly outside fenced & inline code (Fixes R3)
    const { text: bodyWithFnRefs, usedOrder: usedFnOrder } = replaceFootnotesOutsideCode(
      afterAst,
      fnDefs,
    );

    // 4. Stamp `loomaLine` ONLY on top-level heading tokens from `marked.lexer` (Fixes L2 quoted heading drift!)
    const extractedHeadings = extractHeadings(pre);
    const tokens = marked.lexer(bodyWithFnRefs);
    let topHeadingIdx = 0;
    for (const tok of tokens) {
      if (tok.type === 'heading' && topHeadingIdx < extractedHeadings.length) {
        (tok as Token & { loomaLine?: number }).loomaLine = extractedHeadings[topHeadingIdx]?.line;
        topHeadingIdx++;
      }
    }

    const slugCounts = new Map<string, number>();
    const renderer = new marked.Renderer();

    renderer.heading = function (headingToken) {
      const inner = this.parser.parseInline(headingToken.tokens);
      const plain = inner.replace(/<[^>]+>/g, '');
      const baseSlug = slugifyHeading(plain);
      const count = slugCounts.get(baseSlug) ?? 0;
      slugCounts.set(baseSlug, count + 1);
      const slug = count === 0 ? baseSlug : `${baseSlug}-${count}`;
      const loomaLine = (headingToken as Token & { loomaLine?: number }).loomaLine;
      const lineAttr = typeof loomaLine === 'number' ? ` data-looma-line="${loomaLine}"` : '';
      return `<h${headingToken.depth} id="${escapeHtml(slug)}"${lineAttr}>${inner}</h${headingToken.depth}>\n`;
    };

    renderer.code = function ({ text, lang }) {
      const cleanLang = (lang ?? '').trim().split(/\s+/)[0] ?? '';
      const highlighted = highlightCodeHtml(text, cleanLang);
      const langClass = cleanLang ? ` class="language-${escapeHtml(cleanLang)}"` : '';
      return `<pre><code${langClass}>${highlighted}</code></pre>\n`;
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
      fmHtml = `<aside class="looma-frontmatter-card" data-looma-frontmatter="true">${rows}</aside>\n`;
    }

    // Footnote definitions section HTML
    let fnSectionHtml = '';
    if (usedFnOrder.length > 0) {
      const items = usedFnOrder
        .map((id) => {
          const def = fnDefs.get(id);
          const safeId = escapeHtml(id);
          const renderedDef = marked.parseInline(def?.text ?? '', { async: false }) as string;
          return `<li id="fn-${safeId}"><span class="looma-fn-text">${renderedDef}</span> <a href="#fnref-${safeId}" class="looma-fn-back" title="返回正文">↩</a></li>`;
        })
        .join('');
      fnSectionHtml = `\n<section class="looma-footnotes" data-looma-footnotes="true"><hr /><ol>${items}</ol></section>`;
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
        'data-looma-src',
        'data-looma-frontmatter',
        'data-looma-footnotes',
      ],
    });
    return ctx.markdownPipeline.runStage('post-sanitize', sanitized, pipelineCtx);
  }, [effectiveContent, docId, docPath, ctx, pipelineRev]);

  // Expose scrollToLine & proportional scroll sync handle for Outline + Split mode (Fixes P2-3)
  useEffect(() => {
    if (!previewHandleRef) return;
    previewHandleRef.current = {
      scrollToLine(line: number) {
        const scroller = scrollContainerRef.current;
        const article = articleRef.current;
        if (!scroller || !article) return;
        const exact = article.querySelector<HTMLElement>(`[data-looma-line="${line}"]`);
        if (exact) {
          exact.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        const totalLines = Math.max(1, content.split('\n').length);
        const ratio = Math.max(0, Math.min(1, (line - 1) / totalLines));
        scroller.scrollTop = Math.round(
          ratio * Math.max(0, scroller.scrollHeight - scroller.clientHeight),
        );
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
    return () => {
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
      btn.textContent = '复制代码';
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
          btn.textContent = '已复制 ✓';
          btn.classList.add('is-copied');
          if (resetTimer) window.clearTimeout(resetTimer);
          resetTimer = window.setTimeout(() => {
            btn.textContent = '复制代码';
            btn.classList.remove('is-copied');
          }, 1500);
        })();
      });
      wrap.appendChild(btn);
    });
    return () => {
      cancelled = true;
    };
  }, [safeHtml, docPath, findQuery, findActiveIdx, ctx, assetRev]);

  // Intercept all link clicks inside preview (External URLs, mailto:, In-Page #Anchors, Relative Local Files)
  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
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

    const resolved = resolveLocalAssetPath(href.split('#')[0] ?? href, docPath);
    if (resolved && ctx.commands.has('file.openPath')) {
      void ctx.commands.execute('file.openPath', resolved);
    }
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
      onContextMenu={handlePreviewContextMenu}
      data-looma-preview-pane="true"
    >
      <article ref={articleRef} className="looma-markdown" />
    </div>
  );
}
