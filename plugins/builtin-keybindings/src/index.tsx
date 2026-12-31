import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Keyboard, RotateCcw, Unlink } from 'lucide-react';
import {
  ModalHostToken,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { formatShortcutDisplay, useLoomaRevision } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.keybindings',
  name: '可视化快捷键管理器',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.tsx',
  description: '支持按键录制、严格区分「解除绑定」与「恢复默认」，并实时检测快捷键冲突',
  author: 'Looma Core',
  capabilities: ['ui.slot'],
  essentialInSafeMode: false,
};

function KeybindingsModal({ ctx }: { readonly ctx: PluginContext }): React.ReactElement {
  useLoomaRevision((cb) => ctx.keybindings.onDidChange(cb));
  useLoomaRevision((cb) => ctx.commands.onDidChange(cb));
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };

  const [filter, setFilter] = useState('');
  const [recordingId, setRecordingId] = useState<string | null>(null);

  // Shield global KernelRoot capture listener while recording a new keybinding (Fixes P2-1)
  useEffect(() => {
    ctx.contextKeys.set('recordingKeybinding', recordingId !== null);
    return () => {
      ctx.contextKeys.set('recordingKeybinding', false);
    };
  }, [ctx, recordingId]);

  const isEn = ctx.i18n.getLocale().startsWith('en');
  const entries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const kbMap = new Map(ctx.keybindings.list().map((e) => [e.commandId, e]));
    const seen = new Set<string>();
    const combined: Array<{
      readonly commandId: string;
      readonly defaultCombo: string;
      readonly effectiveCombo: string;
      readonly customized: boolean;
      readonly title: string;
      readonly category: string;
    }> = [];

    // P1-8: Include ALL user-facing commands (even those with no default keybinding)
    for (const cmd of ctx.commands.list()) {
      if (cmd.descriptor.hiddenInPalette) continue;
      const id = cmd.descriptor.id;
      seen.add(id);
      const kb = kbMap.get(id);
      const effectiveCombo = kb ? kb.effectiveCombo : ctx.keybindings.getEffectiveCombo(id);
      const defaultCombo = kb ? kb.defaultCombo : '';
      const customized = kb ? kb.customized : ctx.keybindings.isCustomized(id);
      combined.push({
        commandId: id,
        defaultCombo,
        effectiveCombo,
        customized,
        title: tr(`cmd.${id}`, cmd.descriptor.title),
        category: tr(
          `cmdCat.${cmd.descriptor.category ?? '其它'}`,
          cmd.descriptor.category ?? '其它',
        ),
      });
    }

    // Also include any keybinding-only entries whose command was not hidden
    for (const entry of kbMap.values()) {
      if (seen.has(entry.commandId)) continue;
      const cmd = ctx.commands.get(entry.commandId);
      if (cmd?.descriptor.hiddenInPalette) continue;
      combined.push({
        commandId: entry.commandId,
        defaultCombo: entry.defaultCombo,
        effectiveCombo: entry.effectiveCombo,
        customized: entry.customized,
        title: tr(`cmd.${entry.commandId}`, cmd?.descriptor.title ?? entry.commandId),
        category: tr(
          `cmdCat.${cmd?.descriptor.category ?? '其它'}`,
          cmd?.descriptor.category ?? '其它',
        ),
      });
    }

    return combined
      .filter(
        (e) =>
          !q ||
          `${e.category} ${e.title} ${e.commandId} ${e.effectiveCombo} ${formatShortcutDisplay(e.effectiveCombo)}`
            .toLowerCase()
            .includes(q),
      )
      .sort(
        (a, b) =>
          a.category.localeCompare(b.category, 'zh-CN') || a.title.localeCompare(b.title, 'zh-CN'),
      );
  }, [ctx, filter]);

  const conflicts = ctx.keybindings.findConflicts();
  const conflictCommandSet = useMemo(() => {
    const set = new Set<string>();
    for (const c of conflicts) for (const id of c.commandIds) set.add(id);
    return set;
  }, [conflicts]);

  const handleRecordKey = (commandId: string, e: React.KeyboardEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      setRecordingId(null);
      return;
    }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    // Recover physical ASCII key when Alt produces accented chars on macOS (mirrors KernelRoot B-16)
    let key = e.key;
    if (e.altKey) {
      if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3).toLowerCase();
      else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
    }
    const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
    const isFunctionKey = /^F([1-9]|1[0-2])$/i.test(key);
    // P1-8: Reject bare single printable characters (with or without Shift) that would hijack typing!
    if (!hasModifier && !isFunctionKey) {
      ctx.notifications.notify(
        'warning',
        isEn
          ? 'Please include a modifier (Ctrl / Alt) or use F1–F12 so normal typing is not hijacked.'
          : '请使用 Ctrl / Alt 组合键或 F1–F12 功能键，避免拦截正常打字输入。',
      );
      return;
    }
    const parts: string[] = [];
    if (e.ctrlKey || e.metaKey) parts.push('ctrl');
    if (e.altKey) parts.push('alt');
    if (e.shiftKey && key !== '+') parts.push('shift');
    const normKey =
      key === ' ' ? 'space' : key === '+' ? '=' : key === 'Delete' ? 'delete' : key.toLowerCase();
    parts.push(normKey);
    ctx.keybindings.setOverride(commandId, parts.join('+'));
    setRecordingId(null);
  };

  return (
    <div className="flex flex-col gap-3 p-4" data-looma-keybindings="true">
      <div className="flex items-center justify-between gap-2">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={tr('kb.searchPlaceholder', '搜索命令名称、分组或按键组合…')}
          className="min-w-0 flex-1 rounded-md px-3 py-1.5 text-xs outline-none"
          style={{
            background: 'var(--looma-bg-canvas)',
            border: '1px solid var(--looma-border-strong)',
            color: 'var(--looma-fg-primary)',
          }}
        />
        <button
          type="button"
          onClick={() => {
            ctx.keybindings.resetAllOverrides();
            ctx.notifications.notify('info', tr('kb.resetAll', '已恢复全部默认快捷键'));
          }}
          className="flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium"
          style={{
            background: 'var(--looma-bg-sidebar)',
            border: '1px solid var(--looma-border-subtle)',
          }}
        >
          <RotateCcw size={12} /> {tr('kb.resetAll', '全部恢复默认')}
        </button>
      </div>

      {conflicts.length > 0 && (
        <div
          className="flex items-center gap-2 rounded-md px-3 py-2 text-xs"
          style={{
            background: 'rgba(217, 119, 6, 0.14)',
            border: '1px solid rgba(217, 119, 6, 0.35)',
            color: 'var(--looma-warning, #D97706)',
          }}
        >
          <AlertTriangle size={14} />
          <span>
            {isEn
              ? `Detected ${conflicts.length} shortcut conflict(s) (${conflicts.map((c) => formatShortcutDisplay(c.combo)).join(', ')}). Re-record or unbind one of them.`
              : `检测到 ${conflicts.length} 组快捷键冲突（${conflicts.map((c) => formatShortcutDisplay(c.combo)).join('、')}），请重新录制或解除其中一项绑定。`}
          </span>
        </div>
      )}

      <div
        className="max-h-[52vh] overflow-y-auto rounded-lg"
        style={{ border: '1px solid var(--looma-border-subtle)' }}
      >
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr style={{ background: 'var(--looma-bg-sidebar)', color: 'var(--looma-fg-muted)' }}>
              <th className="px-3 py-2 text-left font-medium">{tr('kb.colCommand', '命令')}</th>
              <th className="px-3 py-2 text-left font-medium">{tr('kb.colKey', '当前按键')}</th>
              <th className="px-3 py-2 text-right font-medium">
                {tr('kb.colActions', '操作（解绑 ≠ 恢复默认）')}
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => {
              const isRecording = recordingId === entry.commandId;
              const hasConflict = conflictCommandSet.has(entry.commandId);
              return (
                <tr
                  key={entry.commandId}
                  style={{ borderTop: '1px solid var(--looma-border-subtle)' }}
                >
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px]"
                        style={{
                          background: 'var(--looma-bg-sidebar)',
                          color: 'var(--looma-fg-muted)',
                        }}
                      >
                        {entry.category}
                      </span>
                      <span className="font-medium">{entry.title}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {isRecording ? (
                      <input
                        autoFocus
                        readOnly
                        value={tr('kb.recording', '请直接按下组合键… (Esc 取消)')}
                        onKeyDown={(e) => handleRecordKey(entry.commandId, e)}
                        onBlur={() => setRecordingId(null)}
                        className="w-44 rounded px-2 py-0.5 text-[11px] outline-none"
                        style={{
                          background: 'var(--looma-accent-soft)',
                          border: '1px solid var(--looma-accent)',
                          color: 'var(--looma-accent)',
                        }}
                      />
                    ) : entry.effectiveCombo ? (
                      <span className="inline-flex items-center gap-1.5">
                        <kbd
                          className="rounded px-2 py-0.5 font-mono text-[11px]"
                          style={{
                            background: hasConflict
                              ? 'rgba(220, 38, 38, 0.14)'
                              : 'var(--looma-bg-sidebar)',
                            color: hasConflict ? 'var(--looma-danger)' : 'var(--looma-fg-primary)',
                            border: `1px solid ${hasConflict ? 'var(--looma-danger)' : 'var(--looma-border-subtle)'}`,
                          }}
                        >
                          {formatShortcutDisplay(entry.effectiveCombo)}
                        </kbd>
                        {entry.customized && (
                          <span className="text-[10px]" style={{ color: 'var(--looma-accent)' }}>
                            {tr('kb.customized', '已自定义')}
                          </span>
                        )}
                      </span>
                    ) : (
                      <span
                        className="text-[11px] italic"
                        style={{ color: 'var(--looma-fg-muted)' }}
                      >
                        {entry.customized
                          ? tr('kb.unbound', '已解除绑定')
                          : tr('kb.unassigned', '未设置')}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setRecordingId(entry.commandId)}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] hover:bg-[var(--looma-bg-hover)]"
                        style={{ color: 'var(--looma-accent)' }}
                      >
                        <Keyboard size={11} /> {tr('kb.record', '录制')}
                      </button>
                      <button
                        type="button"
                        title={tr('kb.unbindHint', '解除绑定（设为空，不会恢复默认）')}
                        onClick={() => ctx.keybindings.setOverride(entry.commandId, '')}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] hover:bg-[var(--looma-bg-hover)]"
                        style={{ color: 'var(--looma-fg-secondary)' }}
                      >
                        <Unlink size={11} /> {tr('kb.unbind', '解绑')}
                      </button>
                      {entry.customized && (
                        <button
                          type="button"
                          title={
                            isEn
                              ? `Reset to default (${formatShortcutDisplay(entry.defaultCombo) || 'None'})`
                              : `恢复默认 (${formatShortcutDisplay(entry.defaultCombo) || '无'})`
                          }
                          onClick={() => ctx.keybindings.resetOverride(entry.commandId)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] hover:bg-[var(--looma-bg-hover)]"
                          style={{ color: 'var(--looma-fg-muted)' }}
                        >
                          <RotateCcw size={11} /> {tr('kb.resetDefault', '恢复默认')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    const saved = ctx.config.get<Record<string, string>>('overrides');
    if (saved && typeof saved === 'object') {
      ctx.keybindings.loadOverrides(saved);
    }

    ctx.subscriptions.add(
      ctx.keybindings.onDidChange(() => {
        ctx.config.set('overrides', ctx.keybindings.getOverrides());
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'keybindings.open', title: '快捷键管理…', category: '设置' },
        () => {
          const modalHost = ctx.services.tryGet(ModalHostToken);
          const kbTitle = ctx.i18n.t('kb.title');
          modalHost?.open({
            id: 'modal.keybindings',
            title: kbTitle === 'kb.title' ? '快捷键管理' : kbTitle,
            width: 'lg',
            render: () => <KeybindingsModal ctx={ctx} />,
          });
        },
        manifest.id,
      ),
    );
  },
};
