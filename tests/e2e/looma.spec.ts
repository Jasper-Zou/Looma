import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

const ROOT_DIR = process.cwd();
const MAIN_ENTRY = path.resolve(ROOT_DIR, 'apps/desktop/out/main/index.js');
const STARTER_DIR = path.resolve(ROOT_DIR, 'templates/plugin-starter');

function buildElectronArgs(...extraArgs: string[]): string[] {
  const args: string[] = [];
  if (process.platform === 'linux' && process.env.CI) {
    args.push('--no-sandbox');
  }
  args.push(MAIN_ENTRY, ...extraArgs);
  return args;
}

function buildCleanElectronEnv(userDataDir: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    // MarkPad Invariant #22: strip ELECTRON_RUN_AS_NODE & NODE_OPTIONS before launching Electron
    if (k === 'ELECTRON_RUN_AS_NODE' || k === 'NODE_OPTIONS') continue;
    env[k] = v;
  }
  env.LOOMA_USER_DATA_DIR = userDataDir;
  env.LOOMA_DISABLE_GPU = '1';
  env.LOOMA_E2E = '1';
  return env;
}

test.describe('Looma V1.0 Real Electron E2E Suite (M3)', () => {
  let app: ElectronApplication;
  let page: Page;
  let tmpRoot: string;
  let workspaceDir: string;
  let externalPluginDir: string;

  test.beforeAll(async () => {
    expect(fs.existsSync(MAIN_ENTRY), 'Build desktop app before running E2E (`pnpm build`)').toBe(
      true,
    );

    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-e2e-'));
    const userDataDir = path.join(tmpRoot, 'user-data');
    workspaceDir = path.join(tmpRoot, 'workspace');
    externalPluginDir = path.join(tmpRoot, 'ext-plugin');
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.writeFileSync(
      path.join(workspaceDir, 'welcome-note.md'),
      '# Workspace Note\n\n## Section A\n\nHello Looma.\n',
      'utf8',
    );
    fs.cpSync(STARTER_DIR, externalPluginDir, { recursive: true });

    app = await electron.launch({
      args: buildElectronArgs(),
      env: buildCleanElectronEnv(userDataDir),
    });

    page = await app.firstWindow();
    await page.waitForSelector('[data-looma-shell="default"]', { timeout: 20_000 });
    await page.waitForFunction(
      () => Boolean((window as unknown as { __loomaKernel?: unknown }).__loomaKernel),
      undefined,
      { timeout: 15_000 },
    );
  });

  test.afterAll(async () => {
    if (app) {
      if (page && !page.isClosed()) {
        await page
          .evaluate(() => {
            const k = (
              window as unknown as {
                __loomaKernel?: {
                  documents: {
                    listDocuments: () => Array<{ id: string }>;
                    closeDocument: (id: string) => void;
                  };
                };
              }
            ).__loomaKernel;
            for (const d of k?.documents.listDocuments() ?? []) {
              k?.documents.closeDocument(d.id);
            }
          })
          .catch(() => {});
      }
      await app.close();
    }
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('1. Bootstrapped kernel, real sidebar toggle button, and 0px Outline stability', async () => {
    const bootInfo = await page.evaluate(() => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            plugins: {
              listPlugins: () => Array<{ manifest: { id: string }; status: string }>;
            };
          };
        }
      ).__loomaKernel;
      const list = k.plugins.listPlugins();
      return {
        hasPreload: Boolean((window as unknown as { loomaDesktop?: unknown }).loomaDesktop),
        activeCount: list.filter((p) => p.status === 'active').length,
        zenStatus: list.find((p) => p.manifest.id === 'example.shell-zen')?.status,
      };
    });

    expect(bootInfo.hasPreload).toBe(true);
    expect(bootInfo.activeCount).toBe(15); // 12 builtin + official.marketplace + inline-actions + inline-sketch
    expect(bootInfo.zenStatus).toBe('disabled');

    // Open test workspace folder programmatically (no native OS modal blocking CI)
    await page.evaluate(async (dir) => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
          };
        }
      ).__loomaKernel;
      await k.commands.execute('workspace.openFolder', dir);
    }, workspaceDir);

    const sidebar = page.locator('[data-looma-region="sidebar"]');
    await expect(sidebar).toBeVisible();

    // Measure Outline header Y before & after collapsing Folder section -> must be 0px drift!
    const outlineHeading = page.locator('[data-looma-sidebar-outline="true"]');
    await expect(outlineHeading).toBeVisible();
    const beforeBox = await outlineHeading.boundingBox();
    expect(beforeBox).not.toBeNull();

    await page.evaluate(() => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            layout: { updateRegion: (id: string, patch: Record<string, unknown>) => void };
          };
        }
      ).__loomaKernel;
      k.layout.updateRegion('sidebar.folder', { collapsed: true });
    });
    await page.waitForTimeout(100);
    const afterBox = await outlineHeading.boundingBox();
    expect(afterBox).not.toBeNull();
    expect(Math.abs((afterBox?.y ?? 0) - (beforeBox?.y ?? 0))).toBeLessThanOrEqual(1);

    // Click the real titlebar "显示/隐藏左侧栏" button while folder is open & no doc is open
    const toggleBtn = page.locator('button[title*="显示/隐藏左侧栏"]');
    await toggleBtn.click();
    await expect(sidebar).toHaveCount(0);
    await toggleBtn.click();
    await expect(sidebar).toBeVisible();
  });

  test('2. 4-Mode editing & Reading-mode Find highlight', async () => {
    await page.evaluate(() => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            documents: {
              openDocument: (input: {
                filePath: null;
                name: string;
                content: string;
                activate: true;
              }) => void;
            };
          };
        }
      ).__loomaKernel;
      k.documents.openDocument({
        filePath: null,
        name: 'modes-demo.md',
        content: '# 标题实测\n\n这里包含关键词 **LoomaMicroKernel** 用于阅读搜索测试。\n',
        activate: true,
      });
    });

    await expect(page.locator('[data-looma-editor="cm6"]')).toBeVisible();

    // Switch to Reading mode & verify Find highlights the target keyword
    await page.evaluate(async () => {
      const k = (
        window as unknown as {
          __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
        }
      ).__loomaKernel;
      await k.commands.execute('view.mode.reading');
      await k.commands.execute('edit.find');
    });

    const findInput = page.locator('[data-looma-find-bar="true"] input').first();
    await expect(findInput).toBeVisible();
    await findInput.fill('LoomaMicroKernel');

    const hitMark = page.locator('mark.looma-find-hit');
    await expect(hitMark).toHaveCount(1);
    await expect(hitMark).toHaveText('LoomaMicroKernel');

    // Close find bar & return to Live mode
    await page.keyboard.press('Escape');
    await page.evaluate(async () => {
      const k = (
        window as unknown as {
          __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
        }
      ).__loomaKernel;
      await k.commands.execute('view.mode.live');
    });
  });

  test('3. Plane A: Enable example.shell-zen via Plugin Manager & return without losing doc', async () => {
    // Ensure Live mode is active & open Plugin Manager modal (Ctrl+Shift+X command)
    await page.evaluate(async () => {
      const k = (
        window as unknown as {
          __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
        }
      ).__loomaKernel;
      await k.commands.execute('view.mode.live');
      await k.commands.execute('plugins.openManager');
    });

    const zenCard = page.locator('[data-looma-plugin-card="example.shell-zen"]');
    await expect(zenCard).toBeVisible();
    await zenCard.locator('button', { hasText: '启用' }).click();

    // Close modal & verify entire window shell switched to Zen
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-looma-shell="zen"]')).toBeVisible();
    await expect(page.locator('[data-looma-region="sidebar"]')).toHaveCount(0);
    // Open document is still preserved inside Zen shell!
    await expect(page.locator('[data-looma-editor="cm6"]')).toContainText('标题实测');

    // Click Zen's "退出禅模式" button -> default shell returns with document intact
    await page.locator('[data-looma-zen-exit="true"]').click();
    await expect(page.locator('[data-looma-shell="default"]')).toBeVisible();
    await expect(page.locator('[data-looma-editor="cm6"]')).toContainText('标题实测');
  });

  test('4. Plane C: example.inline-actions block toolbar, inline status pill & Ctrl+Z undo', async () => {
    await page.evaluate(() => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            documents: {
              openDocument: (input: {
                filePath: null;
                name: string;
                content: string;
                activate: true;
              }) => { id: string };
            };
          };
        }
      ).__loomaKernel;
      k.documents.openDocument({
        filePath: null,
        name: 'living-actions.md',
        content: [
          '# 活文档互动实测',
          '',
          '交付状态：[status:TODO]',
          '',
          '- [ ] 完成架构评审',
          '',
          ':::actions',
          '- 全部标已完成 | replace:- [ ]=>- [x]',
          '- 追加子任务 | append:- [ ] 自动追加项',
          ':::',
          '',
          '尾部光标行',
        ].join('\n'),
        activate: true,
      });
    });

    // Verify both Inline Status Pill and Block Actions Card rendered inside CM6 Live Preview
    const todoPill = page.locator('[data-looma-status-pill="TODO"]');
    await expect(todoPill).toBeVisible();
    const actionsCard = page.locator('[data-looma-actions-block="true"]');
    await expect(actionsCard).toBeVisible();

    // Click inline status pill -> transitions TODO -> DOING via unified DocumentTransaction
    await todoPill.click();
    await expect(page.locator('[data-looma-status-pill="DOING"]')).toBeVisible();

    // Focus editor & press Ctrl+Z -> cleanly reverts back to TODO!
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+z');
    await expect(page.locator('[data-looma-status-pill="TODO"]')).toBeVisible();

    // Click Block Widget action button to atomically check off task item
    await actionsCard.locator('button', { hasText: '全部标已完成' }).click();
    const updatedContent = await page.evaluate(() => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            documents: { getActiveDocument: () => { content: string } | undefined };
          };
        }
      ).__loomaKernel;
      return k.documents.getActiveDocument()?.content ?? '';
    });
    expect(updatedContent).toContain('- [x] 完成架构评审');
  });

  test('5. Plane C + D: example.inline-sketch inserts, draws & saves valid .draw.svg to disk', async () => {
    const sketchDocPath = path.join(workspaceDir, 'design-sketch.md');
    fs.writeFileSync(sketchDocPath, '# 架构草图文档\n\n', 'utf8');

    await page.evaluate(async (filePath) => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
          };
        }
      ).__loomaKernel;
      await k.commands.execute('file.openPath', filePath);
      await k.commands.execute('sketch.insert');
    }, sketchDocPath);

    const board = page.locator('[data-looma-sketch-board="true"]');
    await expect(board).toBeVisible();

    // Switch to Rectangle tool and draw on the live inline SVG canvas
    await board.locator('[data-sketch-tool="rect"]').click();
    const canvas = board.locator('[data-looma-sketch-canvas="true"]');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();

    await page.mouse.move(box!.x + 60, box!.y + 50);
    await page.mouse.down();
    await page.mouse.move(box!.x + 220, box!.y + 150, { steps: 6 });
    await page.mouse.up();

    // Click Save SVG button explicitly & verify lossless `.draw.svg` file on disk
    await board.locator('[data-sketch-save="true"]').click();
    await expect(board.locator('.looma-sketch-status')).toContainText('已保存 (1 图元)');

    const assetsDir = path.join(workspaceDir, 'assets');
    const svgFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.draw.svg'));
    expect(svgFiles.length).toBeGreaterThanOrEqual(1);
    const svgAbsPath = path.join(assetsDir, svgFiles[0]!);
    const svgContent = fs.readFileSync(svgAbsPath, 'utf8');
    expect(svgContent).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svgContent).toContain('<metadata id="looma-sketch-data"');
    expect(svgContent).toContain('<rect ');

    // Plane D: Open the `.draw.svg` file directly -> mounts full-canvas vector ViewProvider!
    await page.evaluate(async (filePath) => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
          };
        }
      ).__loomaKernel;
      await k.commands.execute('file.openPath', filePath);
    }, svgAbsPath);
    await expect(page.locator('.looma-sketch-full')).toBeVisible();
    await expect(page.locator('.looma-sketch-full rect')).toHaveCount(2); // background + drawn rect
  });

  test('6. F8: Load external local plugin & hot-reload without restarting Electron', async () => {
    await page.evaluate(async (dir) => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            documents: {
              getActiveDocument: () => unknown;
              openDocument: (input: {
                filePath: null;
                name: string;
                content: string;
                activate: true;
              }) => void;
            };
            commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
          };
        }
      ).__loomaKernel;
      if (!k.documents.getActiveDocument()) {
        k.documents.openDocument({
          filePath: null,
          name: 'ext-check.md',
          content: '# 外部插件热重载实测\n\n这是一段用于计算阅读时长的正文内容。',
          activate: true,
        });
      }
      await k.commands.execute('plugins.loadExternalDir', dir);
    }, externalPluginDir);

    const badge = page.locator('[data-looma-external-badge="community.starter-reading-time"]');
    await expect(badge).toBeVisible();
    await expect(badge).toContainText('分钟读完');

    // Modify external plugin source file on disk and trigger F8 hot-reload in place
    const entryFile = path.join(externalPluginDir, 'index.js');
    const originalCode = fs.readFileSync(entryFile, 'utf8');
    fs.writeFileSync(
      entryFile,
      originalCode.replace('`约 ${mins} 分钟读完`', '`热重载成功 · ${mins}m`'),
      'utf8',
    );

    await page.evaluate(async () => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            plugins: { reloadExternalPlugin: (id: string) => Promise<boolean> };
          };
        }
      ).__loomaKernel;
      const ok = await k.plugins.reloadExternalPlugin('community.starter-reading-time');
      if (!ok) throw new Error('Hot reload returned false');
    });

    await expect(badge).toContainText('热重载成功');
  });

  test('7. Plane B: Unified right-click context menus (file-tree rename, preview code copy, editor plugins) & hover copy button', async () => {
    // Ensure workspace folder is open & file tree is expanded
    await page.evaluate(async (dir) => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            layout: { updateRegion: (id: string, patch: Record<string, unknown>) => void };
            commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
          };
        }
      ).__loomaKernel;
      k.layout.updateRegion('sidebar', { visible: true });
      k.layout.updateRegion('sidebar.folder', { collapsed: false });
      await k.commands.execute('workspace.openFolder', dir);
    }, workspaceDir);

    // 7a. File-tree right-click -> "重命名" opens inline rename input cleanly
    const treeNode = page.locator('[data-looma-tree-path]').first();
    await expect(treeNode).toBeVisible();
    await treeNode.click({ button: 'right' });
    const fileMenu = page.locator('[data-looma-context-menu="file-tree"]');
    await expect(fileMenu).toBeVisible();
    await fileMenu.locator('[data-looma-context-item="sidebar.fileTree.rename"]').click();
    await expect(fileMenu).toHaveCount(0);
    await expect(treeNode.locator('input')).toBeVisible();
    await page.keyboard.press('Escape');

    // 7b. Rendered preview hover "复制代码" button & right-click "复制整个代码块"
    await page.evaluate(async () => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            documents: {
              openDocument: (input: {
                filePath: null;
                name: string;
                content: string;
                activate: true;
              }) => void;
            };
            commands: { execute: (id: string) => Promise<unknown> };
          };
        }
      ).__loomaKernel;
      k.documents.openDocument({
        filePath: null,
        name: 'code-copy-test.md',
        content: '# 代码复制实测\n\n```cpp\nint answer = 42;\n```\n',
        activate: true,
      });
      await k.commands.execute('view.mode.reading');
    });

    const preWrap = page.locator('[data-looma-preview-pane="true"] .looma-pre-wrap').first();
    await expect(preWrap).toBeVisible();
    const preBlock = preWrap.locator('pre').first();
    const copyBtn = preWrap.locator('[data-looma-code-copy="true"]');
    await expect(copyBtn).toBeAttached();
    await copyBtn.click({ force: true });
    await expect(copyBtn).toHaveText('已复制 ✓');

    const copiedViaBtn = await page.evaluate(async () => {
      const k = (
        window as unknown as {
          __loomaKernel: {
            services: {
              get: (t: { id: string }) => { readClipboardText: () => Promise<string> };
            };
          };
        }
      ).__loomaKernel;
      return k.services.get({ id: 'looma.desktop.host' }).readClipboardText();
    });
    expect(copiedViaBtn.trim()).toBe('int answer = 42;');

    // Right-click on the rendered code block -> "复制整个代码块"
    await preBlock.locator('code').click({ button: 'right' });
    const previewMenu = page.locator('[data-looma-context-menu="preview"]');
    await expect(previewMenu).toBeVisible();
    await expect(
      previewMenu.locator('[data-looma-context-item="preview.ctx.copyCodeBlock"]'),
    ).toBeVisible();
    await previewMenu.locator('[data-looma-context-item="preview.ctx.copyCodeBlock"]').click();
    await expect(previewMenu).toHaveCount(0);

    // 7c. Editor right-click includes both core clipboard actions & plugin-contributed living-doc actions
    await page.evaluate(async () => {
      const k = (
        window as unknown as {
          __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
        }
      ).__loomaKernel;
      await k.commands.execute('view.mode.live');
    });
    await page.locator('[data-looma-editor="cm6"]').click({ button: 'right' });
    const editorMenu = page.locator('[data-looma-context-menu="editor"]');
    await expect(editorMenu).toBeVisible();
    await expect(editorMenu.locator('[data-looma-context-item="editor.ctx.paste"]')).toBeVisible();
    await expect(
      editorMenu.locator('[data-looma-context-item="example.actions.ctxInsertToolbar"]'),
    ).toBeVisible();
    await expect(
      editorMenu.locator('[data-looma-context-item="example.sketch.ctxInsert"]'),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(editorMenu).toHaveCount(0);
  });
});
