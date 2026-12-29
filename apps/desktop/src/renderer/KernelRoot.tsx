import React, { useEffect, useState } from 'react';
import {
  DesktopBridgeToken,
  ModalHostToken,
  type IWorkbenchShell,
  type ModalDescriptor,
  type NotificationMessage,
  type WorkbenchShellProps,
} from '@looma/plugin-sdk';
import { normalizeCombo, type LoomaKernel } from '@looma/kernel';
import { DomOrReact, useLoomaRevision } from '@looma/ui-kit';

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
  const key = e.key;
  if (key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta') return null;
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

export function KernelRoot({ kernel }: { readonly kernel: LoomaKernel }): React.ReactElement {
  useLoomaRevision((cb) => kernel.shellHost.onDidChange(cb));
  useLoomaRevision((cb) => kernel.styles.onDidChange(cb));
  const [toasts, setToasts] = useState<NotificationMessage[]>([]);
  const [activeModal, setActiveModal] = useState<ModalDescriptor | null>(() =>
    kernel.modals.getActiveModal(),
  );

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

  // Subscribe to ModalHost
  useEffect(() => {
    const modalHost = kernel.services.tryGet(ModalHostToken);
    if (!modalHost) return;
    setActiveModal(modalHost.getActiveModal());
    const sub = modalHost.onDidChange((m) => setActiveModal(m));
    return () => sub.dispose();
  }, [kernel]);

  // Subscribe to Notification toasts
  useEffect(() => {
    const sub = kernel.notifications.onDidNotify((msg) => {
      setToasts((prev) => [...prev.slice(-4), msg]);
      const ms = msg.durationMs ?? 3200;
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== msg.id));
      }, ms);
    });
    return () => sub.dispose();
  }, [kernel]);

  // Global keyboard shortcut router (F4 `when` aware + Invariant #21 unbind safe)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && kernel.modals.getActiveModal()) {
        e.preventDefault();
        kernel.modals.close();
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
      for (const file of Array.from(files)) {
        const withPath = file as File & { path?: string };
        if (withPath.path && kernel.commands.has('file.openPath')) {
          void kernel.commands.execute('file.openPath', withPath.path);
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

  const active = kernel.shellHost.getActiveShell();
  const shellProps: WorkbenchShellProps = {
    services: kernel.services,
    slots: kernel.slots,
    layout: kernel.layout,
    styles: kernel.styles,
    contextKeys: kernel.contextKeys,
  };

  const renderShell = (shell: IWorkbenchShell): React.ReactNode => (
    <DomOrReact value={shell.render(shellProps)} />
  );

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{
        background: 'var(--looma-bg-canvas)',
        color: 'var(--looma-fg-primary)',
      }}
    >
      {active ? (
        <ShellErrorBoundary
          shellPluginId={active.pluginId}
          shellId={active.shell.id}
          onCrash={(pluginId, err) => {
            kernel.shellHost.reportShellCrash(pluginId, err);
          }}
        >
          {renderShell(active.shell)}
        </ShellErrorBoundary>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-8 text-center">
          <div className="text-lg font-semibold">Looma 安全回退提示</div>
          <div className="text-sm opacity-70">
            当前没有活跃的 IWorkbenchShell 插件，请检查插件配置或启用默认外壳。
          </div>
        </div>
      )}

      {/* Unified Modal Host */}
      {activeModal && (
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
      )}

      {/* Non-blocking Toast Notifications */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed right-4 bottom-9 z-[60] flex max-w-sm flex-col gap-2">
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
                className="pointer-events-auto rounded-lg px-3.5 py-2.5 text-xs shadow-lg"
                style={{
                  background: 'var(--looma-bg-elevated)',
                  border: '1px solid var(--looma-border-strong)',
                  borderLeft: `3px solid ${borderColor}`,
                  color: 'var(--looma-fg-primary)',
                }}
              >
                <div className="font-medium">{t.message}</div>
                {t.detail && (
                  <div className="mt-1 opacity-75" style={{ color: 'var(--looma-fg-secondary)' }}>
                    {t.detail}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
