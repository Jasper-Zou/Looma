import {
  toDisposable,
  type Disposable,
  type IContextKeyService,
  type ISlotRegistry,
  type SlotContribution,
  type SlotId,
} from '@looma/plugin-sdk';

interface StoredContribution {
  readonly seq: number;
  readonly contribution: SlotContribution;
}

/**
 * Plane B: Workbench Slot Registry supporting injection, ordering, replacement,
 * hiding, and `when`-expression visibility filtering.
 */
export class SlotRegistry implements ISlotRegistry {
  private seq = 0;
  private readonly items = new Map<string, StoredContribution>();
  private readonly hidden = new Map<string, Set<string>>();
  private readonly listeners = new Set<(slot?: SlotId) => void>();
  private readonly contextSub: Disposable;

  constructor(private readonly contextKeys: IContextKeyService) {
    this.contextSub = this.contextKeys.onDidChange(() => {
      this.notify();
    });
  }

  dispose(): void {
    this.contextSub.dispose();
  }

  register(contribution: SlotContribution): Disposable {
    const stored: StoredContribution = { seq: ++this.seq, contribution };
    this.items.set(contribution.id, stored);
    this.notify(contribution.slot);

    return toDisposable(() => {
      if (this.items.get(contribution.id) === stored) {
        this.items.delete(contribution.id);
        this.notify(contribution.slot);
      }
    });
  }

  hide(contributionId: string, pluginId: string): Disposable {
    const set = this.hidden.get(contributionId) ?? new Set<string>();
    set.add(pluginId);
    this.hidden.set(contributionId, set);
    this.notify();

    return toDisposable(() => {
      const current = this.hidden.get(contributionId);
      if (!current) return;
      current.delete(pluginId);
      if (current.size === 0) this.hidden.delete(contributionId);
      this.notify();
    });
  }

  getItems(slot: SlotId): ReadonlyArray<SlotContribution> {
    const allInSlot = Array.from(this.items.values()).filter(
      (entry) => entry.contribution.slot === slot,
    );

    // Collect IDs replaced by an active contribution in the same slot
    const replacedIds = new Set<string>();
    for (const entry of allInSlot) {
      const target = entry.contribution.replaces;
      if (!target) continue;
      if (this.hidden.has(entry.contribution.id)) continue;
      if (!this.contextKeys.evaluate(entry.contribution.when)) continue;
      replacedIds.add(target);
    }

    return allInSlot
      .filter((entry) => {
        const id = entry.contribution.id;
        if (this.hidden.has(id)) return false;
        if (replacedIds.has(id)) return false;
        return this.contextKeys.evaluate(entry.contribution.when);
      })
      .sort((a, b) => {
        const orderA = a.contribution.order ?? 100;
        const orderB = b.contribution.order ?? 100;
        if (orderA !== orderB) return orderA - orderB;
        return a.seq - b.seq;
      })
      .map((entry) => entry.contribution);
  }

  onDidChange(listener: (slot?: SlotId) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(slot?: SlotId): void {
    for (const fn of [...this.listeners]) fn(slot);
  }
}
