import type { Disposable } from './disposable.ts';
import { createServiceToken } from './services.ts';
import type { IServiceRegistry } from './services.ts';
import type { IContextKeyService } from './context-keys.ts';
import type { IStyleTokenService } from './styles.ts';

/**
 * Plane A: Declarative Layout Blueprint.
 */
export interface LayoutRegionConfig {
  readonly visible: boolean;
  readonly size?: number;
  readonly minSize?: number;
  readonly maxSize?: number;
  readonly order?: number;
  readonly collapsed?: boolean;
  /** Percentage ratio for proportional sub-panes (MarkPad Invariant #13). */
  readonly ratio?: number;
}

export interface LayoutBlueprint {
  readonly id: string;
  readonly version: number;
  readonly regions: Readonly<Record<string, LayoutRegionConfig>>;
}

export interface ILayoutEngine {
  getBlueprint(): LayoutBlueprint;
  applyBlueprint(blueprint: LayoutBlueprint): void;
  updateRegion(regionId: string, patch: Partial<LayoutRegionConfig>): void;
  exportBlueprint(): string;
  importBlueprint(json: string): LayoutBlueprint;
  onDidChange(listener: (blueprint: LayoutBlueprint) => void): Disposable;
}

/**
 * Plane B: Named Workbench Slots rendered by shells.
 * Note: Command Palette, Settings Sections, and Context Menus use dedicated typed registries
 * (`ctx.commands`, `ctx.settings`, `ctx.contextMenu`) rather than DOM slots.
 */
export type StandardSlotId =
  | 'titlebar.left'
  | 'titlebar.center'
  | 'titlebar.right'
  | 'sidebar.section'
  | 'sidebar.footer'
  | 'main.toolbar'
  | 'main.banner'
  | 'rightbar.panel'
  | 'statusbar.left'
  | 'statusbar.right'
  | 'plugin-manager.tab';

export type SlotId = StandardSlotId | (string & {});

/**
 * Stateful zero-build DOM mount handle for external plugins in slots, modals, or shells.
 * When returned with a stable reference (or stable `key`), `DomOrReact` mounts once and
 * preserves DOM state & input focus across parent React re-renders.
 */
export interface LoomaMountHandle {
  readonly key?: string;
  readonly __loomaMount: (container: HTMLElement) => Disposable | (() => void) | void;
}

export interface SlotContribution {
  readonly id: string;
  readonly slot: SlotId;
  readonly pluginId: string;
  readonly order?: number;
  readonly when?: string;
  /** Optional ID of an existing slot contribution to replace. */
  readonly replaces?: string;
  readonly label?: string;
  readonly render: (ctx: unknown) => unknown;
}

export interface ISlotRegistry {
  register(contribution: SlotContribution): Disposable;
  hide(contributionId: string, pluginId: string): Disposable;
  getItems(slot: SlotId): ReadonlyArray<SlotContribution>;
  onDidChange(listener: (slot?: SlotId) => void): Disposable;
}

/**
 * Plane A: Replaceable Top-Level Workbench Shell Contract.
 */
export interface WorkbenchShellProps {
  readonly services: IServiceRegistry;
  readonly slots: ISlotRegistry;
  readonly layout: ILayoutEngine;
  readonly styles: IStyleTokenService;
  readonly contextKeys: IContextKeyService;
}

export interface IWorkbenchShell {
  readonly id: string;
  readonly displayName: string;
  readonly description?: string;
  render(props: WorkbenchShellProps): unknown;
}

export interface ShellFaultRecord {
  readonly shellId: string;
  readonly pluginId: string;
  readonly errorMessage: string;
  readonly timestamp: number;
}

export interface IShellHost {
  getActiveShell(): { pluginId: string; priority: number; shell: IWorkbenchShell } | undefined;
  reportShellCrash(
    pluginId: string,
    error: unknown,
  ): {
    fallbackShell?: IWorkbenchShell;
    fault: ShellFaultRecord;
  };
  clearShellFault(pluginId: string): void;
  getFaultHistory(): ReadonlyArray<ShellFaultRecord>;
  onDidChange(listener: () => void): Disposable;
}

export const WorkbenchShellToken = createServiceToken<IWorkbenchShell>('looma.workbench.shell');
export const LayoutEngineToken = createServiceToken<ILayoutEngine>('looma.workbench.layout');

/**
 * Plane B: Declarative, Theme-Aware, Plugin-Extensible Context Menu Service.
 */
export type StandardContextMenuId = 'file-tree' | 'open-tabs' | 'editor' | 'preview' | 'input';

export type ContextMenuId = StandardContextMenuId | (string & {});

export interface ContextMenuItem {
  readonly id: string;
  readonly menuId: ContextMenuId;
  readonly pluginId: string;
  readonly label: string;
  /** Group key sorted lexicographically; dividers render automatically between groups. */
  readonly group?: string;
  readonly order?: number;
  readonly shortcut?: string;
  readonly danger?: boolean;
  readonly when?: string;
  readonly isVisible?: (target: Readonly<Record<string, unknown>>) => boolean;
  readonly isEnabled?: (target: Readonly<Record<string, unknown>>) => boolean;
  readonly action: (target: Readonly<Record<string, unknown>>) => void | Promise<void>;
}

export interface ResolvedContextMenuItem {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly shortcut?: string;
  readonly danger?: boolean;
  readonly disabled: boolean;
  readonly action: () => void | Promise<void>;
}

export interface ContextMenuSession {
  readonly menuId: ContextMenuId;
  readonly x: number;
  readonly y: number;
  readonly target: Readonly<Record<string, unknown>>;
  readonly items: ReadonlyArray<ResolvedContextMenuItem>;
}

export interface IContextMenuService {
  registerItem(item: ContextMenuItem): Disposable;
  show(
    menuId: ContextMenuId,
    target: Readonly<Record<string, unknown>>,
    pos: { readonly x: number; readonly y: number },
  ): void;
  close(): void;
  getActiveSession(): ContextMenuSession | null;
  resolveItems(
    menuId: ContextMenuId,
    target: Readonly<Record<string, unknown>>,
  ): ReadonlyArray<ResolvedContextMenuItem>;
  onDidChange(listener: (session: ContextMenuSession | null) => void): Disposable;
}

export const ContextMenuServiceToken =
  createServiceToken<IContextMenuService>('looma.ui.context-menu');
