import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Replace, X } from 'lucide-react';
import {
  assertSafeRegexPattern,
  ContextMenuServiceToken,
  ModalHostToken,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { useLoomaRevision } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.find-replace',
  name: '统一查找与替换浮层',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.tsx',
  description: '在编辑/分屏/源码/阅读全模式下支持实时计数、大小写、全词、正则与可撤销批量替换',
  author: 'Looma Core',
  capabilities: ['ui.slot'],
  essentialInSafeMode: false,
};

interface FindMatch {
  readonly from: number;
  readonly to: number;
}

const EMPTY_FIND_RESULT: { readonly matches: FindMatch[]; readonly error: string | null } = {
  matches: [],
  error: null,
};

export function buildSearchRegex(
  query: string,
  opts: { caseSensitive: boolean; wholeWord: boolean; regex: boolean },
  globalFlag = true,
): RegExp {
  if (opts.regex) assertSafeRegexPattern(query);
  const body = opts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Apply ASCII word boundaries when query edge is ASCII word char; keep CJK continuous sentences matchable (Fixes L4-3)
  let pattern = body;
  if (opts.wholeWord) {
    const left = /^[A-Za-z0-9_]/.test(query) ? '(?<![A-Za-z0-9_])' : '';
    const right = /[A-Za-z0-9_]$/.test(query) ? '(?![A-Za-z0-9_])' : '';
    pattern = `${left}(?:${body})${right}`;
  }
  const flags = `${globalFlag ? 'g' : ''}${opts.caseSensitive ? '' : 'i'}u`;
  return new RegExp(pattern, flags);
}

export function computeMatches(
  text: string,
  query: string,
  opts: { caseSensitive: boolean; wholeWord: boolean; regex: boolean },
): { matches: FindMatch[]; error: string | null } {
  if (!query) return { matches: [], error: null };
  try {
    const re = buildSearchRegex(query, opts, true);
    const matches: FindMatch[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      matches.push({ from: m.index, to: m.index + m[0].length });
      if (matches.length >= 2000) break;
    }
    return { matches, error: null };
  } catch (err) {
    return { matches: [], error: err instanceof Error ? err.message : '正则语法错误' };
  }
}

export function computeReplacementText(
  matchedSlice: string,
  query: string,
  replacement: string,
  opts: { caseSensitive: boolean; wholeWord: boolean; regex: boolean },
): string {
  if (!opts.regex) return replacement;
  try {
    const single = buildSearchRegex(query, { ...opts, wholeWord: false }, false);
    return matchedSlice.replace(single, replacement);
  } catch {
    return replacement;
  }
}

export function computeNextActiveMatchIndex(
  content: string,
  target: FindMatch,
  insert: string,
  query: string,
  opts: { caseSensitive: boolean; wholeWord: boolean; regex: boolean },
): number {
  const afterEnd = target.from + insert.length;
  const nextContent = content.slice(0, target.from) + insert + content.slice(target.to);
  const { matches } = computeMatches(nextContent, query, opts);
  if (matches.length === 0) return 0;
  const nextIdx = matches.findIndex((m) => m.from >= afterEnd);
  return nextIdx >= 0 ? nextIdx : 0;
}

interface FindBarController {
  open: boolean;
  showReplace: boolean;
  focusSeq: number;
  prefillQuery?: string;
  listeners: Set<() => void>;
  notify(): void;
}

