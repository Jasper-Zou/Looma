import {
  toDisposable,
  type Disposable,
  type IContextKeyService,
  type IKeybindingService,
  type KeybindingConflict,
  type KeybindingEntry,
} from '@looma/plugin-sdk';

interface DefaultKeybinding {
  readonly commandId: string;
  readonly defaultCombo: string;
  readonly when?: string;
}

const MODIFIER_ORDER = ['ctrl', 'alt', 'shift', 'meta'] as const;

/** Normalize a shortcut accelerator / combo into canonical lowercase form (e.g. "ctrl+shift+s"). */
export function normalizeCombo(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  // Preserve trailing literal '+' key (e.g. "Ctrl++" -> "ctrl+=")
  const protectedPlus = trimmed.replace(/\+\+$/, '+=').replace(/^\+$/, '=');
  const parts = protectedPlus
    .split('+')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);

  const mods = new Set<string>();
  let key = '';
  for (const part of parts) {
    if (part === 'cmdorctrl' || part === 'control' || part === 'ctrl') {
      mods.add('ctrl');
    } else if (part === 'alt' || part === 'option') {
      mods.add('alt');
    } else if (part === 'shift') {
      mods.add('shift');
    } else if (part === 'cmd' || part === 'command' || part === 'meta' || part === 'super') {
      mods.add('meta');
    } else if (part === 'plus') {
      key = '=';
    } else {
      key = part;
    }
  }

  const ordered: string[] = [];
  for (const mod of MODIFIER_ORDER) {
    if (mods.has(mod)) ordered.push(mod);
  }
  if (key) ordered.push(key);
  return ordered.join('+');
}

export function formatComboDisplay(combo: string, isMac = false): string {
  const norm = normalizeCombo(combo);
  if (!norm) return '';
  return norm
    .split('+')
    .map((part) => {
      if (part === 'ctrl') return isMac ? 'Cmd' : 'Ctrl';
      if (part === 'alt') return isMac ? 'Option' : 'Alt';
      if (part === 'shift') return 'Shift';
      if (part === 'meta') return isMac ? 'Cmd' : 'Meta';
      return part.length === 1 ? part.toUpperCase() : part[0]!.toUpperCase() + part.slice(1);
    })
    .join(' + ');
}

/**
 * Keybinding service enforcing MarkPad Invariant #21:
 * an override of `""` explicitly unbinds the shortcut; deleting the override restores default.
 */
export class KeybindingService implements IKeybindingService {
  private readonly defaults = new Map<string, DefaultKeybinding>();
  private readonly overrides = new Map<string, string>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly contextKeys: IContextKeyService) {}

  registerDefault(
    commandId: string,
    defaultCombo: string,
    options?: { when?: string; pluginId?: string },
  ): Disposable {
    const rec: DefaultKeybinding = {
      commandId,
      defaultCombo: normalizeCombo(defaultCombo),
      when: options?.when,
    };
    this.defaults.set(commandId, rec);
    this.notify();

    return toDisposable(() => {
      if (this.defaults.get(commandId) === rec) {
        this.defaults.delete(commandId);
        this.notify();
      }
    });
  }

  setOverride(commandId: string, combo: string): void {
    const normalized = combo.trim() === '' ? '' : normalizeCombo(combo);
    this.overrides.set(commandId, normalized);
    this.notify();
  }

  resetOverride(commandId: string): void {
    if (this.overrides.delete(commandId)) {
      this.notify();
    }
  }

  resetAllOverrides(): void {
    if (this.overrides.size === 0) return;
    this.overrides.clear();
    this.notify();
  }

  getOverrides(): Readonly<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.overrides) out[k] = v;
    return out;
  }

  loadOverrides(overrides: Readonly<Record<string, string>>): void {
    this.overrides.clear();
    for (const [cmdId, combo] of Object.entries(overrides)) {
      this.overrides.set(cmdId, combo.trim() === '' ? '' : normalizeCombo(combo));
    }
    this.notify();
  }

  getEffectiveCombo(commandId: string): string {
    if (this.overrides.has(commandId)) {
      return this.overrides.get(commandId) ?? '';
    }
    return this.defaults.get(commandId)?.defaultCombo ?? '';
  }

  isCustomized(commandId: string): boolean {
    if (!this.overrides.has(commandId)) return false;
    const def = this.defaults.get(commandId)?.defaultCombo ?? '';
    const eff = this.overrides.get(commandId) ?? '';
    return eff !== def;
  }

  list(): ReadonlyArray<KeybindingEntry> {
    const allIds = new Set<string>([...this.defaults.keys(), ...this.overrides.keys()]);
    return Array.from(allIds).map((commandId) => {
      const def = this.defaults.get(commandId);
      return {
        commandId,
        defaultCombo: def?.defaultCombo ?? '',
        effectiveCombo: this.getEffectiveCombo(commandId),
        customized: this.isCustomized(commandId),
        when: def?.when,
      };
    });
  }

  findConflicts(): ReadonlyArray<KeybindingConflict> {
    const byCombo = new Map<string, string[]>();
    for (const entry of this.list()) {
      if (!entry.effectiveCombo) continue;
      // Group conflicts by combo + identical when scope (global vs scoped)
      const list = byCombo.get(entry.effectiveCombo) ?? [];
      list.push(entry.commandId);
      byCombo.set(entry.effectiveCombo, list);
    }

    const conflicts: KeybindingConflict[] = [];
    for (const [combo, commandIds] of byCombo) {
      if (commandIds.length < 2) continue;
      // Two bindings conflict if either is global (!when) or both share the same when clause.
      const conflicting = commandIds.filter((id) => {
        const w1 = this.defaults.get(id)?.when;
        return commandIds.some((other) => {
          if (other === id) return false;
          const w2 = this.defaults.get(other)?.when;
          return !w1 || !w2 || w1 === w2;
        });
      });
      if (conflicting.length > 1) {
        conflicts.push({ combo, commandIds: conflicting });
      }
    }
    return conflicts;
  }

  resolveCommandForCombo(combo: string): string | undefined {
    const target = normalizeCombo(combo);
    if (!target) return undefined;
    // Prefer context-specific bindings over global bindings when both match
    let fallback: string | undefined;
    for (const entry of this.list()) {
      if (entry.effectiveCombo !== target) continue;
      if (!this.contextKeys.evaluate(entry.when)) continue;
      if (entry.when) return entry.commandId;
      fallback = entry.commandId;
    }
    return fallback;
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
