import { describe, expect, it, vi } from 'vitest';
import { createServiceToken, ServiceNotFoundError } from '@looma/plugin-sdk';
import {
  CommandRegistry,
  ContextKeyService,
  EventBus,
  formatComboDisplay,
  KeybindingService,
  normalizeCombo,
  ServiceRegistry,
  SlotRegistry,
} from '@looma/kernel';

describe('ServiceRegistry (register / override / decorate / F3 pin / F6 tryGet)', () => {
  interface Greeter {
    greet(name: string): string;
  }
  const GreeterToken = createServiceToken<Greeter>('test.greeter');

  it('resolves by priority, supports override & decorate chains, and restores on dispose', () => {
    const sr = new ServiceRegistry();
    expect(sr.tryGet(GreeterToken)).toBeUndefined();
    expect(() => sr.get(GreeterToken)).toThrow(ServiceNotFoundError);

    const d1 = sr.register(GreeterToken, { greet: (n) => `hi ${n}` }, { pluginId: 'p.base' });
    expect(sr.get(GreeterToken).greet('Looma')).toBe('hi Looma');

    const d2 = sr.override(
      GreeterToken,
      { greet: (n) => `WELCOME ${n}` },
      { pluginId: 'p.custom', priority: 100 },
    );
    expect(sr.get(GreeterToken).greet('Looma')).toBe('WELCOME Looma');

    const d3 = sr.decorate(GreeterToken, (prev) => ({ greet: (n) => `[${prev.greet(n)}!]` }), {
      pluginId: 'p.wrap',
      order: 1,
    });
    expect(sr.get(GreeterToken).greet('Looma')).toBe('[WELCOME Looma!]');

    // F3: Explicit user pin overrides higher priority
    sr.pin(GreeterToken, 'p.base');
    expect(sr.get(GreeterToken).greet('Looma')).toBe('[hi Looma!]');

    // Unpinning returns to highest priority; disposing override falls back to base
    sr.pin(GreeterToken, null);
    expect(sr.get(GreeterToken).greet('Looma')).toBe('[WELCOME Looma!]');
    d2.dispose();
    expect(sr.get(GreeterToken).greet('Looma')).toBe('[hi Looma!]');
    d3.dispose();
    expect(sr.get(GreeterToken).greet('Looma')).toBe('hi Looma');
    d1.dispose();
    expect(sr.tryGet(GreeterToken)).toBeUndefined();
  });

  it('emits onDidChange on registration, pin, and disposal', () => {
    const sr = new ServiceRegistry();
    const token = createServiceToken<number>('test.num');
    const seen: Array<number | undefined> = [];
    const sub = sr.onDidChange(token, (v) => seen.push(v));

    const r1 = sr.register(token, 1, { pluginId: 'a', priority: 0 });
    const r2 = sr.override(token, 2, { pluginId: 'b', priority: 10 });
    sr.pin(token, 'a');
    r1.dispose();
    r2.dispose();
    sub.dispose();

    expect(seen).toEqual([1, 2, 1, 2, undefined]);
  });
});

describe('EventBus (before intercept/mutate/cancel + fault-isolated after)', () => {
  it('allows before handlers to mutate or cancel, and isolates errors in after handlers', async () => {
    const bus = new EventBus();
    const log: string[] = [];

    bus.onBefore<{ value: number }>(
      'doc:save',
      (ctx) => {
        ctx.mutate({ value: ctx.payload.value * 2 });
      },
      { priority: 10 },
    );

    bus.onAfter<{ value: number }>('doc:save', () => {
      throw new Error('after plugin crash');
    });
    bus.onAfter<{ value: number }>('doc:save', (p) => {
      log.push(`saved:${p.value}`);
    });

    const ok = await bus.emit('doc:save', { value: 21 });
    expect(ok.canceled).toBe(false);
    expect(ok.payload.value).toBe(42);
    expect(ok.afterErrors).toHaveLength(1);
    expect(log).toEqual(['saved:42']);

    // Cancel in higher-priority before hook stops pipeline
    bus.onBefore<{ value: number }>('doc:save', (ctx) => ctx.cancel('read-only document'), {
      priority: 100,
    });
    const blocked = await bus.emit('doc:save', { value: 10 });
    expect(blocked.canceled).toBe(true);
    expect(blocked.cancelReason).toBe('read-only document');
    expect(log).toEqual(['saved:42']);
  });
});