function FindReplaceBar({
  ctx,
  state,
}: {
  readonly ctx: PluginContext;
  readonly state: FindBarController;
}): React.ReactElement | null {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = (): void => setTick((t) => t + 1);
    state.listeners.add(fn);
    return () => {
      state.listeners.delete(fn);
    };
  }, [state]);

  // P2-7: Only subscribe to document changes while the Find bar is actually open!
  useEffect(() => {
    if (!state.open) return;
    const sub = ctx.documents.onDidChange(() => setTick((t) => t + 1));
    return () => sub.dispose();
  }, [ctx, state.open]);

  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  const isEn = ctx.i18n.getLocale().startsWith('en');
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };
  const doc = ctx.documents.getActiveDocument();
  const isReading = doc?.viewMode === 'reading';

  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const hadHighlightsRef = useRef(false);

  // P1-10: Prefill current single-line selection & focus/select input when Find opens
  useEffect(() => {
    if (!state.open) return;
    if (typeof state.prefillQuery === 'string' && state.prefillQuery.length > 0) {
      setQuery(state.prefillQuery);
      setActiveIndex(0);
      state.prefillQuery = undefined;
    }
    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      }
    });
  }, [state.open, state.focusSeq]);

  const close = (): void => {
    state.open = false;
    state.notify();
    if (ctx.commands.has('editor.setSearchHighlights')) {
      void ctx.commands.execute('editor.setSearchHighlights', [], undefined);
    }
    // P1-10: Return keyboard focus straight back to the editor when closing Find bar
    if (ctx.commands.has('editor.focus')) {
      requestAnimationFrame(() => {
        void ctx.commands.execute('editor.focus');
      });
    }
  };

  // P1-10: Allow pressing Escape even when focus has returned to the editor to dismiss Find bar,
  // while yielding to higher-priority transient popups (Modal, ContextMenu, Slash menu).
  useEffect(() => {
    if (!state.open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const modalOpen = Boolean(ctx.services.tryGet(ModalHostToken)?.getActiveModal());
      const menuOpen = Boolean(ctx.services.tryGet(ContextMenuServiceToken)?.getActiveSession());
      const slashOpen = Boolean(ctx.contextKeys.get('slashMenuOpen'));
      if (modalOpen || menuOpen || slashOpen) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ctx, state.open]);

  const { matches, error } = useMemo(
    () =>
      doc && state.open && query
        ? computeMatches(doc.content, query, { caseSensitive, wholeWord, regex })
        : EMPTY_FIND_RESULT,
    [doc?.content, query, caseSensitive, wholeWord, regex, state.open],
  );

  const safeIdx = matches.length > 0 ? activeIndex % matches.length : 0;

  useEffect(() => {
    if (!ctx.commands.has('editor.setSearchHighlights')) return;
    if (!state.open || !query || matches.length === 0) {
      // Never dispatch redundant clear transactions on every keystroke while Find bar is closed!
      if (hadHighlightsRef.current) {
        hadHighlightsRef.current = false;
        void ctx.commands.execute('editor.setSearchHighlights', [], undefined);
      }
      return;
    }
    hadHighlightsRef.current = true;
    const ranges = matches.map((m, idx) => ({
      from: m.from,
      to: m.to,
      active: idx === safeIdx,
    }));
    void ctx.commands.execute('editor.setSearchHighlights', ranges, {
      query,
      caseSensitive,
      regex,
      wholeWord,
      activeIdx: safeIdx,
    });
  }, [state.open, query, matches, safeIdx, caseSensitive, regex, wholeWord, ctx]);

  if (!state.open || !doc) return null;

  const replaceCurrent = (): void => {
    if (isReading) return;
    const target = matches[safeIdx];
    if (!target) return;
    const opts = { caseSensitive, wholeWord, regex };
    const slice = doc.content.slice(target.from, target.to);
    const insert = computeReplacementText(slice, query, replacement, opts);
    // Advance past the newly inserted text so self-matching replacements (e.g. `foo` -> `foobar`) never loop on index 0 (Fixes B-12)
    const nextIdx = computeNextActiveMatchIndex(doc.content, target, insert, query, opts);
    ctx.docExtensions.dispatchTransaction({
      docId: doc.id,
      changes: [{ from: target.from, to: target.to, insert }],
      origin: 'plugin:builtin.find-replace',
      addToHistory: true,
    });
    setActiveIndex(nextIdx);
  };

  const replaceAll = (): void => {
    if (isReading || matches.length === 0) return;
    ctx.docExtensions.dispatchTransaction({
      docId: doc.id,
      changes: matches.map((m) => ({
        from: m.from,
        to: m.to,
        insert: computeReplacementText(doc.content.slice(m.from, m.to), query, replacement, {
          caseSensitive,
          wholeWord,
          regex,
        }),
      })),
      origin: 'plugin:builtin.find-replace',
      addToHistory: true,
    });
    ctx.notifications.notify(
      'success',
      isEn ? `Replaced ${matches.length} occurrence(s)` : `已替换 ${matches.length} 处匹配`,
    );
  };

  return (
    <div
      className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs"
      style={{
        background: 'var(--looma-bg-elevated)',
        borderBottom: '1px solid var(--looma-border-subtle)',
      }}
      data-looma-find-bar="true"
    >
      <div className="flex items-center gap-1">
        <input
          ref={inputRef}
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
            if (e.key === 'Enter' && matches.length > 0) {
              e.preventDefault();
              setActiveIndex((i) =>
                e.shiftKey ? (i - 1 + matches.length) % matches.length : (i + 1) % matches.length,
              );
            }
          }}
          placeholder={tr('find.placeholder', '查找内容…')}
          className="w-52 rounded px-2 py-1 text-xs outline-none"
          style={{
            background: 'var(--looma-bg-canvas)',
            border: `1px solid ${error ? 'var(--looma-danger)' : 'var(--looma-border-strong)'}`,
            color: 'var(--looma-fg-primary)',
          }}
        />

        {[
          {
            label: 'Aa',
            title: tr('find.caseSensitive', '区分大小写'),
            active: caseSensitive,
            toggle: () => setCaseSensitive((v) => !v),
          },
          {
            label: 'W',
            title: tr('find.wholeWord', '全词匹配'),
            active: wholeWord,
            toggle: () => setWholeWord((v) => !v),
          },
          {
            label: '.*',
            title: tr('find.regex', '正则表达式'),
            active: regex,
            toggle: () => setRegex((v) => !v),
          },
        ].map((opt) => (
          <button
            key={opt.label}
            type="button"
            title={opt.title}
            onClick={opt.toggle}
            className="rounded px-1.5 py-1 font-mono text-[11px] font-medium"
            style={{
              background: opt.active ? 'var(--looma-accent)' : 'var(--looma-bg-sidebar)',
              color: opt.active ? 'var(--looma-accent-fg)' : 'var(--looma-fg-secondary)',
            }}
          >
            {opt.label}
          </button>
        ))}

        <span
          className="mx-1 min-w-[52px] text-center font-mono text-[11px]"
          style={{ color: 'var(--looma-fg-muted)' }}
        >
          {error
            ? tr('find.invalid', '无效')
            : matches.length > 0
              ? `${safeIdx + 1}/${matches.length}`
              : '0/0'}
        </span>

        <button
          type="button"
          title={tr('find.prev', '上一个 (Shift+Enter)')}
          onClick={() =>
            matches.length && setActiveIndex((i) => (i - 1 + matches.length) % matches.length)
          }
          className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
        >
          <ChevronUp size={13} />
        </button>
        <button
          type="button"
          title={tr('find.next', '下一个 (Enter)')}
          onClick={() => matches.length && setActiveIndex((i) => (i + 1) % matches.length)}
          className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
        >
          <ChevronDown size={13} />
        </button>
        {!isReading && (
          <button
            type="button"
            title={tr('find.toggleReplace', '展开 / 收起替换')}
            onClick={() => {
              state.showReplace = !state.showReplace;
              state.notify();
            }}
            className="rounded p-1 hover:bg-[var(--looma-bg-hover)]"
            style={{ color: state.showReplace ? 'var(--looma-accent)' : undefined }}
          >
            <Replace size={13} />
          </button>
        )}
      </div>

      {state.showReplace && !isReading && (
        <div className="flex items-center gap-1" data-looma-replace-controls="true">
          <input
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close();
              }
              if (e.key === 'Enter') replaceCurrent();
            }}
            placeholder={tr('replace.placeholder', '替换为…')}
            className="w-44 rounded px-2 py-1 text-xs outline-none"
            style={{
              background: 'var(--looma-bg-canvas)',
              border: '1px solid var(--looma-border-strong)',
              color: 'var(--looma-fg-primary)',
            }}
          />
          <button
            type="button"
            onClick={replaceCurrent}
            className="rounded px-2 py-1 text-[11px] font-medium"
            style={{
              background: 'var(--looma-bg-sidebar)',
              border: '1px solid var(--looma-border-subtle)',
            }}
          >
            {tr('find.replace', '替换')}
          </button>
          <button
            type="button"
            onClick={replaceAll}
            className="rounded px-2 py-1 text-[11px] font-medium"
            style={{
              background: 'var(--looma-accent-soft)',
              color: 'var(--looma-accent)',
            }}
          >
            {tr('find.replaceAll', '全部替换')}
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={close}
        title={tr('find.close', '关闭查找 (Esc)')}
        className="ml-auto rounded p-1 hover:bg-[var(--looma-bg-hover)]"
        style={{ color: 'var(--looma-fg-muted)' }}
      >
        <X size={13} />
      </button>
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    const state: FindBarController = {
      open: false,
      showReplace: false,
      focusSeq: 0,
      listeners: new Set(),
      notify() {
        for (const fn of [...this.listeners]) fn();
      },
    };

    ctx.subscriptions.add(
      ctx.slots.register({
        id: 'find-replace.toolbar',
        slot: 'main.toolbar',
        pluginId: manifest.id,
        order: 5,
        render: () => <FindReplaceBar ctx={ctx} state={state} />,
      }),
    );

    const captureSelectedPrefill = (): string | undefined => {
      const active = ctx.documents.getActiveDocument();
      if (!active) return undefined;
      if (active.viewMode === 'reading') {
        const domSel = (window.getSelection()?.toString() ?? '').trim();
        if (domSel.length > 0 && domSel.length <= 120 && !domSel.includes('\n')) return domSel;
        return undefined;
      }
      const from = Math.min(active.selectionAnchor, active.selectionHead);
      const to = Math.max(active.selectionAnchor, active.selectionHead);
      if (to <= from || to - from > 120) return undefined;
      const slice = active.content.slice(from, to);
      if (!slice || slice.includes('\n') || slice.includes('\r')) return undefined;
      return slice;
    };

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'edit.find',
          title: '在当前文档中查找',
          category: '编辑',
          when: 'hasActiveDoc',
          defaultKeybinding: 'CmdOrCtrl+F',
        },
        () => {
          state.prefillQuery = captureSelectedPrefill();
          state.open = true;
          state.showReplace = false;
          state.focusSeq++;
          state.notify();
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('edit.find', 'CmdOrCtrl+F', {
        when: 'hasActiveDoc',
        pluginId: manifest.id,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'edit.replace',
          title: '在当前文档中查找并替换',
          category: '编辑',
          when: 'hasActiveDoc && viewMode != "reading"',
          defaultKeybinding: 'CmdOrCtrl+H',
        },
        () => {
          const active = ctx.documents.getActiveDocument();
          if (active?.viewMode === 'reading') return;
          state.prefillQuery = captureSelectedPrefill();
          state.open = true;
          state.showReplace = true;
          state.focusSeq++;
          state.notify();
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('edit.replace', 'CmdOrCtrl+H', {
        when: 'hasActiveDoc && viewMode != "reading"',
        pluginId: manifest.id,
      }),
    );
  },
};
