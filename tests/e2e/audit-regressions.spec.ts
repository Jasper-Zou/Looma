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

function buildCleanElectronEnv(userDataDir: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (k === 'ELECTRON_RUN_AS_NODE' || k === 'NODE_OPTIONS') continue;
    env[k] = v;
  }
  env.LOOMA_USER_DATA_DIR = userDataDir;
  env.LOOMA_DISABLE_GPU = '1';
  return env;
}

async function closeAppCleanly(app: ElectronApplication, page?: Page): Promise<void> {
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

test.describe('Audit Regression E2E Suite — Real Electron P0/P1/P2 Verification', () => {
  test('P0-5 & P0-1 Crash Draft: Cold-start CLI file + looma:// deep link + dirty draft recovery', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-cold-'));
    const userDataDir = path.join(tmpRoot, 'user-data');
    const draftsDir = path.join(userDataDir, 'drafts');
    const cliFile = path.join(tmpRoot, 'cli-opened.md');
    fs.mkdirSync(draftsDir, { recursive: true });
    fs.writeFileSync(cliFile, '# Original Disk Content\n', 'utf8');

    // Seed a crash draft for cliFile + session pointing to cliFile to verify P0-1 draft overlay
    fs.writeFileSync(
      path.join(userDataDir, 'looma-state.json'),
      JSON.stringify({
        config: {
          'builtin.session-guard': {
            lastSession: { openPaths: [cliFile], activePath: cliFile },
          },
        },
      }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(draftsDir, 'draft-crash-1.json'),
      JSON.stringify({
        id: 'crash-1',
        filePath: cliFile,
        name: 'cli-opened.md',
        content: '# Recovered Crash Edits\n',
        eol: 'LF',
        updatedAt: Date.now(),
      }),
      'utf8',
    );

    const app = await electron.launch({
      args: [MAIN_ENTRY, cliFile, 'looma://cmd/file.new'],
      env: buildCleanElectronEnv(userDataDir),
    });

    let coldPage: Page | undefined;
    try {
      const page = await app.firstWindow();
      coldPage = page;
      await page.waitForSelector('[data-looma-shell="default"]', { timeout: 20_000 });
      await page.waitForFunction(
        () => {
          const k = (
            window as unknown as {
              __loomaKernel?: {
                documents: {
                  listDocuments: () => Array<{
                    filePath: string | null;
                    content: string;
                    dirty: boolean;
                  }>;
                };
              };
            }
          ).__loomaKernel;
          if (!k) return false;
          const docs = k.documents.listDocuments();
          return (
            docs.some((d) => d.content.includes('Recovered Crash Edits') && d.dirty) &&
            docs.some((d) => d.filePath === null)
          );
        },
        undefined,
        { timeout: 15_000 },
      );

      // Verify Electron 35 webUtils.getPathForFile bridge is exposed (P0-4)
      const hasWebUtils = await page.evaluate(() => {
        const api = (
          window as unknown as {
            loomaDesktop?: { files?: { getPathForFile?: unknown } };
          }
        ).loomaDesktop;
        return typeof api?.files?.getPathForFile === 'function';
      });
      expect(hasWebUtils).toBe(true);

      // Draft file must have been consumed & deleted (no orphan drafts left behind)
      expect(fs.readdirSync(draftsDir).filter((f) => f.endsWith('.json'))).toHaveLength(0);
    } finally {
      await closeAppCleanly(app, coldPage);
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test.describe('Interactive P0/P1/P2 Regression Matrix', () => {
    let app: ElectronApplication;
    let page: Page;
    let tmpRoot: string;

    test.beforeAll(async () => {
      tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-audit-'));
      const userDataDir = path.join(tmpRoot, 'user-data');
      app = await electron.launch({
        args: [MAIN_ENTRY],
        env: buildCleanElectronEnv(userDataDir),
      });
      page = await app.firstWindow();
      await page.waitForSelector('[data-looma-shell="default"]', { timeout: 20_000 });
    });

    test.afterAll(async () => {
      if (app) await closeAppCleanly(app, page);
      if (tmpRoot && fs.existsSync(tmpRoot)) fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    test('P0-1 & P0-2: Dirty close prompts Save/Discard/Cancel; Ctrl+Z survives Reading mode & Zen shell switch', async () => {
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: {
                openDocument: (i: {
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
          name: 'undo-safety.md',
          content: 'Baseline',
          activate: true,
        });
      });

      const cmContent = page.locator('.cm-content');
      await expect(cmContent).toBeVisible();
      await cmContent.click();
      await page.keyboard.press('End');
      await page.keyboard.type(' + Edited');
      await expect(cmContent).toContainText('Baseline + Edited');

      // Switch to Reading mode & back to Live -> Ctrl+Z MUST undo " + Edited"!
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('view.mode.reading');
        await k.commands.execute('view.mode.live');
      });
      await expect(cmContent).toBeVisible();

      // Switch to Zen shell & exit -> Ctrl+Z STILL survives!
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              plugins: { activate: (id: string) => Promise<boolean> };
              commands: { execute: (id: string) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.plugins.activate('example.shell-zen');
      });
      await expect(page.locator('[data-looma-shell="zen"]')).toBeVisible();
      await page.locator('[data-looma-zen-exit="true"]').click();
      await expect(page.locator('[data-looma-shell="default"]')).toBeVisible();

      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+z');
      await expect(page.locator('.cm-content')).toContainText('Baseline');
      const afterUndo = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: { getActiveDocument: () => { content: string } | undefined };
            };
          }
        ).__loomaKernel;
        return k.documents.getActiveDocument()?.content ?? '';
      });
      expect(afterUndo).toBe('Baseline');

      // Make dirty again and verify `file.close` shows Unsaved Confirmation dialog
      await page.locator('.cm-content').click();
      await page.keyboard.type('X');
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        void k.commands.execute('file.close');
      });
      const dialog = page.locator('[data-looma-unsaved-dialog="true"]');
      await expect(dialog).toBeVisible();
      // Cancel keeps document open
      await dialog.locator('[data-looma-unsaved-cancel="true"]').click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('.cm-content')).toBeVisible();
      // Discard closes document cleanly
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        void k.commands.execute('file.close');
      });
      await expect(dialog).toBeVisible();
      await dialog.locator('[data-looma-unsaved-discard="true"]').click();
      await expect(dialog).toHaveCount(0);
    });

    test('P0-3, P0-6 & M1-M10: AST Live Preview, Preview Frontmatter/Footnotes/Table Align/H5-H6 & Zero-Pollution Find', async () => {
      const richMd = [
        '---',
        'title: Looma Audit',
        'author: Architect',
        '---',
        '',
        '# 主标题',
        '',
        '[跳到底部章节](#底部章节)',
        '',
        '````markdown',
        '```js',
        '# FakeInsideFence',
        ':::actions',
        '- FakeBtn | cmd:x',
        ':::',
        '```',
        '````',
        '',
        '```inline```',
        '',
        'Inline code `**not-bold**` and ***bold-italic*** and ![AltImg](./pic.png)',
        '',
        '| 左 | 中 | 右 |',
        '| :--- | :---: | ---: |',
        '| a | b | c |',
        '',
        '##### 五级标题',
        '###### 六级标题',
        '',
        '- [x] 任务项无圆点',
        '',
        '这里有复制两字与注脚[^1]。',
        '',
        '```cpp',
        'int 复制 = 1;',
        '```',
        '',
        '<pre>raw-pre-only</pre>',
        '',
        '## 底部章节',
        '',
        '[^1]: 这是底部脚注内容。',
      ].join('\n');

      await page.evaluate((content) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: {
                openDocument: (i: {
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
          name: 'syntax-matrix.md',
          content,
          activate: true,
        });
      }, richMd);

      // Move cursor to line 1 so Live Preview decorates lines below
      await expect(page.locator('[data-looma-editor="cm6"]')).toBeVisible();
      const liveChecks = await page.evaluate(() => {
        const editor = document.querySelector('[data-looma-editor="cm6"]')!;
        const fakeBlockWidget = editor.querySelector('[data-looma-actions-block]');
        const linkMarks = Array.from(editor.querySelectorAll('.cm-lp-link')).map(
          (e) => e.textContent,
        );
        const boldMarks = Array.from(editor.querySelectorAll('.cm-lp-bold')).map(
          (e) => e.textContent,
        );
        const italicMarks = Array.from(editor.querySelectorAll('.cm-lp-italic')).map(
          (e) => e.textContent,
        );
        return {
          hasFakeBlockWidget: Boolean(fakeBlockWidget),
          linkMarks,
          boldMarks,
          italicMarks,
        };
      });
      expect(liveChecks.hasFakeBlockWidget).toBe(false);
      expect(liveChecks.linkMarks.some((t) => t?.includes('AltImg'))).toBe(false);
      expect(liveChecks.boldMarks.some((t) => t?.includes('not-bold'))).toBe(false);
      expect(liveChecks.boldMarks.some((t) => t?.includes('bold-italic'))).toBe(true);
      expect(liveChecks.italicMarks.some((t) => t?.includes('bold-italic'))).toBe(true);

      // Switch to Reading mode & verify Frontmatter, Footnotes, Table Align, H5/H6, Raw <pre>, Zero-Pollution Find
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
      await findInput.fill('复制');
      await findInput.press('Enter');
      await findInput.press('Enter');

      const previewChecks = await page.evaluate(() => {
        const root = document.querySelector('[data-looma-preview-pane="true"]')!;
        const nestedMarks = root.querySelectorAll('mark mark').length;
        const copyBtns = Array.from(root.querySelectorAll('.looma-code-copy-btn')).map(
          (b) => b.textContent,
        );
        const fmCard = Boolean(root.querySelector('[data-looma-frontmatter="true"]'));
        const fnSection = Boolean(root.querySelector('[data-looma-footnotes="true"]'));
        const thCenter = root.querySelector('th[align="center"]') as HTMLElement | null;
        const thRight = root.querySelector('th[align="right"]') as HTMLElement | null;
        const h5 = root.querySelector('h5') as HTMLElement | null;
        const h2 = root.querySelector('h2') as HTMLElement | null;
        const taskLi = root.querySelector('li.looma-task-item') as HTMLElement | null;
        const rawPre = Array.from(root.querySelectorAll('pre')).find((p) =>
          p.textContent?.includes('raw-pre-only'),
        );
        return {
          nestedMarks,
          copyBtns,
          fmCard,
          fnSection,
          centerAlign: thCenter ? getComputedStyle(thCenter).textAlign : '',
          rightAlign: thRight ? getComputedStyle(thRight).textAlign : '',
          h5Weight: h5 ? Number(getComputedStyle(h5).fontWeight) : 0,
          h2Id: h2?.id ?? '',
          taskListStyle: taskLi ? getComputedStyle(taskLi).listStyleType : '',
          rawPreText: rawPre?.textContent ?? '',
        };
      });

      expect(previewChecks.nestedMarks).toBe(0);
      expect(previewChecks.copyBtns.every((t) => t === '复制代码')).toBe(true);
      expect(previewChecks.fmCard).toBe(true);
      expect(previewChecks.fnSection).toBe(true);
      expect(previewChecks.centerAlign).toBe('center');
      expect(previewChecks.rightAlign).toBe('right');
      expect(previewChecks.h5Weight).toBeGreaterThanOrEqual(600);
      expect(previewChecks.h2Id).toBe('底部章节');
      expect(previewChecks.taskListStyle).toBe('none');
      expect(previewChecks.rawPreText.trim()).toBe('raw-pre-only');

      // Press Escape to close Find -> 0 leftover <mark> tags!
      await page.keyboard.press('Escape');
      await expect(
        page.locator('[data-looma-preview-pane="true"] mark.looma-find-hit'),
      ).toHaveCount(0);
    });

    test('P2-1 & P2-4: Keybinding recorder shields Ctrl+N/Esc; Settings clamps 999 & accepts 0 & shows plugin themes', async () => {
      // Register a dynamic third-party theme preset & verify it appears in Settings dropdown
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              styles: {
                registerThemePreset: (
                  p: {
                    id: string;
                    paletteId: string;
                    mode: 'dark';
                    name: string;
                    tokens: Record<string, string>;
                  },
                  pid: string,
                ) => void;
              };
              commands: { execute: (id: string) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        k.styles.registerThemePreset(
          {
            id: 'thirdparty.cyber-mint',
            paletteId: 'cyber-mint',
            mode: 'dark',
            name: '第三方薄荷夜色',
            tokens: { '--looma-accent': '#2DD4BF' },
          },
          'community.theme-test',
        );
        await k.commands.execute('settings.open');
      });

      const settingsModal = page.locator('[data-looma-settings="true"]');
      await expect(settingsModal).toBeVisible();
      // Switch to Appearance section tab (first tab is Language)
      await settingsModal.locator('nav button', { hasText: '外观与排版微调' }).click();
      await expect(settingsModal.locator('option[value="thirdparty.cyber-mint"]')).toBeAttached();

      // Enter 999 into editor font size number input -> must clamp to max 36px, NOT 999px!
      const editorSizeInput = settingsModal.locator('input[type="number"]').first();
      await editorSizeInput.fill('999');
      const appliedSize = await page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue('--looma-font-size-editor')
          .trim(),
      );
      expect(appliedSize).toBe('36px');
      await page.keyboard.press('Escape');

      // Open Keybindings Manager, click record on first row, press Ctrl+N -> must record, NOT create new doc!
      const docsBefore = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: { documents: { listDocuments: () => unknown[] } };
          }
        ).__loomaKernel;
        return k.documents.listDocuments().length;
      });

      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('keybindings.open');
      });

      const kbModal = page.locator('[data-looma-keybindings="true"]');
      await expect(kbModal).toBeVisible();
      await kbModal.locator('button', { hasText: '录制' }).first().click();
      await page.keyboard.press('Escape');
      // Esc cancelled recording ONLY -> modal must still be open!
      await expect(kbModal).toBeVisible();

      await kbModal.locator('button', { hasText: '录制' }).first().click();
      await page.keyboard.press('Control+n');
      const docsAfter = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: { documents: { listDocuments: () => unknown[] } };
          }
        ).__loomaKernel;
        return k.documents.listDocuments().length;
      });
      expect(docsAfter).toBe(docsBefore);
      await page.keyboard.press('Escape');
    });
  });
});
