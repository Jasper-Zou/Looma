import { describe, expect, it } from 'vitest';
import { createKernel } from '@looma/kernel';
import {
  DesktopBridgeToken,
  PluginManagerToken,
  PreviewPaneProviderToken,
  SplitScrollBridgeToken,
  VfsServiceToken,
  WorkbenchShellToken,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';
import { formatShortcutDisplay, BUILTIN_THEME_PRESETS } from '@looma/ui-kit';
import { renderLivingActionsInHtml } from '../../plugins/example-inline-actions/src/index.ts';
import {
  hasLoomaSketchMetadata,
  isExternalNonLoomaSvg,
  serializeSketchToSvg,
  createEmptySketch,
} from '../../plugins/example-inline-sketch/src/sketch-codec.ts';

describe('V1.1.1 Review Fixes — Kernel, Security, SlotPerf & Living Docs', () => {
  it('P0-1: PluginManager Safe Mode RAII restores suspended plugins in topological order', async () => {
    const kernel = createKernel();
    const order: string[] = [];

    const makeManifest = (id: string, opts: Partial<PluginManifest> = {}): PluginManifest => ({
      id,
      name: id,
      version: '1.0.0',
      apiVersion: '^1.0.0',
      kind: 'builtin',
      main: 'index.js',
      ...opts,
    });

    kernel.plugins.registerPlugin(makeManifest('core.essential', { essentialInSafeMode: true }), {
      activate() {
        order.push('activate:core');
      },
    });
    kernel.plugins.registerPlugin(makeManifest('opt.base', { essentialInSafeMode: false }), {
      activate() {
        order.push('activate:opt.base');
      },
    });
    kernel.plugins.registerPlugin(
      makeManifest('opt.child', {
        essentialInSafeMode: false,
        dependencies: ['opt.base'],
      }),
      {
        activate() {
          order.push('activate:opt.child');
        },
      },
    );
    kernel.plugins.registerPlugin(
      makeManifest('opt.disabled', { essentialInSafeMode: false, defaultEnabled: false }),
      {
        activate() {
          order.push('activate:opt.disabled');
        },
      },
    );
    kernel.plugins.registerPlugin(
      makeManifest('ext.plugin', { kind: 'external', capabilities: [] }),
      {
        activate() {
          order.push('activate:ext.plugin');
        },
      },
    );

    await kernel.plugins.activateAll();
    expect(kernel.plugins.getPluginInfo('core.essential')?.status).toBe('active');
    expect(kernel.plugins.getPluginInfo('opt.base')?.status).toBe('active');
    expect(kernel.plugins.getPluginInfo('opt.child')?.status).toBe('active');
    expect(kernel.plugins.getPluginInfo('ext.plugin')?.status).toBe('active');
    expect(kernel.plugins.getPluginInfo('opt.disabled')?.status).toBe('disabled');

    // Enter Safe Mode -> optional & external plugins suspend
    await kernel.plugins.setSafeMode(true);
    expect(kernel.plugins.getPluginInfo('core.essential')?.status).toBe('active');
    expect(kernel.plugins.getPluginInfo('opt.base')?.status).toBe('disabled');
    expect(kernel.plugins.getPluginInfo('opt.child')?.status).toBe('disabled');
    expect(kernel.plugins.getPluginInfo('ext.plugin')?.status).toBe('disabled');

    // Exit Safe Mode -> previously active plugins restore in topological order; disabled stays disabled
    order.length = 0;
    await kernel.plugins.setSafeMode(false);
    expect(kernel.plugins.getPluginInfo('opt.base')?.status).toBe('active');
    expect(kernel.plugins.getPluginInfo('opt.child')?.status).toBe('active');
    expect(kernel.plugins.getPluginInfo('ext.plugin')?.status).toBe('active');
    expect(kernel.plugins.getPluginInfo('opt.disabled')?.status).toBe('disabled');
    expect(order.indexOf('activate:opt.base')).toBeLessThan(order.indexOf('activate:opt.child'));

    kernel.dispose();
  });

  it('P2-1: Capability guard blocks services.pin, styles.setActiveTheme & cross-plugin shellHost faults', async () => {
    const kernel = createKernel();
    let capturedCtx: PluginContext | null = null;
    let shellCtx: PluginContext | null = null;

    kernel.plugins.registerPlugin(
      {
        id: 'ext.unprivileged',
        name: 'Unprivileged',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        kind: 'external',
        main: 'index.js',
        capabilities: [],
      },
      {
        activate(ctx) {
          capturedCtx = ctx;
        },
      },
    );

    kernel.plugins.registerPlugin(
      {
        id: 'ext.shell',
        name: 'External Shell',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        kind: 'external',
        main: 'index.js',
        capabilities: ['ui.shell'],
      },
      {
        activate(ctx) {
          shellCtx = ctx;
        },
      },
    );

    await kernel.plugins.activateAll();
    expect(capturedCtx).not.toBeNull();
    expect(shellCtx).not.toBeNull();

    // Unprivileged external plugin cannot pin restricted or privileged services
    expect(() => capturedCtx!.services.pin(VfsServiceToken, 'evil')).toThrow();
    expect(() => capturedCtx!.services.pin(DesktopBridgeToken, 'evil')).toThrow();
    expect(() => capturedCtx!.services.pin(PluginManagerToken, 'evil')).toThrow();
    expect(() => capturedCtx!.services.pin(WorkbenchShellToken, 'evil')).toThrow(/ui\.shell/);
    expect(() => capturedCtx!.services.pin(PreviewPaneProviderToken, 'evil')).toThrow(
      /view\.provider/,
    );
    expect(() => capturedCtx!.services.pin(SplitScrollBridgeToken, 'evil')).toThrow(
      /view\.provider/,
    );

    // Unprivileged external plugin cannot switch active theme without style.tokens
    expect(() => capturedCtx!.styles.setActiveTheme('obsidian-indigo.dark')).toThrow(
      /style\.tokens/,
    );

    // Unprivileged external plugin cannot crash shells
    expect(() =>
      capturedCtx!.shellHost.reportShellCrash('builtin.workbench-shell', new Error('spoof')),
    ).toThrow(/ui\.shell/);

    // Even a ui.shell external plugin cannot fault a DIFFERENT shell plugin!
    expect(() =>
      shellCtx!.shellHost.reportShellCrash('builtin.workbench-shell', new Error('sabotage')),
    ).toThrow(/not allowed/);
    expect(() => shellCtx!.shellHost.clearShellFault('builtin.workbench-shell')).toThrow(
      /not allowed/,
    );

    kernel.dispose();
  });

  it('P2-7: SlotRegistry suppresses spurious broadcasts on unrelated context key flips', () => {
    const kernel = createKernel();
    const notifications: Array<string | undefined> = [];

    kernel.slots.register({
      id: 'static.badge',
      slot: 'statusbar.right',
      pluginId: 'test',
      render: () => 'ok',
    });
    kernel.slots.register({
      id: 'conditional.banner',
      slot: 'main.banner',
      pluginId: 'test',
      when: 'viewMode == "split"',
      render: () => 'split',
    });

    kernel.slots.onDidChange((slot) => notifications.push(slot));

    // Flipping unrelated key (`hasSelection`) triggers ZERO slot broadcasts
    kernel.contextKeys.set('hasSelection', true);
    kernel.contextKeys.set('hasSelection', false);
    expect(notifications).toEqual([]);

    // Flipping `viewMode` to 'split' notifies ONLY `main.banner` (not `statusbar.right`)
    kernel.contextKeys.set('viewMode', 'split');
    expect(notifications).toEqual(['main.banner']);

    // Setting `viewMode` to 'live' notifies `main.banner` once when visibility changes back
    notifications.length = 0;
    kernel.contextKeys.set('viewMode', 'live');
    expect(notifications).toEqual(['main.banner']);

    // Changing from 'live' to 'source' (still != 'split') triggers ZERO notifications
    notifications.length = 0;
    kernel.contextKeys.set('viewMode', 'source');
    expect(notifications).toEqual([]);

    kernel.dispose();
  });

  it('P2-5: renderLivingActionsInHtml renders pills/bars outside code while keeping code blocks untouched', () => {
    const tr = (_k: string, fb: string): string => fb;
    const sampleHtml = [
      '<p data-looma-line="1" data-looma-line-end="1">Task [status:DOING] and [btn:Run|cmd:view.toggleSidebar]</p>',
      '<p data-looma-line="3" data-looma-line-end="3">Inline code <code>[status:TODO]</code> stays literal</p>',
      '<pre data-looma-line="5" data-looma-line-end="8"><code>:::actions\n- Fake | cmd:x\n:::</code></pre>',
      '<p data-looma-line="10" data-looma-line-end="10">:::actions</p>',
      '<ul data-looma-line="11" data-looma-line-end="12"><li data-looma-line="11" data-looma-line-end="11">Toggle | cmd:view.toggleSidebar</li><li data-looma-line="12" data-looma-line-end="13">Stamp | insert:timestamp\n:::</li></ul>',
    ].join('\n');

    const out = renderLivingActionsInHtml(sampleHtml, tr);
    expect(out).toContain('class="looma-inline-status-pill looma-status-DOING"');
    expect(out).toContain('data-looma-inline-btn="Run"');
    expect(out).toContain('<code>[status:TODO]</code>');
    expect(out).toContain('<code>:::actions\n- Fake | cmd:x\n:::</code>');
    expect(out).toContain('data-looma-actions-preview="true"');
    expect(out).toContain('data-looma-line="10" data-looma-line-end="13"');
    expect(out).toContain('>Toggle</span>');
    expect(out).toContain('>Stamp</span>');
  });

  it('P2-6: isExternalNonLoomaSvg protects external SVG artwork without Looma metadata', () => {
    const externalSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="red"/></svg>';
    expect(hasLoomaSketchMetadata(externalSvg)).toBe(false);
    expect(isExternalNonLoomaSvg(externalSvg)).toBe(true);

    const loomaSvg = serializeSketchToSvg(createEmptySketch());
    expect(hasLoomaSketchMetadata(loomaSvg)).toBe(true);
    expect(isExternalNonLoomaSvg(loomaSvg)).toBe(false);
    expect(isExternalNonLoomaSvg('')).toBe(false);
  });

  it('P2-3 & P2-10: Semantic syntax tokens exist on all 18 themes & formatShortcutDisplay normalizes combos', () => {
    expect(BUILTIN_THEME_PRESETS.length).toBe(18);
    for (const preset of BUILTIN_THEME_PRESETS) {
      expect(preset.tokens['--looma-tok-string']).toBeTruthy();
      expect(preset.tokens['--looma-tok-number']).toBeTruthy();
      expect(preset.tokens['--looma-tok-func']).toBeTruthy();
      expect(preset.tokens['--looma-danger']).toBeTruthy();
    }

    expect(formatShortcutDisplay('ctrl+shift+p')).toBe('Ctrl+Shift+P');
    expect(formatShortcutDisplay('CmdOrCtrl+S')).toBe('Ctrl+S');
    expect(formatShortcutDisplay('alt+z')).toBe('Alt+Z');
    expect(formatShortcutDisplay('f5')).toBe('F5');
    expect(formatShortcutDisplay('ctrl+=')).toBe('Ctrl+=');
    expect(formatShortcutDisplay('')).toBe('');
  });
});
