import React, { useEffect, useMemo, useRef } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import {
  DesktopBridgeToken,
  extractFootnotes,
  extractFrontmatter,
  extractHeadings,
  type DocumentViewMode,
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

/**
 * Lightweight, zero-dependency syntax tokenizer for preview fenced code blocks.
 * Driven purely by `--looma-*` / semantic classes so it adapts to Light/Dark/Eye-Care.
 */
function highlightCodeHtml(rawCode: string, lang: string): string {
  const escaped = escapeHtml(rawCode);
  if (!lang || lang === 'text' || lang === 'txt' || lang === 'plain') {
    return escaped;
  }
  const tokenRe =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|if|else|for|while|class|struct|enum|interface|type|import|export|from|async|await|try|catch|throw|new|public|private|protected|virtual|override|template|typename|namespace|using|auto|void|int|float|double|bool|char|string|true|false|null|nullptr|undefined|def|elif|pass|with|as|in|not|and|or|yield|lambda)\b|\b\d+(?:\.\d+)?\b)/g;

  return escaped.replace(tokenRe, (tok) => {
    if (tok.startsWith('//') || tok.startsWith('/*') || tok.startsWith('#')) {
      return `<span class="looma-tok-comment">${tok}</span>`;
    }
    if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) {
      return `<span class="looma-tok-string">${tok}</span>`;
    }
    if (/^\d/.test(tok)) {
      return `<span class="looma-tok-number">${tok}</span>`;
    }
    return `<span class="looma-tok-keyword">${tok}</span>`;
  });
}

function resolveLocalAssetPath(rawSrc: string, docPath: string | null): string | null {
  if (!rawSrc || /^https?:|^data:|^blob:/i.test(rawSrc)) return null;
  let decoded = rawSrc;
  try {
    decoded = decodeURIComponent(rawSrc);
  } catch {
    decoded = rawSrc;
  }
  if (decoded.startsWith('file://')) return decoded;
  if (/^[a-zA-Z]:[\\/]/.test(decoded) || decoded.startsWith('/')) {
    return decoded;
  }
  if (!docPath) return null;
  const baseDir = docPath.replace(/[\\/][^\\/]+$/, '');
  return `${baseDir}/${decoded.replace(/^\.\//, '')}`;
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
  useLoomaRevision((cb) => ctx.markdownPipeline.onDidChange(cb));

  // Build pure HTML through ALL 4 MarkdownPipeline stages + Frontmatter + Footnotes + Heading IDs
  const safeHtml = useMemo(() => {
    const pipelineCtx = { docId, docPath };
    const pre = ctx.markdownPipeline.runStage('pre-parse', content, pipelineCtx);

    // 1. YAML Frontmatter extraction (Fixes M7)
    const fm = extractFrontmatter(pre);
    const bodyAfterFm = fm ? fm.rest : pre;
    const fmLineOffset = fm ? fm.lineCount : 0;

    // 2. GFM Footnote extraction preserving exact line numbers (Fixes M7 & MarkPad Invariant #6)
    const { text: bodyNoFnDefs, defs: fnDefs } = extractFootnotes(bodyAfterFm, fmLineOffset);
    const afterAst = ctx.markdownPipeline.runStage('ast-transform', bodyNoFnDefs, pipelineCtx);

    // Pre-compute heading line numbers so Reading Mode outline click scrolls cleanly (Fixes P2-3)
    const extractedHeadings = extractHeadings(pre);
    let headingCursor = 0;
    const slugCounts = new Map<string, number>();

    const renderer = new marked.Renderer();
    renderer.heading = function ({ tokens, depth }) {
      const inner = this.parser.parseInline(tokens);
      const plain = inner.replace(/<[^>]+>/g, '');
      const baseSlug = slugifyHeading(plain);
      const count = slugCounts.get(baseSlug) ?? 0;
      slugCounts.set(baseSlug, count + 1);
      const slug = count === 0 ? baseSlug : `${baseSlug}-${count}`;
      const matchedLine = extractedHeadings[headingCursor]?.line;
      headingCursor++;
      const lineAttr = matchedLine ? ` data-looma-line="${matchedLine}"` : '';
      return `<h${depth} id="${escapeHtml(slug)}"${lineAttr}>${inner}</h${depth}>\n`;
    };

    renderer.code = function ({ text, lang }) {
      const cleanLang = (lang ?? '').trim().split(/\s+/)[0] ?? '';
      const highlighted = highlightCodeHtml(text, cleanLang);
      const langClass = cleanLang ? ` class="language-${escapeHtml(cleanLang)}"` : '';
      return `<pre><code${langClass}>${highlighted}</code></pre>\n`;
    };

    // Replace inline footnote refs [^id] outside code spans before/after marked
    let bodyWithFnRefs = afterAst;
    const usedFnOrder: string[] = [];
    if (fnDefs.size > 0) {
      bodyWithFnRefs = afterAst.replace(/\[\^([^\]\s]+)\]/g, (full, id: string) => {
        if (!fnDefs.has(id)) return full;
        if (!usedFnOrder.includes(id)) usedFnOrder.push(id);
        const num = usedFnOrder.indexOf(id) + 1;
        const safeId = escapeHtml(id);
        return `<sup class="looma-fn-sup" id="fnref-${safeId}"><a href="#fn-${safeId}" class="looma-fn-ref">[${num}]</a></sup>`;
      });
    }

    const rawBodyHtml = marked.parse(bodyWithFnRefs, { async: false, renderer }) as string;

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
        'data-looma-frontmatter',
        'data-looma-footnotes',
      ],
    });
    return ctx.markdownPipeline.runStage('post-sanitize', sanitized, pipelineCtx);
  }, [content, docId, docPath, ctx]);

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

    // 1. Resolve local relative, %20-encoded, absolute & file:/// images via main-process data URL (Fixes M10)
    if (desktop) {
      const imgs = el.querySelectorAll<HTMLImageElement>('img[src]');
      imgs.forEach((img) => {
        const src = img.getAttribute('src') ?? '';
        const resolved = resolveLocalAssetPath(src, docPath);
        if (!resolved) return;
        void desktop.readImageAsDataUrl(resolved).then((dataUrl) => {
          if (dataUrl) img.src = dataUrl;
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
        const pat = findQuery.wholeWord ? `(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])` : esc;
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
  }, [safeHtml, docPath, findQuery, findActiveIdx, ctx]);

  // Intercept all link clicks inside preview (External URLs, In-Page #Anchors, Relative Local Files — Fixes P0-6)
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
