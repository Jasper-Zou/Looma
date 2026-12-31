import React, { useEffect, useRef, useState } from 'react';
import type { Disposable, ISlotRegistry, LoomaMountHandle, SlotId } from '@looma/plugin-sdk';

/**
 * Format a normalized shortcut combo (e.g. `ctrl+shift+p` or `CmdOrCtrl+S`)
 * into consistent Title-Case UI display (e.g. `Ctrl+Shift+P`, `Ctrl+S`, `F5`).
 */
export function formatShortcutDisplay(combo: string | undefined | null): string {
  if (!combo) return '';
  const trimmed = combo.trim();
  if (!trimmed) return '';
  return trimmed
    .split('+')
    .filter(Boolean)
    .map((rawPart) => {
      const lower = rawPart.trim().toLowerCase();
      if (
        lower === 'ctrl' ||
        lower === 'control' ||
        lower === 'cmdorctrl' ||
        lower === 'commandorcontrol'
      ) {
        return 'Ctrl';
      }
      if (lower === 'cmd' || lower === 'command' || lower === 'meta') return 'Cmd';
      if (lower === 'shift') return 'Shift';
      if (lower === 'alt' || lower === 'option') return 'Alt';
      if (lower === 'esc' || lower === 'escape') return 'Esc';
      if (lower === 'space') return 'Space';
      if (lower === 'delete' || lower === 'del') return 'Del';
      if (lower === 'backspace') return 'Backspace';
      if (lower === 'enter' || lower === 'return') return 'Enter';
      if (lower === 'tab') return 'Tab';
      if (/^f\d{1,2}$/.test(lower)) return lower.toUpperCase();
      if (lower.length === 1) return lower.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join('+');
}

/**
 * Lightweight React hook subscribing to any Looma SDK `onDidChange` source.
 * Keeps a stable subscription across re-renders unless `depKey` changes.
 */
export function useLoomaRevision(
  subscribe: (listener: () => void) => Disposable,
  depKey?: unknown,
): number {
  const [rev, setRev] = useState(0);
  const subRef = useRef(subscribe);
  subRef.current = subscribe;

  useEffect(() => {
    const sub = subRef.current(() => setRev((v) => v + 1));
    return () => sub.dispose();
  }, [depKey]);

  return rev;
}

function isMountHandle(value: unknown): value is LoomaMountHandle {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LoomaMountHandle).__loomaMount === 'function'
  );
}

/**
 * Mounts either a ReactNode, a native DOM Node, OR a stateful `{ __loomaMount(el) }` handle
 * returned by zero-build external JS plugins.
 */
export function DomOrReact({ value }: { readonly value: unknown }): React.ReactElement | null {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const isDomNode = typeof Node !== 'undefined' && value instanceof Node;
  const mountHandle = isMountHandle(value) ? value : null;
  const mountFnRef = useRef(mountHandle?.__loomaMount);
  mountFnRef.current = mountHandle?.__loomaMount;
  const mountIdentity = mountHandle ? (mountHandle.key ?? mountHandle) : null;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    if (mountIdentity !== null && mountFnRef.current) {
      host.innerHTML = '';
      const res = mountFnRef.current(host);
      return () => {
        if (typeof res === 'function') res();
        else if (res && typeof (res as Disposable).dispose === 'function') {
          (res as Disposable).dispose();
        }
        host.innerHTML = '';
      };
    }

    if (isDomNode) {
      host.innerHTML = '';
      host.appendChild(value as Node);
      return () => {
        const cleanup = (value as { __loomaDispose?: () => void }).__loomaDispose;
        cleanup?.();
        host.innerHTML = '';
      };
    }
    return undefined;
  }, [isDomNode ? value : null, isDomNode, mountIdentity]);

  if (value === null || value === undefined || value === false) return null;
  if (isDomNode || mountHandle) {
    return <span ref={hostRef} className="contents" />;
  }
  return <>{value as React.ReactNode}</>;
}

interface SlotItemBoundaryProps {
  readonly itemId: string;
  readonly pluginId: string;
  readonly renderFn: (ctx: unknown) => unknown;
  readonly ctx?: unknown;
}

interface SlotItemBoundaryState {
  readonly failed: boolean;
}