describe('F4 ContextKeyService, CommandRegistry, KeybindingService & Plane B SlotRegistry', () => {
  it('evaluates compound boolean, equality, negation, and parenthesized when expressions', () => {
    const ctx = new ContextKeyService();
    ctx.set('editorFocus', true);
    ctx.set('modalOpen', false);
    ctx.set('viewMode', 'live');
    ctx.set('openCount', 3);

    expect(ctx.evaluate(undefined)).toBe(true);
    expect(ctx.evaluate('editorFocus && !modalOpen')).toBe(true);
    expect(ctx.evaluate("viewMode == 'live' && openCount == 3")).toBe(true);
    expect(ctx.evaluate("viewMode == 'source' || (editorFocus && viewMode != 'reading')")).toBe(
      true,
    );
    expect(ctx.evaluate('!editorFocus || modalOpen')).toBe(false);
    // Malformed expression fails closed safely
    expect(ctx.evaluate('editorFocus @@@ broken')).toBe(false);
  });

  it('guards CommandRegistry execution via when expression and enforces Keybinding Invariant #21', async () => {
    const ctx = new ContextKeyService();
    const commands = new CommandRegistry(ctx);
    const keys = new KeybindingService(ctx);

    const spy = vi.fn(() => 'saved');
    commands.register(
      { id: 'file.save', title: 'Save', when: 'hasActiveDoc' },
      spy,
      'builtin.core',
    );
    keys.registerDefault('file.save', 'CmdOrCtrl+S', { when: 'hasActiveDoc' });
    keys.registerDefault('file.other', 'Ctrl+Shift+S');

    expect(commands.canExecute('file.save')).toBe(false);
    await expect(commands.execute('file.save')).rejects.toThrow(/unavailable/);

    ctx.set('hasActiveDoc', true);
    expect(await commands.execute('file.save')).toBe('saved');
    expect(keys.resolveCommandForCombo('ctrl+s')).toBe('file.save');
    expect(normalizeCombo('CmdOrCtrl+Shift+S')).toBe('ctrl+shift+s');
    expect(formatComboDisplay('ctrl+shift+k', false)).toBe('Ctrl + Shift + K');
    expect(formatComboDisplay('ctrl+shift+k', true)).toBe('Cmd + Shift + K');

    // Invariant #21: empty string "" explicitly means UNBOUND (customized = true)
    keys.setOverride('file.save', '');
    expect(keys.isCustomized('file.save')).toBe(true);
    expect(keys.getEffectiveCombo('file.save')).toBe('');
    expect(keys.resolveCommandForCombo('ctrl+s')).toBeUndefined();

    // Conflict detection when two commands share same combo
    keys.setOverride('file.save', 'ctrl+shift+s');
    expect(keys.findConflicts()).toHaveLength(1);

    // Resetting override restores default
    keys.resetOverride('file.save');
    expect(keys.isCustomized('file.save')).toBe(false);
    expect(keys.getEffectiveCombo('file.save')).toBe('ctrl+s');
  });

  it('Plane B SlotRegistry handles ordering, replacement, hiding, and when filtering', () => {
    const ctx = new ContextKeyService();
    const slots = new SlotRegistry(ctx);

    slots.register({
      id: 'item.b',
      slot: 'statusbar.right',
      pluginId: 'p1',
      order: 20,
      render: () => 'B',
    });
    slots.register({
      id: 'item.a',
      slot: 'statusbar.right',
      pluginId: 'p1',
      order: 10,
      render: () => 'A',
    });
    slots.register({
      id: 'item.conditional',
      slot: 'statusbar.right',
      pluginId: 'p2',
      order: 15,
      when: 'showExtra',
      render: () => 'EXTRA',
    });

    expect(slots.getItems('statusbar.right').map((i) => i.id)).toEqual(['item.a', 'item.b']);

    ctx.set('showExtra', true);
    expect(slots.getItems('statusbar.right').map((i) => i.id)).toEqual([
      'item.a',
      'item.conditional',
      'item.b',
    ]);

    // Replacement & hide with RAII disposal
    const rep = slots.register({
      id: 'item.a.v2',
      slot: 'statusbar.right',
      pluginId: 'p3',
      order: 10,
      replaces: 'item.a',
      render: () => 'A2',
    });
    const hid = slots.hide('item.b', 'p3');
    expect(slots.getItems('statusbar.right').map((i) => i.id)).toEqual([
      'item.a.v2',
      'item.conditional',
    ]);

    rep.dispose();
    hid.dispose();
    expect(slots.getItems('statusbar.right').map((i) => i.id)).toEqual([
      'item.a',
      'item.conditional',
      'item.b',
    ]);
  });
});
