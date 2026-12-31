import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  DesktopBridgeToken,
  ModalHostToken,
  type ContextMenuSession,
  type ModalDescriptor,
  type NotificationMessage,
  type WorkbenchShellProps,
} from '@looma/plugin-sdk';
import { normalizeCombo, type LoomaKernel } from '@looma/kernel';
import { DomOrReact, formatShortcutDisplay, useLoomaRevision } from '@looma/ui-kit';

interface BoundaryProps {
  readonly shellPluginId: string;
  readonly shellId: string;
  readonly onCrash: (pluginId: string, error: Error) => void;
  readonly children: React.ReactNode;
}

interface BoundaryState {
  hasError: boolean;
}

/**
 * Plane A Circuit-Breaker ErrorBoundary:
 * If a third-party or custom IWorkbenchShell throws during render,
 * reports the crash to ShellHost and automatically falls back to default shell.
 */
class ShellErrorBoundary extends React.Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { hasError: false };

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error): void {
    this.props.onCrash(this.props.shellPluginId, error);
  }

  override componentDidUpdate(prevProps: BoundaryProps): void {
    if (
      prevProps.shellPluginId !== this.props.shellPluginId ||
      prevProps.shellId !== this.props.shellId
    ) {
      if (this.state.hasError) this.setState({ hasError: false });
    }
  }

  override render(): React.ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

function eventToCombo(e: KeyboardEvent): string | null {
  let key = e.key;
  if (key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta') return null;
  // On macOS, Alt+<letter/digit> emits accented characters (e.g. Alt+A -> 'å'); recover physical ASCII key from e.code (Fixes B-16)
  if (e.altKey) {
    if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3).toLowerCase();
    else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
  }
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('ctrl');
  if (e.altKey) parts.push('alt');
  // Avoid adding shift when '+' was produced by Shift+= so Ctrl++ matches Ctrl+=
  if (e.shiftKey && key !== '+') parts.push('shift');
  const normKey =
    key === ' '
      ? 'space'
      : key === '+'
        ? '='
        : key === 'Escape'
          ? 'esc'
          : key === 'Delete'
            ? 'delete'
            : key.toLowerCase();
  parts.push(normKey);
  return normalizeCombo(parts.join('+'));
}

const MODAL_WIDTHS: Record<NonNullable<ModalDescriptor['width']>, string> = {
  sm: '420px',
  md: '580px',
  lg: '760px',
  xl: '920px',
};

const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'url',
  'email',
  'tel',
  'number',
  'password',
]);

