import {
  toDisposable,
  type ContextMenuId,
  type ContextMenuItem,
  type ContextMenuSession,
  type Disposable,
  type IContextKeyService,
  type IContextMenuService,
  type ResolvedContextMenuItem,
} from '@looma/plugin-sdk';

/**
 * Plane B: Declarative plugin-extensible context menu registry and popup state controller.
 */
export class ContextMenuService implements IContextMenuService {
  private readonly items = new Map<string, ContextMenuItem>();
  private readonly listeners = new Set<(session: ContextMenuSession | null) => void>();
  private activeSession: ContextMenuSession | null = null;

  constructor(
    private readonly contextKeys: IContextKeyService,
    private readonly translate?: (key: string) => string,
  ) {}

  registerItem(item: ContextMenuItem): Disposable {
    this.items.set(item.id, item);
    return toDisposable(() => {
      if (this.items.get(item.id) === item) {
        this.items.delete(item.id);
      }
    });
  }

  resolveItems(
    menuId: ContextMenuId,
    target: Readonly<Record<string, unknown>>,
  ): ReadonlyArray<ResolvedContextMenuItem> {
    const matched: ContextMenuItem[] = [];
    for (const item of this.items.values()) {
      if (item.menuId !== menuId) continue;
      if (item.when && !this.contextKeys.evaluate(item.when)) continue;
      if (item.isVisible && !item.isVisible(target)) continue;
      matched.push(item);
    }

    matched.sort((a, b) => {
      const ga = a.group ?? '50.default';
      const gb = b.group ?? '50.default';
      if (ga !== gb) return ga.localeCompare(gb);
      const oa = a.order ?? 100;
      const ob = b.order ?? 100;
      if (oa !== ob) return oa - ob;
      return a.id.localeCompare(b.id);
    });

    return matched.map((item) => {
      const i18nKey = `ctx.${item.id}`;
      const translated = this.translate?.(i18nKey);
      const label = translated && translated !== i18nKey ? translated : item.label;
      return {
        id: item.id,
        label,
        group: item.group ?? '50.default',
        shortcut: item.shortcut,
        danger: item.danger,
        disabled: item.isEnabled ? !item.isEnabled(target) : false,
        action: () => item.action(target),
      };
    });
  }

  show(
    menuId: ContextMenuId,
    target: Readonly<Record<string, unknown>>,
    pos: { readonly x: number; readonly y: number },
  ): void {
    const resolved = this.resolveItems(menuId, target);
    if (resolved.length === 0) {
      this.close();
      return;
    }
    this.activeSession = {
      menuId,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      target,
      items: resolved,
    };
    this.contextKeys.set('contextMenuOpen', true);
    this.notify();
  }

  close(): void {
    if (!this.activeSession) return;
    this.activeSession = null;
    this.contextKeys.set('contextMenuOpen', false);
    this.notify();
  }

  getActiveSession(): ContextMenuSession | null {
    return this.activeSession;
  }

  onDidChange(listener: (session: ContextMenuSession | null) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    const snap = this.activeSession;
    for (const fn of [...this.listeners]) fn(snap);
  }
}