/**
 * Per-slot-item crash isolator: ensures a throwing third-party statusbar/titlebar/sidebar
 * plugin NEVER bubbles up and trips the entire WorkbenchShell ErrorBoundary.
 * Automatically resets `failed` when the plugin hot-reloads with a new `renderFn`!
 */
class SlotItemBoundary extends React.Component<SlotItemBoundaryProps, SlotItemBoundaryState> {
  override state: SlotItemBoundaryState = { failed: false };

  static getDerivedStateFromError(): SlotItemBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: Error): void {
    if (typeof console !== 'undefined') {
      console.error(
        `[Looma SlotOutlet] Isolated render fault in slot item "${this.props.itemId}" (plugin "${this.props.pluginId}"):`,
        error,
      );
    }
  }

  override componentDidUpdate(prevProps: SlotItemBoundaryProps): void {
    if (
      this.state.failed &&
      (prevProps.renderFn !== this.props.renderFn || prevProps.itemId !== this.props.itemId)
    ) {
      this.setState({ failed: false });
    }
  }

  override render(): React.ReactNode {
    if (this.state.failed) return null;
    try {
      return <DomOrReact value={this.props.renderFn(this.props.ctx)} />;
    } catch (error) {
      if (typeof console !== 'undefined') {
        console.error(
          `[Looma SlotOutlet] Isolated sync fault in slot item "${this.props.itemId}" (plugin "${this.props.pluginId}"):`,
          error,
        );
      }
      return null;
    }
  }
}

/**
 * Renders all active plugin contributions registered for a given Plane B SlotId.
 */
export function SlotOutlet({
  slots,
  slot,
  ctx,
  className,
}: {
  readonly slots: ISlotRegistry;
  readonly slot: SlotId;
  readonly ctx?: unknown;
  readonly className?: string;
}): React.ReactElement | null {
  useLoomaRevision(
    (listener) =>
      slots.onDidChange((changed) => {
        if (!changed || changed === slot) listener();
      }),
    slot,
  );

  const items = slots.getItems(slot);
  if (items.length === 0) return null;

  return (
    <div className={className} data-looma-slot={slot}>
      {items.map((item) => (
        <SlotItemBoundary
          key={item.id}
          itemId={item.id}
          pluginId={item.pluginId}
          renderFn={item.render}
          ctx={ctx}
        />
      ))}
    </div>
  );
}

/**
 * Precision inline SVG vector Looma brand mark (matches assets/logo.svg exactly).
 */
export function LoomaBrandMark({
  size = 20,
  className,
}: {
  readonly size?: number;
  readonly className?: string;
}): React.ReactElement {
  const uid = React.useId().replace(/:/g, '');
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      className={className}
      aria-label="Looma"
    >
      <defs>
        <linearGradient
          id={`${uid}-rib`}
          x1="104"
          y1="104"
          x2="408"
          y2="408"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="var(--looma-accent, #8B96FF)" />
          <stop offset="52%" stopColor="var(--looma-accent, #5E6AD2)" />
          <stop offset="100%" stopColor="var(--looma-accent, #ABB3FF)" stopOpacity="0.82" />
        </linearGradient>
        <linearGradient
          id={`${uid}-sa`}
          x1="196"
          y1="299"
          x2="196"
          y2="265"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#0B0E24" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#0B0E24" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          id={`${uid}-sb`}
          x1="196"
          y1="333"
          x2="196"
          y2="367"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#0B0E24" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#0B0E24" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d="M 196 316 L 196 150 A 46 46 0 0 0 104 150 L 104 270 A 46 46 0 0 0 150 316 L 362 316 A 46 46 0 0 1 362 408 L 242 408 A 46 46 0 0 1 196 362 Z"
        stroke={`url(#${uid}-rib)`}
        strokeWidth="36"
        strokeLinejoin="round"
      />
      <rect x="178" y="265" width="36" height="34" fill={`url(#${uid}-sa)`} />
      <rect x="178" y="333" width="36" height="34" fill={`url(#${uid}-sb)`} />
      <line x1="150" y1="316" x2="250" y2="316" stroke={`url(#${uid}-rib)`} strokeWidth="36" />
    </svg>
  );
}