function ContextMenuOverlay({
  session,
  onClose,
  onError,
}: {
  readonly session: ContextMenuSession;
  readonly onClose: () => void;
  readonly onError: (msg: string) => void;
}): React.ReactElement {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: session.x, top: session.y });
  const [activeIdx, setActiveIdx] = useState<number>(-1);

  // Clamp floating menu inside viewport bounds so bottom/right edge clicks never clip
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(pad, Math.min(session.x, window.innerWidth - rect.width - pad));
    const top = Math.max(pad, Math.min(session.y, window.innerHeight - rect.height - pad));
    setPos({ left: Math.round(left), top: Math.round(top) });
    setActiveIdx(-1);
  }, [session]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      const enabledIndices = session.items
        .map((it, i) => (it.disabled ? -1 : i))
        .filter((i) => i >= 0);
      if (enabledIndices.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        const curPos = enabledIndices.indexOf(activeIdx);
        setActiveIdx(enabledIndices[(curPos + 1) % enabledIndices.length]!);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const curPos = enabledIndices.indexOf(activeIdx);
        const nextPos = curPos <= 0 ? enabledIndices.length - 1 : curPos - 1;
        setActiveIdx(enabledIndices[nextPos]!);
      } else if (e.key === 'Enter' && activeIdx >= 0) {
        e.preventDefault();
        e.stopPropagation();
        const chosen = session.items[activeIdx];
        if (chosen && !chosen.disabled) {
          onClose();
          void Promise.resolve(chosen.action()).catch((err) => {
            onError(err instanceof Error ? err.message : String(err));
          });
        }
      }
    };
    const onDismiss = (): void => onClose();

    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onDismiss);
    window.addEventListener('blur', onDismiss);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('blur', onDismiss);
    };
  }, [session, activeIdx, onClose, onError]);

  return (
    <div
      ref={menuRef}
      role="menu"
      data-looma-context-menu={session.menuId}
      className="fixed z-[70] min-w-[208px] overflow-hidden py-1.5 shadow-2xl"
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        background: 'var(--looma-bg-elevated)',
        border: '1px solid var(--looma-border-strong)',
        borderRadius: 'var(--looma-radius-md, 10px)',
        color: 'var(--looma-fg-primary)',
        backdropFilter: 'blur(12px)',
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {session.items.map((item, idx) => {
        const prev = idx > 0 ? session.items[idx - 1] : null;
        const showDivider = Boolean(prev && prev.group !== item.group);
        const isActive = idx === activeIdx;

        return (
          <React.Fragment key={item.id}>
            {showDivider && (
              <div
                className="my-1 h-px"
                style={{ background: 'var(--looma-border-subtle)' }}
                role="separator"
              />
            )}
            <button
              type="button"
              role="menuitem"
              disabled={item.disabled}
              data-looma-context-item={item.id}
              onMouseEnter={() => {
                if (!item.disabled) setActiveIdx(idx);
              }}
              onMouseDown={(e) => {
                // Keep current editor/input selection intact while invoking menu action
                e.preventDefault();
              }}
              onClick={() => {
                if (item.disabled) return;
                onClose();
                void Promise.resolve(item.action()).catch((err) => {
                  onError(err instanceof Error ? err.message : String(err));
                });
              }}
              className="mx-1 flex w-[calc(100%-8px)] items-center justify-between gap-5 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40"
              style={{
                background: isActive
                  ? item.danger
                    ? 'rgba(220, 38, 38, 0.14)'
                    : 'var(--looma-bg-hover)'
                  : 'transparent',
                color: item.danger
                  ? 'var(--looma-danger, #DC2626)'
                  : isActive
                    ? 'var(--looma-fg-primary)'
                    : 'var(--looma-fg-primary)',
              }}
            >
              <span className="truncate font-medium">{item.label}</span>
              {item.shortcut && (
                <span
                  className="shrink-0 font-mono text-[11px]"
                  style={{ color: 'var(--looma-fg-muted)' }}
                >
                  {formatShortcutDisplay(item.shortcut)}
                </span>
              )}
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}

const ActiveShellLayer = React.memo(function ActiveShellLayer({
  kernel,
}: {
  readonly kernel: LoomaKernel;
}): React.ReactElement {
  useLoomaRevision((cb) => kernel.shellHost.onDidChange(cb));

  const active = kernel.shellHost.getActiveShell();
  const shellProps: WorkbenchShellProps = useMemo(
    () => ({
      services: kernel.services,
      slots: kernel.slots,
      layout: kernel.layout,
      styles: kernel.styles,
      contextKeys: kernel.contextKeys,
    }),
    [kernel],
  );

  // Render the active IWorkbenchShell ONLY when the shell instance itself changes so
  // external DOM shells are never destroyed/rebuilt on toasts, modals, menus, or style updates (Fixes B-01).
  const renderedShell = useMemo(
    () => (active ? active.shell.render(shellProps) : null),
    [active?.pluginId, active?.shell, shellProps],
  );

  if (!active) {
    const tr = (k: string, fb: string): string => {
      const v = kernel.i18n.t(k);
      return v === k ? fb : v;
    };
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="text-lg font-semibold">
          {tr('shell.fallback.title', 'Looma 安全回退提示')}
        </div>
        <div className="text-sm opacity-70">
          {tr(
            'shell.fallback.desc',
            '当前没有活跃的 IWorkbenchShell 插件，请检查插件配置或启用默认外壳。',
          )}
        </div>
      </div>
    );
  }

  return (
    <ShellErrorBoundary
      shellPluginId={active.pluginId}
      shellId={active.shell.id}
      onCrash={(pluginId, err) => {
        kernel.shellHost.reportShellCrash(pluginId, err);
      }}
    >
      <DomOrReact value={renderedShell} />
    </ShellErrorBoundary>
  );
});

function ModalOverlayLayer({
  kernel,
}: {
  readonly kernel: LoomaKernel;
}): React.ReactElement | null {
  const [activeModal, setActiveModal] = useState<ModalDescriptor | null>(() =>
    kernel.modals.getActiveModal(),
  );

  useEffect(() => {
    const modalHost = kernel.services.tryGet(ModalHostToken) ?? kernel.modals;
    setActiveModal(modalHost.getActiveModal());
    const sub = modalHost.onDidChange(setActiveModal);
    return () => sub.dispose();
  }, [kernel]);

  if (!activeModal) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh]"
      style={{ background: 'rgba(8, 10, 18, 0.48)', backdropFilter: 'blur(4px)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) kernel.modals.close(activeModal.id);
      }}
      data-looma-modal={activeModal.id}
    >
      <div
        className="flex max-h-[78vh] w-full flex-col overflow-hidden shadow-2xl"
        style={{
          maxWidth: MODAL_WIDTHS[activeModal.width ?? 'md'],
          background: 'var(--looma-bg-elevated)',
          border: '1px solid var(--looma-border-strong)',
          borderRadius: 'var(--looma-radius-lg, 12px)',
          color: 'var(--looma-fg-primary)',
        }}
      >
        {!activeModal.bare && activeModal.title && (
          <div
            className="flex items-center justify-between px-4 py-3 text-sm font-semibold"
            style={{ borderBottom: '1px solid var(--looma-border-subtle)' }}
          >
            <span>{activeModal.title}</span>
            <button
              type="button"
              onClick={() => kernel.modals.close(activeModal.id)}
              className="rounded px-2 py-0.5 text-xs transition-colors hover:opacity-80"
              style={{ color: 'var(--looma-fg-muted)' }}
            >
              ESC
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-auto">
          <DomOrReact value={activeModal.render(() => kernel.modals.close(activeModal.id))} />
        </div>
      </div>
    </div>
  );
}

function ContextMenuLayer({ kernel }: { readonly kernel: LoomaKernel }): React.ReactElement | null {
  const [activeMenu, setActiveMenu] = useState<ContextMenuSession | null>(() =>
    kernel.contextMenu.getActiveSession(),
  );

  useEffect(() => {
    const sub = kernel.contextMenu.onDidChange(setActiveMenu);
    return () => sub.dispose();
  }, [kernel]);

  if (!activeMenu) return null;

  return (
    <ContextMenuOverlay
      session={activeMenu}
      onClose={() => kernel.contextMenu.close()}
      onError={(msg) => kernel.notifications.notify('error', msg)}
    />
  );
}

interface ManagedToast {
  readonly msg: NotificationMessage;
  remainingMs: number;
  startedAt: number;
  timerId: ReturnType<typeof setTimeout> | null;
}

function ToastLayer({ kernel }: { readonly kernel: LoomaKernel }): React.ReactElement | null {
  const [toasts, setToasts] = useState<NotificationMessage[]>([]);
  const timersRef = useRef(new Map<string, ManagedToast>());

  const dismiss = (id: string): void => {
    const entry = timersRef.current.get(id);
    if (entry?.timerId) clearTimeout(entry.timerId);
    timersRef.current.delete(id);
    setToasts((prev) => prev.filter((item) => item.id !== id));
  };

  const scheduleDismiss = (entry: ManagedToast): void => {
    if (entry.timerId) clearTimeout(entry.timerId);
    entry.startedAt = Date.now();
    entry.timerId = setTimeout(
      () => {
        dismiss(entry.msg.id);
      },
      Math.max(200, entry.remainingMs),
    );
  };

  const pauseToast = (id: string): void => {
    const entry = timersRef.current.get(id);
    if (!entry || !entry.timerId) return;
    clearTimeout(entry.timerId);
    entry.timerId = null;
    entry.remainingMs = Math.max(400, entry.remainingMs - (Date.now() - entry.startedAt));
  };

  const resumeToast = (id: string): void => {
    const entry = timersRef.current.get(id);
    if (!entry || entry.timerId) return;
    scheduleDismiss(entry);
  };

  useEffect(() => {
    const sub = kernel.notifications.onDidNotify((msg) => {
      const entry: ManagedToast = {
        msg,
        remainingMs: msg.durationMs ?? 3600,
        startedAt: Date.now(),
        timerId: null,
      };
      timersRef.current.set(msg.id, entry);
      scheduleDismiss(entry);
      setToasts((prev) => {
        const next = [...prev.slice(-4), msg];
        const keepIds = new Set(next.map((t) => t.id));
        for (const [id, item] of timersRef.current.entries()) {
          if (!keepIds.has(id)) {
            if (item.timerId) clearTimeout(item.timerId);
            timersRef.current.delete(id);
          }
        }
        return next;
      });
    });
    return () => {
      sub.dispose();
      for (const item of timersRef.current.values()) {
        if (item.timerId) clearTimeout(item.timerId);
      }
      timersRef.current.clear();
    };
  }, [kernel]);

  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed right-4 bottom-9 z-[60] flex max-w-sm flex-col gap-2"
      data-looma-toast-container="true"
    >
      {toasts.map((t) => {
        const borderColor =
          t.level === 'error'
            ? 'var(--looma-danger, #DC2626)'
            : t.level === 'warning'
              ? 'var(--looma-warning, #D97706)'
              : t.level === 'success'
                ? 'var(--looma-success, #16A34A)'
                : 'var(--looma-accent)';
        return (
          <div
            key={t.id}
            data-looma-toast={t.level}
            onMouseEnter={() => pauseToast(t.id)}
            onMouseLeave={() => resumeToast(t.id)}
            className="pointer-events-auto flex items-start justify-between gap-2.5 rounded-lg px-3.5 py-2.5 text-xs shadow-lg"
            style={{
              background: 'var(--looma-bg-elevated)',
              border: '1px solid var(--looma-border-strong)',
              borderLeft: `3px solid ${borderColor}`,
              color: 'var(--looma-fg-primary)',
            }}
          >
            <div className="min-w-0 flex-1">
              <div className="font-medium">{t.message}</div>
              {t.detail && (
                <div className="mt-1 opacity-75" style={{ color: 'var(--looma-fg-secondary)' }}>
                  {t.detail}
                </div>
              )}
            </div>
            <button
              type="button"
              aria-label="Close notification"
              data-looma-toast-close="true"
              onClick={() => dismiss(t.id)}
              className="shrink-0 rounded px-1 py-0.5 text-xs leading-none opacity-60 transition-opacity hover:opacity-100"
              style={{ color: 'var(--looma-fg-muted)' }}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function KernelRoot({ kernel }: { readonly kernel: LoomaKernel }): React.ReactElement {
  // Sync F1 five-layer CSS tokens + scoped plugin stylesheets to DOM root
  useEffect(() => {
    const applyStyles = (): void => {
      const root = document.documentElement;
      const tokens = kernel.styles.resolveTokens();
      for (const [k, v] of Object.entries(tokens)) {
        root.style.setProperty(k, v);
      }

      // Sync scoped plugin stylesheets cleanly (unloaded plugins leave zero style residue)
      const sheets = kernel.styles.getScopedStylesheets();
      const wantedIds = new Set(sheets.map((s) => `${s.pluginId}:${s.id}`));
      document.querySelectorAll('style[data-looma-scoped-style]').forEach((el) => {
        const key = el.getAttribute('data-looma-scoped-style');
        if (!key || !wantedIds.has(key)) el.remove();
      });
      for (const sheet of sheets) {
        const key = `${sheet.pluginId}:${sheet.id}`;
        let el = document.querySelector<HTMLStyleElement>(
          `style[data-looma-scoped-style="${CSS.escape(key)}"]`,
        );
        if (!el) {
          el = document.createElement('style');
          el.setAttribute('data-looma-scoped-style', key);
          el.setAttribute('data-looma-plugin', sheet.pluginId);
          document.head.appendChild(el);
        }
        if (el.textContent !== sheet.css) el.textContent = sheet.css;
      }

      // Sync Electron native theme frame & background color
      const activeTheme = kernel.styles
        .getThemePresets()
        .find((p) => p.id === kernel.styles.getActiveThemeId());
      const desktop = kernel.services.tryGet(DesktopBridgeToken);
      if (desktop && activeTheme) {
        const bg = tokens['--looma-bg-canvas'] ?? '#FAFAFB';
        void desktop.syncNativeTheme(activeTheme.mode, bg);
      }
    };

    applyStyles();
    const sub = kernel.styles.onDidChange(applyStyles);
    return () => sub.dispose();
  }, [kernel]);

  // Global keyboard shortcut router (F4 `when` aware + Invariant #21 unbind safe)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      // Yield immediately while Keybindings Recorder is capturing a new shortcut (fixes P2-1)
      if (kernel.contextKeys.get('recordingKeybinding')) {
        return;
      }
      if (e.key === 'Escape' && kernel.contextMenu.getActiveSession()) {
        e.preventDefault();
        e.stopPropagation();
        kernel.contextMenu.close();
        return;
      }
      const activeModal = kernel.modals.getActiveModal();
      if (activeModal) {
        if (e.key === 'Escape') {
          // Let focused inputs opting into local Esc handling (e.g. DraftNumberInput rollback) consume Esc first (P1-1)
          const targetEl = e.target as HTMLElement | null;
          if (targetEl?.closest('[data-looma-esc-local="true"]')) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          kernel.modals.close(activeModal.id);
          return;
        }
        // Shield background global shortcuts (Ctrl+F, Ctrl+P, F5, etc.) while any modal is open (P1-3).
        // Native browser shortcuts (Ctrl+C/V/X/A/Z) inside modal inputs continue working unaffected.
        const comboInModal = eventToCombo(e);
        const modalAllowedCmd = comboInModal
          ? kernel.keybindings.resolveCommandForCombo(comboInModal)
          : undefined;
        if (
          modalAllowedCmd === 'app.toggleDevTools' &&
          kernel.commands.canExecute(modalAllowedCmd)
        ) {
          e.preventDefault();
          e.stopPropagation();
          void kernel.commands.execute(modalAllowedCmd);
        }
        return;
      }
      // Ignore plain single-key shortcuts while typing in inputs/textareas unless modifier pressed
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');
      if (inInput && !e.ctrlKey && !e.metaKey && !e.altKey && !e.key.startsWith('F')) {
        return;
      }
      const combo = eventToCombo(e);
      if (!combo) return;
      const cmdId = kernel.keybindings.resolveCommandForCombo(combo);
      if (!cmdId || !kernel.commands.canExecute(cmdId)) return;
      e.preventDefault();
      e.stopPropagation();
      void kernel.commands.execute(cmdId).catch((err) => {
        kernel.notifications.notify('error', err instanceof Error ? err.message : String(err));
      });
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [kernel]);

  // Drag-and-drop local files onto window
  useEffect(() => {
    const onDragOver = (e: DragEvent): void => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
      }
    };
    const onDrop = (e: DragEvent): void => {
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      e.preventDefault();
      const desktop = kernel.services.tryGet(DesktopBridgeToken);
      for (const file of Array.from(files)) {
        const resolvedPath =
          desktop?.getPathForFile?.(file) || (file as File & { path?: string }).path || '';
        if (resolvedPath && kernel.commands.has('file.openPath')) {
          void kernel.commands.execute('file.openPath', resolvedPath);
        }
      }
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [kernel]);

  const handleRootContextMenu = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (e.defaultPrevented) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const isTextInput =
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(target.type.toLowerCase()));
    if (!isTextInput) return;

    e.preventDefault();
    const supportsSelection =
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement && target.type.toLowerCase() !== 'number');
    let selectedText = '';
    if (supportsSelection) {
      const start = target.selectionStart ?? 0;
      const end = target.selectionEnd ?? 0;
      selectedText = start !== end ? target.value.slice(start, end) : '';
    } else {
      selectedText = window.getSelection()?.toString() ?? '';
    }
    kernel.contextMenu.show(
      'input',
      {
        element: target,
        supportsSelection,
        hasSelection: selectedText.length > 0,
        selectedText,
        readOnly: target.readOnly || target.disabled,
      },
      { x: e.clientX, y: e.clientY },
    );
  };

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{
        background: 'var(--looma-bg-canvas)',
        color: 'var(--looma-fg-primary)',
      }}
      onContextMenu={handleRootContextMenu}
    >
      <ActiveShellLayer kernel={kernel} />
      <ModalOverlayLayer kernel={kernel} />
      <ContextMenuLayer kernel={kernel} />
      <ToastLayer kernel={kernel} />
    </div>
  );
}
