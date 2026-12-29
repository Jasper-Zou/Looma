import { describe, expect, it } from 'vitest';
import { createKernel, isApiVersionCompatible } from '@looma/kernel';
import type { IPlugin, PluginManifest } from '@looma/plugin-sdk';

function makeManifest(overrides: Partial<PluginManifest> & { id: string }): PluginManifest {
  return {
    name: overrides.id,
    version: '1.0.0',
    apiVersion: '^1.0.0',
    kind: 'builtin',
    main: 'index.ts',
    ...overrides,
  };
}

describe('PluginManager (SemVer, Topological Order, RAII, Hot-Reload F8, Safe Mode)', () => {
  it('validates SemVer apiVersion compatibility ranges', () => {
    expect(isApiVersionCompatible('^1.0.0', '1.0.0')).toBe(true);
    expect(isApiVersionCompatible('^1.0.0', '1.4.2')).toBe(true);
    expect(isApiVersionCompatible('^2.0.0', '1.4.2')).toBe(false);
    expect(isApiVersionCompatible('~1.2.0', '1.2.5')).toBe(true);
    expect(isApiVersionCompatible('~1.2.0', '1.3.0')).toBe(false);
    expect(isApiVersionCompatible('*', '1.0.0')).toBe(true);
  });

  it('activates plugins in topological dependency order and cascades deactivation cleanly', async () => {
    const kernel = createKernel();
    const order: string[] = [];

    const makeRecorder = (id: string): IPlugin => ({
      activate(ctx) {
        order.push(`+${id}`);
        ctx.subscriptions.add(ctx.commands.register({ id: `cmd.${id}`, title: id }, () => id, id));
      },
      deactivate() {
        order.push(`-${id}`);
      },
    });

    // Register out of order: C depends on B, B depends on A
    kernel.plugins.registerPlugin(
      makeManifest({ id: 'p.c', dependencies: ['p.b'] }),
      makeRecorder('p.c'),
    );
    kernel.plugins.registerPlugin(
      makeManifest({ id: 'p.b', dependencies: ['p.a'] }),
      makeRecorder('p.b'),
    );
    kernel.plugins.registerPlugin(makeManifest({ id: 'p.a' }), makeRecorder('p.a'));

    await kernel.plugins.activateAll();
    expect(order).toEqual(['+p.a', '+p.b', '+p.c']);
    expect(kernel.plugins.getPluginInfo('p.a')?.activationTimeMs).toBeGreaterThanOrEqual(0);

    // Deactivating A must cascade deactivate C & B and auto-dispose all registered commands
    await kernel.plugins.deactivate('p.a');
    expect(kernel.commands.has('cmd.p.a')).toBe(false);
    expect(kernel.commands.has('cmd.p.b')).toBe(false);
    expect(kernel.commands.has('cmd.p.c')).toBe(false);
    expect(order).toEqual(['+p.a', '+p.b', '+p.c', '-p.c', '-p.b', '-p.a']);
  });

  it('detects circular dependencies, rejects incompatible plugins, and rolls back failed activations', async () => {
    const kernel = createKernel();

    // Incompatible major version
    kernel.plugins.registerPlugin(makeManifest({ id: 'p.future', apiVersion: '^2.0.0' }), {
      activate() {},
    });
    expect(kernel.plugins.getPluginInfo('p.future')?.status).toBe('incompatible');
    expect(await kernel.plugins.activate('p.future')).toBe(false);

    // Failing activation must rollback partial subscriptions cleanly
    kernel.plugins.registerPlugin(makeManifest({ id: 'p.boom' }), {
      activate(ctx) {
        ctx.subscriptions.add(
          ctx.commands.register({ id: 'cmd.partial', title: 'Partial' }, () => {}, 'p.boom'),
        );
        throw new Error('init exploded');
      },
    });
    expect(await kernel.plugins.activate('p.boom')).toBe(false);
    expect(kernel.plugins.getPluginInfo('p.boom')?.status).toBe('faulted');
    expect(kernel.commands.has('cmd.partial')).toBe(false);

    // Cycle detection
    const cyclic = createKernel();
    cyclic.plugins.registerPlugin(makeManifest({ id: 'x', dependencies: ['y'] }), {
      activate() {},
    });
    cyclic.plugins.registerPlugin(makeManifest({ id: 'y', dependencies: ['x'] }), {
      activate() {},
    });
    expect(() => cyclic.plugins.computeTopologicalOrder()).toThrow(/Circular plugin dependency/);
  });

  it('F8: hot-reloads external local plugins in place and enforces Safe Mode', async () => {
    const kernel = createKernel();
    let version = 1;

    const extManifest = makeManifest({
      id: 'ext.hello',
      kind: 'external',
      capabilities: ['ui.slot'],
    });
    const makeExt = (v: number): IPlugin => ({
      activate(ctx) {
        ctx.subscriptions.add(
          ctx.commands.register(
            { id: 'ext.greet', title: 'Greet' },
            () => `v${v}`,
            ctx.manifest.id,
          ),
        );
      },
    });

    kernel.plugins.registerPlugin(makeManifest({ id: 'builtin.core', essentialInSafeMode: true }), {
      activate() {},
    });
    kernel.plugins.registerPlugin(extManifest, makeExt(version), {
      sourceDir: 'D:/plugins/ext-hello',
      loader: async () => makeExt(++version),
    });

    await kernel.plugins.activateAll();
    expect(await kernel.commands.execute('ext.greet')).toBe('v1');

    // Hot-reload external plugin without restarting kernel
    expect(await kernel.plugins.reloadExternalPlugin('ext.hello')).toBe(true);
    expect(await kernel.commands.execute('ext.greet')).toBe('v2');

    // Safe Mode disables external plugin while keeping essential builtin active
    await kernel.plugins.setSafeMode(true);
    expect(kernel.plugins.getPluginInfo('ext.hello')?.status).toBe('disabled');
    expect(kernel.plugins.getPluginInfo('builtin.core')?.status).toBe('active');
    expect(kernel.commands.has('ext.greet')).toBe(false);
  });
});
