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
  private readonly lastVisibleSigBySlot = new Map<SlotId, string>();
  private readonly contextSub: Disposable;

  constructor(private readonly contextKeys: IContextKeyService) {
    this.contextSub = this.contextKeys.onDidChange(() => {
      // Only re-evaluate & notify slots that actually contain `when`-gated contributions
      // AND whose resolved visible item order genuinely changed (eliminates selection-change storms).
      const candidateSlots = new Set<SlotId>();
      for (const entry of this.items.values()) {
        if (entry.contribution.when) {
          candidateSlots.add(entry.contribution.slot);
        }
      }
      for (const slot of candidateSlots) {
        const nextSig = this.computeSlotSig(slot);
        const prevSig = this.lastVisibleSigBySlot.get(slot);
        if (nextSig !== prevSig) {
          this.lastVisibleSigBySlot.set(slot, nextSig);
          this.notify(slot);
        }
      }
    });
  }

  dispose(): void {
    this.contextSub.dispose();
  }

  register(contribution: SlotContribution): Disposable {
    const stored: StoredContribution = { seq: ++this.seq, contribution };
    this.items.set(contribution.id, stored);
    this.lastVisibleSigBySlot.set(contribution.slot, this.computeSlotSig(contribution.slot));
    this.notify(contribution.slot);

    return toDisposable(() => {
      if (this.items.get(contribution.id) === stored) {
        this.items.delete(contribution.id);
        this.lastVisibleSigBySlot.set(contribution.slot, this.computeSlotSig(contribution.slot));
        this.notify(contribution.slot);
      }
    });
  }

  hide(contributionId: string, pluginId: string): Disposable {
    const set = this.hidden.get(contributionId) ?? new Set<string>();
    set.add(pluginId);
    this.hidden.set(contributionId, set);
    const affectedSlot = this.items.get(contributionId)?.contribution.slot;
    if (affectedSlot) {
      this.lastVisibleSigBySlot.set(affectedSlot, this.computeSlotSig(affectedSlot));
      this.notify(affectedSlot);
    } else {
      this.refreshAllSigs();
      this.notify();
    }

    return toDisposable(() => {
      const current = this.hidden.get(contributionId);
      if (!current) return;
      current.delete(pluginId);
      if (current.size === 0) this.hidden.delete(contributionId);
      const slotAfter = this.items.get(contributionId)?.contribution.slot;
      if (slotAfter) {
        this.lastVisibleSigBySlot.set(slotAfter, this.computeSlotSig(slotAfter));
        this.notify(slotAfter);
      } else {
        this.refreshAllSigs();
        this.notify();
      }
    });
  }

  private computeSlotSig(slot: SlotId): string {
    return this.getItems(slot)
      .map((item) => item.id)
      .join('\0');
  }

  private refreshAllSigs(): void {
    const slots = new Set<SlotId>();
    for (const entry of this.items.values()) slots.add(entry.contribution.slot);
    for (const slot of slots) {
      this.lastVisibleSigBySlot.set(slot, this.computeSlotSig(slot));
    }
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
