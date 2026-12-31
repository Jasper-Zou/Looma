import type { Disposable } from './disposable.ts';

export interface CommandDescriptor {
  readonly id: string;
  readonly title: string;
  readonly category?: string;
  readonly when?: string;
  readonly defaultKeybinding?: string;
  readonly icon?: string;
  /** F11: Explicit opt-in allowing `looma://cmd/<id>` external invocation. Defaults to false. */
  readonly allowExternalDeepLink?: boolean;
  /** Hide internal / parameter-only commands from the user-facing Command Palette & Keybindings UI. */
  readonly hiddenInPalette?: boolean;
}

export interface RegisteredCommand {
  readonly descriptor: CommandDescriptor;
  readonly pluginId: string;
}

export type CommandHandler = (...args: unknown[]) => unknown | Promise<unknown>;

export interface ICommandRegistry {
  register(descriptor: CommandDescriptor, handler: CommandHandler, pluginId: string): Disposable;
  execute<R = unknown>(commandId: string, ...args: unknown[]): Promise<R>;
  canExecute(commandId: string): boolean;
  has(commandId: string): boolean;
  get(commandId: string): RegisteredCommand | undefined;
  list(): ReadonlyArray<RegisteredCommand>;
  onDidChange(listener: () => void): Disposable;
}

export interface KeybindingEntry {
  readonly commandId: string;
  readonly defaultCombo: string;
  /** Empty string "" strictly denotes "explicitly unbound" (MarkPad Invariant #21). */
  readonly effectiveCombo: string;
  readonly customized: boolean;
  readonly when?: string;
}

export interface KeybindingConflict {
  readonly combo: string;
  readonly commandIds: ReadonlyArray<string>;
}

export interface IKeybindingService {
  registerDefault(
    commandId: string,
    defaultCombo: string,
    options?: { when?: string; pluginId?: string },
  ): Disposable;
  /** Set a custom combo, or pass "" to explicitly unbind (Invariant #21). */
  setOverride(commandId: string, combo: string): void;
  /** Remove user override and restore default combo. */
  resetOverride(commandId: string): void;
  resetAllOverrides(): void;
  getOverrides(): Readonly<Record<string, string>>;
  loadOverrides(overrides: Readonly<Record<string, string>>): void;
  getEffectiveCombo(commandId: string): string;
  isCustomized(commandId: string): boolean;
  list(): ReadonlyArray<KeybindingEntry>;
  findConflicts(): ReadonlyArray<KeybindingConflict>;
  resolveCommandForCombo(combo: string): string | undefined;
  onDidChange(listener: () => void): Disposable;
}
