import { describe, expect, it } from 'vitest';
import { createKernel } from '@looma/kernel';
import * as builtinEditorCm6 from '../../plugins/builtin-editor-cm6/src/index.tsx';
import { resolveLocalAssetPath } from '../../plugins/builtin-editor-cm6/src/preview-pane.tsx';
import * as builtinWorkbenchShell from '../../plugins/builtin-workbench-shell/src/index.tsx';
import * as exampleInlineSketch from '../../plugins/example-inline-sketch/src/index.ts';

describe('Phase 1 P0 Bug & Security Hardening Verification', () => {
  it('B-02: Formatting commands (fmt.*) stay executable when editor loses focus (e.g. Command Palette open), while shortcuts still require editorFocus', async () => {
    const kernel = createKernel();
    kernel.plugins.registerPlugin(builtinEditorCm6.manifest, builtinEditorCm6.plugin);
    await kernel.plugins.activateAll();

    // No active doc -> fmt.bold unavailable
    expect(kernel.commands.canExecute('fmt.bold')).toBe(false);

    // Open doc in Live mode, simulate Command Palette taking focus away (editorFocus = false)
    const doc = kernel.documents.openDocument({
      filePath: null,
      name: 'fmt.md',
      content: 'Hello World',
      activate: true,
    });
    kernel.contextKeys.set('editorFocus', false);
    kernel.contextKeys.set('modalOpen', true);

    expect(kernel.commands.canExecute('fmt.bold')).toBe(true);
    expect(kernel.commands.canExecute('fmt.italic')).toBe(true);
    expect(kernel.commands.canExecute('fmt.task')).toBe(true);
    // Shortcut Ctrl+B must NOT hijack typing inside a modal input
    expect(kernel.keybindings.resolveCommandForCombo('Ctrl+B')).toBeUndefined();

    // Focus back in editor without modal -> Ctrl+B resolves cleanly
    kernel.contextKeys.set('modalOpen', false);
    kernel.contextKeys.set('editorFocus', true);
    expect(kernel.keybindings.resolveCommandForCombo('Ctrl+B')).toBe('fmt.bold');

    // Reading mode -> fmt.bold unavailable
    kernel.documents.updateViewState(doc.id, { viewMode: 'reading' });
    expect(kernel.commands.canExecute('fmt.bold')).toBe(false);
  });

  it('Security: Safe UI commands explicitly opt into allowExternalDeepLink while file write commands do not', async () => {
    const kernel = createKernel();
    kernel.plugins.registerPlugin(builtinWorkbenchShell.manifest, builtinWorkbenchShell.plugin);
    kernel.plugins.registerPlugin(builtinEditorCm6.manifest, builtinEditorCm6.plugin);
    await kernel.plugins.activateAll();

    const byId = new Map(kernel.commands.list().map((c) => [c.descriptor.id, c.descriptor]));
    expect(byId.get('view.toggleSidebar')?.allowExternalDeepLink).toBe(true);
    expect(byId.get('view.mode.live')?.allowExternalDeepLink).toBe(true);
    expect(byId.get('file.save')?.allowExternalDeepLink).not.toBe(true);
    expect(byId.get('file.saveAs')?.allowExternalDeepLink).not.toBe(true);
  });

  it('Security: resolveLocalAssetPath blocks directory traversal & out-of-workspace absolute paths for saved docs', () => {
    // Allowed inside docDir / workspaceRoot
    expect(resolveLocalAssetPath('./assets/pic.png', 'D:/ws/notes/a.md', 'D:/ws')).toBe(
      'D:/ws/notes/assets/pic.png',
    );
    expect(resolveLocalAssetPath('../shared/pic.png', 'D:/ws/notes/a.md', 'D:/ws')).toBe(
      'D:/ws/shared/pic.png',
    );
    expect(resolveLocalAssetPath('D:/ws/shared/pic.png', 'D:/ws/notes/a.md', 'D:/ws')).toBe(
      'D:/ws/shared/pic.png',
    );

    // Blocked escapes outside workspaceRoot or docDir
    expect(resolveLocalAssetPath('../../../secret.png', 'D:/ws/notes/a.md', 'D:/ws')).toBeNull();
    expect(
      resolveLocalAssetPath('C:/Users/victim/private.png', 'D:/ws/notes/a.md', 'D:/ws'),
    ).toBeNull();
    expect(
      resolveLocalAssetPath('file:///C:/Users/victim/private.png', 'D:/ws/notes/a.md', 'D:/ws'),
    ).toBeNull();
    expect(
      resolveLocalAssetPath('../../../etc/passwd.png', '/home/u/Downloads/evil.md', null),
    ).toBeNull();
    expect(resolveLocalAssetPath('/etc/secret.png', '/home/u/Downloads/evil.md', null)).toBeNull();
  });

  it('Security: resolveLocalSketchPath blocks .draw.svg path traversal & out-of-workspace writes', () => {
    expect(
      exampleInlineSketch.resolveLocalSketchPath(
        './assets/a.draw.svg',
        'D:/ws/notes/a.md',
        'D:/ws',
      ),
    ).toBe('D:/ws/notes/assets/a.draw.svg');
    expect(
      exampleInlineSketch.resolveLocalSketchPath(
        '../shared/a.draw.svg',
        'D:/ws/notes/a.md',
        'D:/ws',
      ),
    ).toBe('D:/ws/shared/a.draw.svg');

    // Escaping docDir or workspaceRoot MUST return null
    expect(
      exampleInlineSketch.resolveLocalSketchPath(
        '../../../evil.draw.svg',
        'D:/ws/notes/a.md',
        'D:/ws',
      ),
    ).toBeNull();
    expect(
      exampleInlineSketch.resolveLocalSketchPath('../../../evil.draw.svg', '/docs/design.md'),
    ).toBeNull();
    expect(
      exampleInlineSketch.resolveLocalSketchPath('/etc/evil.draw.svg', '/docs/design.md'),
    ).toBeNull();
    expect(
      exampleInlineSketch.resolveLocalSketchPath(
        'file:///C:/Users/victim/evil.draw.svg',
        'D:/ws/notes/a.md',
        'D:/ws',
      ),
    ).toBeNull();
  });
});
