import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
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
    if (k === 'ELECTRON_RUN_AS_NODE' || k === 'NODE_OPTIONS') continue;
    env[k] = v;
  }
  env.LOOMA_USER_DATA_DIR = userDataDir;
  env.LOOMA_DISABLE_GPU = '1';
  env.LOOMA_E2E = '1';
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
      args: buildElectronArgs(cliFile, 'looma://cmd/file.new'),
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

      // Verify Electron 35 webUtils.getPathForFile bridge is wired into DesktopBridgeToken (P0-4 & S-02)
      const hasWebUtils = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel?: {
              services: {
                tryGet: (t: { id: string }) => { getPathForFile?: unknown } | undefined;
              };
            };
          }
        ).__loomaKernel;
        const desktop = k?.services.tryGet({ id: 'looma.desktop.host' });
        return typeof desktop?.getPathForFile === 'function';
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
        args: buildElectronArgs(),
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

    test('R1, R2, R3, L1-L4: Tab-switch EditorStateCache rebinding, code quotes, footnotes, abs image, quoted headings & actions fence guard', async () => {
      // Create a tiny valid 1x1 PNG at a real absolute path on disk (Tests L1 Windows C:/... absolute image)
      const absPng = path.join(tmpRoot, 'abs-pic.png');
      const png1x1 = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
        'base64',
      );
      fs.writeFileSync(absPng, png1x1);
      const absPngForward = absPng.replace(/\\/g, '/');

      // --- R1 [P0]: Open Doc A -> Switch to Doc B -> Switch BACK to Doc A ---
      const docAContent = [
        '---',
        'title: Frontmatter Check',
        '---',
        '',
        'Badge: [![Badge](pic.png)](https://example.com)',
        '',
        '- [ ] real task',
        '',
        '```markdown',
        '- [ ] task inside code fence',
        '```',
        '',
        ':::actions',
        '- 完成任务 | replace:- [ ]=>- [x]',
        ':::',
        '',
        'SelectMeLine',
        '',
      ].join('\n');

      // Step 1: Open Doc A and wait for real DOM mount (including block widget)
      const docAId = await page.evaluate((contentA) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: {
                openDocument: (i: {
                  filePath: null;
                  name: string;
                  content: string;
                  activate: true;
                }) => { id: string };
              };
            };
          }
        ).__loomaKernel;
        return k.documents.openDocument({
          filePath: null,
          name: 'doc-a.md',
          content: contentA,
          activate: true,
        }).id;
      }, docAContent);
      await expect(page.locator('[data-looma-actions-block="true"]')).toBeVisible();

      // Step 2: Open Doc B in a separate tick so Doc A REALLY unmounts into EditorStateCache!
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
          name: 'doc-b.md',
          content: '# Doc B',
          activate: true,
        });
      });
      await expect(page.locator('.cm-content')).toContainText('Doc B');
      await expect(page.locator('[data-looma-actions-block="true"]')).toHaveCount(0);

      // Step 3: Switch BACK to Doc A so it REALLY restores from EditorStateCache!
      await page.evaluate((idA) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: { setActiveDocument: (id: string) => void };
            };
          }
        ).__loomaKernel;
        k.documents.setActiveDocument(idA);
      }, docAId);
      await expect(page.locator('[data-looma-actions-block="true"]')).toBeVisible();

      // L3-1 & L3-2: Frontmatter is NOT styled as H2; badge link keeps full `![Badge](pic.png)`
      const l3Checks = await page.evaluate(() => {
        const editor = document.querySelector('[data-looma-editor="cm6"]')!;
        const fmHasH2 = Array.from(editor.querySelectorAll('.cm-lp-h2')).some((el) =>
          el.textContent?.includes('Frontmatter Check'),
        );
        const linkTexts = Array.from(editor.querySelectorAll('.cm-lp-link')).map(
          (el) => el.textContent,
        );
        return { fmHasH2, linkTexts };
      });
      expect(l3Checks.fmHasH2).toBe(false);
      expect(l3Checks.linkTexts.some((t) => t === '![Badge](pic.png)')).toBe(true);

      // L4-1: Clicking actions `replace:- [ ]=>- [x]` updates real task ONLY and preserves code fence!
      await page
        .locator('[data-looma-actions-block="true"] button', { hasText: '完成任务' })
        .click();
      const afterReplace = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: { getActiveDocument: () => { content: string } | undefined };
            };
          }
        ).__loomaKernel;
        return k.documents.getActiveDocument()?.content ?? '';
      });
      expect(afterReplace).toContain('- [x] real task');
      expect(afterReplace).toContain('- [ ] task inside code fence');

      // R1-a: Line numbers toggle works AFTER tab switch
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              settings: { setValue: (pid: string, key: string, val: unknown) => void };
            };
          }
        ).__loomaKernel;
        k.settings.setValue('builtin.editor-cm6', 'showLineNumbers', true);
      });
      await expect(page.locator('.cm-lineNumbers')).toBeVisible();
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              settings: { setValue: (pid: string, key: string, val: unknown) => void };
            };
          }
        ).__loomaKernel;
        k.settings.setValue('builtin.editor-cm6', 'showLineNumbers', false);
      });

      // R1-b: Block widget "源码" button works AFTER tab switch
      await page
        .locator('[data-looma-block-widget="example.inline-actions.block"] button', {
          hasText: '源码',
        })
        .click();
      await expect(page.locator('[data-looma-actions-block="true"]')).toHaveCount(0);

      // R1-c: Slash menu works AFTER tab switch
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type('\n/h1');
      await expect(page.locator('[data-looma-slash-menu="true"]')).toBeVisible();
      await page.keyboard.press('Escape');

      // R1-d: Selection bubble works AFTER tab switch
      await page.keyboard.press('Shift+Home');
      await expect(page.locator('[data-looma-selection-bubble="true"]')).toBeVisible();

      // L4-2: Double-toggling `fmt.ul` toggles `- ` on and back off cleanly
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('fmt.ul');
        await k.commands.execute('fmt.ul');
      });
      const afterUlToggle = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: { getActiveDocument: () => { content: string } | undefined };
            };
          }
        ).__loomaKernel;
        return k.documents.getActiveDocument()?.content ?? '';
      });
      expect(afterUlToggle).not.toContain('- - ');

      // --- R2, R3, L1, L2 in Reading Preview ---
      const previewDoc = [
        '# Top H1',
        '',
        '> # Quoted Heading',
        '',
        '## Target H2',
        '',
        `![abs](${absPngForward})`,
        '',
        '```js',
        "const msg = 'hello world';",
        'const other = "const return 123";',
        '```',
        '',
        'Inline `[^1]` and prose[^1] again[^1].',
        '',
        '```markdown',
        'Code ref[^1]',
        '```',
        '',
        '[^1]: Real footnote',
      ].join('\n');

      await page.evaluate(async (md) => {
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
              commands: { execute: (id: string) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        k.documents.openDocument({
          filePath: null,
          name: 'reaudit-preview.md',
          content: md,
          activate: true,
        });
        await k.commands.execute('view.mode.reading');
      }, previewDoc);

      const absImg = page.locator('[data-looma-preview-pane="true"] img[alt="abs"]');
      await expect(absImg).toBeVisible();
      await page.waitForFunction(
        () => {
          const img = document.querySelector<HTMLImageElement>(
            '[data-looma-preview-pane="true"] img[alt="abs"]',
          );
          return Boolean(img && img.complete && img.naturalWidth > 0);
        },
        undefined,
        { timeout: 10_000 },
      );

      const previewAudit = await page.evaluate(() => {
        const root = document.querySelector('[data-looma-preview-pane="true"]')!;
        const jsCode = root.querySelector('code.language-js');
        const mdCode = root.querySelector('code.language-markdown');
        const topH1 = Array.from(root.querySelectorAll('h1')).find(
          (e) => e.textContent?.trim() === 'Top H1',
        );
        const quotedH1 = root.querySelector('blockquote h1');
        const targetH2 = Array.from(root.querySelectorAll('h2')).find(
          (e) => e.textContent?.trim() === 'Target H2',
        );
        return {
          jsText: jsCode?.textContent ?? '',
          jsStrings: Array.from(jsCode?.querySelectorAll('.looma-tok-string') ?? []).map(
            (s) => s.textContent,
          ),
          mdCodeText: mdCode?.textContent ?? '',
          hasUniqueFnRef1: Boolean(root.querySelector('#fnref-1')),
          hasUniqueFnRef2: Boolean(root.querySelector('#fnref-1-2')),
          topH1Line: topH1?.getAttribute('data-looma-line'),
          quotedH1Line: quotedH1?.getAttribute('data-looma-line'),
          targetH2Line: targetH2?.getAttribute('data-looma-line'),
        };
      });

      // R2: Quotes intact & double-quoted string highlighted cleanly
      expect(previewAudit.jsText).toContain("const msg = 'hello world';");
      expect(previewAudit.jsText).not.toContain('&#39;');
      expect(previewAudit.jsStrings).toContain("'hello world'");
      expect(previewAudit.jsStrings).toContain('"const return 123"');
      // R3: Code fence NOT polluted by footnote HTML & unique citation IDs
      expect(previewAudit.mdCodeText).not.toContain('<sup');
      expect(previewAudit.mdCodeText).toContain('Code ref[^1]');
      expect(previewAudit.hasUniqueFnRef1).toBe(true);
      expect(previewAudit.hasUniqueFnRef2).toBe(true);
      // L2 + V1.1-M2 full block mapping: Quoted heading gets its OWN exact line 3 (never drifts Target H2 on line 5!)
      expect(previewAudit.topH1Line).toBe('1');
      expect(previewAudit.quotedH1Line).toBe('3');
      expect(previewAudit.targetH2Line).toBe('5');
    });

    test('Phase 1 P0 & Security: B-01 DOM shell survives overlays/styles, B-02 Command Palette runs fmt.bold, B-03 pipeline hot-reload, actions cmd allowlist & strict CSP', async () => {
      // 1. Strict Production CSP verification on built out/renderer/index.html
      const builtHtml = fs.readFileSync(
        path.resolve(ROOT_DIR, 'apps/desktop/out/renderer/index.html'),
        'utf8',
      );
      expect(builtHtml).toContain("script-src 'self' blob: looma-plugin:;");
      expect(builtHtml).not.toContain("script-src 'self' blob: looma-plugin: 'unsafe-inline'");
      expect(builtHtml).toContain("connect-src 'self' looma-plugin:;");

      // 2. B-02: Command Palette sees & executes fmt.bold after stealing focus from CM6
      await page.evaluate(async () => {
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
              commands: { execute: (id: string) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        k.documents.openDocument({
          filePath: null,
          name: 'palette-fmt.md',
          content: 'Hello World',
          activate: true,
        });
        await k.commands.execute('view.mode.live');
      });
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+End');
      await page.keyboard.press('Shift+Control+ArrowLeft'); // selects "World"
      await page.keyboard.press('Control+Shift+P');
      await expect(page.locator('[data-looma-palette="commands"]')).toBeVisible();
      await page.locator('[data-looma-palette="commands"] input').fill('加粗');
      await expect(
        page.locator('[data-looma-palette="commands"] button', { hasText: '加粗' }),
      ).toBeVisible();
      await page.locator('[data-looma-palette="commands"] button', { hasText: '加粗' }).click();
      const afterBold = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: { getActiveDocument: () => { content: string } | undefined };
            };
          }
        ).__loomaKernel;
        return k.documents.getActiveDocument()?.content ?? '';
      });
      expect(afterBold).toBe('Hello **World**');

      // 3. B-03: Dynamic IMarkdownPipeline hook updates Reading preview immediately without editing content
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('view.mode.reading');
      });
      await expect(page.locator('[data-looma-preview-pane="true"]')).toBeVisible();
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              markdownPipeline: {
                registerHook: (h: {
                  id: string;
                  pluginId: string;
                  stage: 'post-sanitize';
                  transform: (s: string) => string;
                }) => { dispose: () => void };
              };
            };
          }
        ).__loomaKernel;
        const sub = k.markdownPipeline.registerHook({
          id: 'test.b03.hook',
          pluginId: 'test.b03',
          stage: 'post-sanitize',
          transform: (html) => `${html}<div data-b03-badge="live">PIPELINE_LIVE_OK</div>`,
        });
        (window as unknown as { __b03Sub?: { dispose: () => void } }).__b03Sub = sub;
      });
      await expect(page.locator('[data-b03-badge="live"]')).toHaveText('PIPELINE_LIVE_OK');
      await page.evaluate(() => {
        (window as unknown as { __b03Sub?: { dispose: () => void } }).__b03Sub?.dispose();
      });
      await expect(page.locator('[data-b03-badge="live"]')).toHaveCount(0);

      // 4. Security: example.inline-actions blocks non-allowlisted `cmd:` commands
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: {
                register: (
                  d: { id: string; title: string },
                  fn: () => void,
                  pid: string,
                ) => { dispose: () => void };
                execute: (id: string) => Promise<unknown>;
              };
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
        (window as unknown as { __blockedCmdRan?: boolean }).__blockedCmdRan = false;
        const sub = k.commands.register(
          { id: 'test.secretUnlisted', title: 'Secret' },
          () => {
            (window as unknown as { __blockedCmdRan?: boolean }).__blockedCmdRan = true;
          },
          'test.sec',
        );
        (window as unknown as { __secCmdSub?: { dispose: () => void } }).__secCmdSub = sub;
        k.documents.openDocument({
          filePath: null,
          name: 'untrusted.md',
          content: 'Click: [btn:RunSecret|cmd:test.secretUnlisted]',
          activate: true,
        });
        await k.commands.execute('view.mode.live');
      });
      const secretBtn = page.locator('[data-looma-inline-btn="RunSecret"]');
      await expect(secretBtn).toBeVisible();
      await secretBtn.dispatchEvent('mousedown');
      await page.waitForTimeout(120);
      const ranSecret = await page.evaluate(() => {
        (window as unknown as { __secCmdSub?: { dispose: () => void } }).__secCmdSub?.dispose();
        return Boolean((window as unknown as { __blockedCmdRan?: boolean }).__blockedCmdRan);
      });
      expect(ranSecret).toBe(false);

      // 5. B-01: External DOM IWorkbenchShell is NOT destroyed/rebuilt by toasts, modals, menus, or style updates
      const shellStats = await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                register: (
                  t: { id: string },
                  impl: unknown,
                  opts: { pluginId: string; priority: number },
                ) => { dispose: () => void };
              };
              notifications: { notify: (lvl: string, msg: string) => void };
              modals: {
                open: (m: { id: string; title: string; render: () => HTMLElement }) => void;
                close: () => void;
              };
              contextMenu: {
                show: (
                  id: string,
                  target: Record<string, unknown>,
                  pos: { x: number; y: number },
                ) => void;
                close: () => void;
              };
              styles: { setUserOverride: (tok: string, val: string | null) => void };
            };
          }
        ).__loomaKernel;
        let renders = 0;
        let disposes = 0;
        const sub = k.services.register(
          { id: 'looma.workbench.shell' },
          {
            id: 'test.dom-shell',
            displayName: 'DOM Shell',
            render() {
              renders++;
              const root = document.createElement('div');
              root.setAttribute('data-b01-dom-shell', 'true');
              root.textContent = 'External DOM Shell';
              (root as HTMLElement & { __loomaDispose?: () => void }).__loomaDispose = () => {
                disposes++;
              };
              return root;
            },
          },
          { pluginId: 'test.b01.shell', priority: 250 },
        );

        await new Promise((r) => setTimeout(r, 80));
        k.notifications.notify('info', 'Toast must not rebuild DOM shell');
        k.styles.setUserOverride('--looma-accent', '#10B981');
        k.modals.open({
          id: 'b01.modal',
          title: 'Test Modal',
          render: () => document.createElement('div'),
        });
        await new Promise((r) => setTimeout(r, 60));
        k.modals.close();
        k.contextMenu.show('editor', { hasSelection: false }, { x: 100, y: 100 });
        await new Promise((r) => setTimeout(r, 60));
        k.contextMenu.close();
        k.styles.setUserOverride('--looma-accent', null);
        await new Promise((r) => setTimeout(r, 60));

        const result = {
          renders,
          disposes,
          mounted: Boolean(document.querySelector('[data-b01-dom-shell="true"]')),
        };
        sub.dispose();
        await new Promise((r) => setTimeout(r, 60));
        return result;
      });
      expect(shellStats.mounted).toBe(true);
      expect(shellStats.renders).toBe(1);
      expect(shellStats.disposes).toBe(0);
    });

    test('Phase 2 Perf & Reliability: SlotOutlet fault isolation, B-09 widget try/catch & inline dispose, B-06 disk reload excluded from Ctrl+Z', async () => {
      // 1. SlotOutlet per-item crash isolation: throwing slot plugin MUST NOT trip ShellErrorBoundary!
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              slots: {
                register: (c: {
                  id: string;
                  slot: string;
                  pluginId: string;
                  render: () => unknown;
                }) => { dispose: () => void };
              };
            };
          }
        ).__loomaKernel;
        const sub = k.slots.register({
          id: 'test.boom.slot',
          slot: 'statusbar.left',
          pluginId: 'test.bad.slot',
          render() {
            throw new Error('Crashing statusbar slot!');
          },
        });
        (window as unknown as { __boomSlotSub?: { dispose: () => void } }).__boomSlotSub = sub;
      });
      await page.waitForTimeout(80);
      await expect(page.locator('[data-looma-shell="default"]')).toBeVisible();
      await page.evaluate(() => {
        (window as unknown as { __boomSlotSub?: { dispose: () => void } }).__boomSlotSub?.dispose();
      });

      // 2. B-09: Crashing block/inline widgets render error fallback without breaking CM6,
      //    AND healthy inline widgets run `__loomaDispose` on unmount!
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              docExtensions: {
                registerBlockWidget: (p: unknown) => { dispose: () => void };
                registerInlineWidget: (p: unknown) => { dispose: () => void };
              };
              documents: {
                openDocument: (i: {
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
        (window as unknown as { __inlineDisposeCount?: number }).__inlineDisposeCount = 0;
        const subB = k.docExtensions.registerBlockWidget({
          id: 'test.boom.block',
          pluginId: 'test.b09',
          priority: 90,
          match(text: string) {
            const idx = text.indexOf(':::boom\n:::');
            return idx >= 0 ? [{ from: idx, to: idx + 11, rawText: ':::boom\n:::', data: {} }] : [];
          },
          render() {
            throw new Error('Block widget crash!');
          },
        });
        const subI = k.docExtensions.registerInlineWidget({
          id: 'test.disposable.inline',
          pluginId: 'test.b09',
          priority: 90,
          matchLine(line: string, lineFrom: number) {
            const idx = line.indexOf('[disptest]');
            return idx >= 0
              ? [{ from: lineFrom + idx, to: lineFrom + idx + 10, rawText: '[disptest]', data: {} }]
              : [];
          },
          render() {
            const el = document.createElement('span');
            el.setAttribute('data-b09-inline', 'true');
            el.textContent = 'DISP_INLINE';
            (el as HTMLElement & { __loomaDispose?: () => void }).__loomaDispose = () => {
              const w = window as unknown as { __inlineDisposeCount?: number };
              w.__inlineDisposeCount = (w.__inlineDisposeCount ?? 0) + 1;
            };
            return el;
          },
        });
        (window as unknown as { __b09Subs?: Array<{ dispose: () => void }> }).__b09Subs = [
          subB,
          subI,
        ];
        k.documents.openDocument({
          filePath: null,
          name: 'b09.md',
          content: 'Top line\n\n:::boom\n:::\n\nInline [disptest] here\n',
          activate: true,
        });
        await k.commands.execute('view.mode.live');
      });
      await expect(page.locator('[data-looma-block-widget="test.boom.block"]')).toContainText(
        'Block widget crash!',
      );
      await expect(page.locator('[data-b09-inline="true"]')).toHaveText('DISP_INLINE');

      // Switch to Reading mode so CM6 destroys inline widget -> must call `__loomaDispose`!
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('view.mode.reading');
      });
      const disposeCount = await page.evaluate(() => {
        for (const s of (window as unknown as { __b09Subs?: Array<{ dispose: () => void }> })
          .__b09Subs ?? []) {
          s.dispose();
        }
        return (window as unknown as { __inlineDisposeCount?: number }).__inlineDisposeCount ?? 0;
      });
      expect(disposeCount).toBeGreaterThanOrEqual(1);

      // 3. B-06: External disk reload (`markReloaded` / non-history update) is NOT undone by Ctrl+Z
      const docB06Id = await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: {
                openDocument: (i: {
                  filePath: null;
                  name: string;
                  content: string;
                  activate: true;
                }) => { id: string };
              };
              commands: { execute: (id: string) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        const d = k.documents.openDocument({
          filePath: null,
          name: 'b06.md',
          content: 'InitialText',
          activate: true,
        });
        await k.commands.execute('view.mode.live');
        return d.id;
      });
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type(' DirtyEdit');
      await expect(page.locator('.cm-content')).toContainText('InitialText DirtyEdit');

      // Simulate disk reload replacing document content from disk
      await page.evaluate((id) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: {
                reloadContent: (docId: string, content: string, eol: 'LF', mtime: number) => void;
              };
            };
          }
        ).__loomaKernel;
        k.documents.reloadContent(id, 'FreshDiskContent', 'LF', Date.now());
      }, docB06Id);
      await expect(page.locator('.cm-content')).toContainText('FreshDiskContent');

      // Pressing Ctrl+Z must NOT undo FreshDiskContent back to DirtyEdit!
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+z');
      await page.waitForTimeout(100);
      const afterUndo = await page.evaluate((id) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: { getDocument: (docId: string) => { content: string } | undefined };
            };
          }
        ).__loomaKernel;
        return k.documents.getDocument(id)?.content ?? '';
      }, docB06Id);
      expect(afterUndo).toBe('FreshDiskContent');
    });

    test('Phase 3 Architecture & V1.1: looma-plugin:// multi-file ESM import, stateful __loomaMount, headless document-commands without default shell, Zen scrollbar & B-12 Replace', async () => {
      // 1. Multi-file external ESM plugin loaded via `looma-plugin://` importing `./helper.js`
      //    PLUS stateful `{ key, __loomaMount }` preserving DOM node identity across re-renders!
      const multiDir = path.join(tmpRoot, 'multi-esm-plugin');
      fs.mkdirSync(multiDir, { recursive: true });
      fs.writeFileSync(
        path.join(multiDir, 'manifest.json'),
        JSON.stringify(
          {
            id: 'community.multi-esm-test',
            name: 'Multi-File ESM Test Plugin',
            version: '1.0.0',
            apiVersion: '^1.0.0',
            kind: 'external',
            main: 'index.js',
            capabilities: ['ui.slot'],
          },
          null,
          2,
        ),
        'utf8',
      );
      fs.writeFileSync(
        path.join(multiDir, 'helper.js'),
        "export function getHelperTag() { return 'MULTI_ESM_OK'; }\n",
        'utf8',
      );
      fs.writeFileSync(
        path.join(multiDir, 'index.js'),
        `import { getHelperTag } from './helper.js';
let mountCalls = 0;
export default {
  activate(ctx) {
    ctx.subscriptions.add(
      ctx.slots.register({
        id: 'multi.esm.badge',
        slot: 'statusbar.right',
        pluginId: ctx.manifest.id,
        order: 99,
        render: () => ({
          key: 'multi-esm-stateful',
          __loomaMount(container) {
            mountCalls++;
            const span = document.createElement('span');
            span.setAttribute('data-multi-esm-badge', String(mountCalls));
            span.textContent = getHelperTag();
            container.appendChild(span);
            return () => span.remove();
          },
        }),
      }),
    );
  },
};
`,
        'utf8',
      );

      await page.evaluate(async (dir) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: { execute: (id: string, ...args: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.commands.execute('plugins.loadExternalDir', dir);
      }, multiDir);

      const multiBadge = page.locator('[data-multi-esm-badge]');
      await expect(multiBadge).toHaveText('MULTI_ESM_OK');
      expect(await multiBadge.getAttribute('data-multi-esm-badge')).toBe('1');

      // 2. B-12: Replace `foo` -> `foobar` twice advances past newly inserted occurrence cleanly
      await page.evaluate(async () => {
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
              commands: { execute: (id: string) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        k.documents.openDocument({
          filePath: null,
          name: 'b12.md',
          content: 'foo foo',
          activate: true,
        });
        await k.commands.execute('view.mode.live');
        await k.commands.execute('edit.replace');
      });

      const findBar = page.locator('[data-looma-find-bar="true"]');
      await expect(findBar).toBeVisible();
      await findBar.locator('input').nth(0).fill('foo');
      await findBar.locator('input').nth(1).fill('foobar');
      const replaceBtn = findBar.locator('button', { hasText: /^替换$|^Replace$/ });
      await replaceBtn.click();
      await replaceBtn.click();

      const afterB12 = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: { getActiveDocument: () => { content: string } | undefined };
            };
          }
        ).__loomaKernel;
        return k.documents.getActiveDocument()?.content ?? '';
      });
      expect(afterB12).toBe('foobar foobar');
      await page.keyboard.press('Escape');

      // 3. Headless `builtin.document-commands` survives disabling `builtin.workbench-shell` while Zen shell is active,
      //    AND Zen shell keeps CM6 scroller at full window width (scrollbar at right edge)!
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              plugins: {
                activate: (id: string) => Promise<boolean>;
                deactivate: (id: string) => Promise<void>;
              };
            };
          }
        ).__loomaKernel;
        await k.plugins.activate('example.shell-zen');
        await k.plugins.deactivate('builtin.workbench-shell');
      });
      await expect(page.locator('[data-looma-shell="zen"]')).toBeVisible();

      // Verify file.new still works even with builtin.workbench-shell completely deactivated!
      const countBeforeNew = await page.evaluate(() => {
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
        await k.commands.execute('file.new');
      });
      await expect(page.locator('.cm-scroller')).toBeVisible();
      const zenCheck = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: { documents: { listDocuments: () => unknown[] } };
          }
        ).__loomaKernel;
        const scroller = document.querySelector<HTMLElement>('.cm-scroller');
        const rect = scroller?.getBoundingClientRect();
        return {
          docCount: k.documents.listDocuments().length,
          scrollerRightDelta: rect ? Math.abs(window.innerWidth - rect.right) : 999,
        };
      });
      expect(zenCheck.docCount).toBe(countBeforeNew + 1);
      expect(zenCheck.scrollerRightDelta).toBeLessThanOrEqual(4);

      // Restore default shell cleanly
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              plugins: {
                activate: (id: string) => Promise<boolean>;
                deactivate: (id: string) => Promise<void>;
                unregisterPlugin: (id: string) => Promise<void>;
              };
            };
          }
        ).__loomaKernel;
        await k.plugins.activate('builtin.workbench-shell');
        await k.plugins.deactivate('example.shell-zen');
        await k.plugins.unregisterPlugin('community.multi-esm-test');
      });
      await expect(page.locator('[data-looma-shell="default"]')).toBeVisible();
    });

    test('Acceptance Closures: S-02 one-shot preload bridge, R-01 live image cache invalidation & SlotItemBoundary hot-reload recovery', async () => {
      // 1. S-02: Preload IPC bridge was claimed once at startup; subsequent claims return null & window.loomaDesktop has no raw IPC
      const bridgeIsolation = await page.evaluate(() => {
        const w = window as unknown as {
          __loomaClaimDesktopBridge?: () => unknown;
          loomaDesktop?: Record<string, unknown>;
        };
        return {
          secondClaim: w.__loomaClaimDesktopBridge?.() ?? null,
          hasIsolatedMarker: Boolean(w.loomaDesktop?.isolated),
          hasRawVfs: Boolean(w.loomaDesktop && 'vfs' in w.loomaDesktop),
          hasRawStorage: Boolean(w.loomaDesktop && 'storage' in w.loomaDesktop),
          hasRawPlugins: Boolean(w.loomaDesktop && 'plugins' in w.loomaDesktop),
        };
      });
      expect(bridgeIsolation.secondClaim).toBeNull();
      expect(bridgeIsolation.hasIsolatedMarker).toBe(true);
      expect(bridgeIsolation.hasRawVfs).toBe(false);
      expect(bridgeIsolation.hasRawStorage).toBe(false);
      expect(bridgeIsolation.hasRawPlugins).toBe(false);

      // 2. R-01: Editing & saving a `.draw.svg` invalidates preview image cache immediately (zero stale image!)
      const r01Dir = path.join(tmpRoot, 'r01-assets');
      const r01Assets = path.join(r01Dir, 'assets');
      fs.mkdirSync(r01Assets, { recursive: true });
      const sketchFile = path.join(r01Assets, 'live.draw.svg');
      const mdFile = path.join(r01Dir, 'doc.md');
      fs.writeFileSync(
        sketchFile,
        '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>VERSION_ONE</text></svg>',
        'utf8',
      );
      fs.writeFileSync(mdFile, '![LiveDiagram](./assets/live.draw.svg)\n', 'utf8');

      await page.evaluate(async (docPath) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: { execute: (id: string, ...args: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.commands.execute('file.openPath', docPath);
        await k.commands.execute('view.mode.reading');
      }, mdFile);

      const previewImg = page.locator('[data-looma-preview-pane="true"] img[alt="LiveDiagram"]');
      await page.waitForFunction(() => {
        const img = document.querySelector<HTMLImageElement>(
          '[data-looma-preview-pane="true"] img[alt="LiveDiagram"]',
        );
        return Boolean(img?.src?.startsWith('data:image/svg+xml;base64,'));
      });
      const srcBefore = (await previewImg.getAttribute('src')) ?? '';
      expect(Buffer.from(srcBefore.split(',')[1] ?? '', 'base64').toString('utf8')).toContain(
        'VERSION_ONE',
      );

      // Overwrite the exact same `.draw.svg` file on disk & emit `asset:saved` (simulating sketch save)
      fs.writeFileSync(
        sketchFile,
        '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>VERSION_TWO_UPDATED</text></svg>',
        'utf8',
      );
      await page.evaluate(async (p) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              events: { emit: (name: string, payload: unknown) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.events.emit('asset:saved', { path: p });
      }, sketchFile);

      await page.waitForFunction(
        (prevSrc) => {
          const img = document.querySelector<HTMLImageElement>(
            '[data-looma-preview-pane="true"] img[alt="LiveDiagram"]',
          );
          return Boolean(img?.src && img.src !== prevSrc);
        },
        srcBefore,
        { timeout: 8_000 },
      );
      const srcAfter = (await previewImg.getAttribute('src')) ?? '';
      expect(Buffer.from(srcAfter.split(',')[1] ?? '', 'base64').toString('utf8')).toContain(
        'VERSION_TWO_UPDATED',
      );

      // 3. SlotItemBoundary hot-reload recovery: throwing slot item recovers cleanly when fixed under SAME item.id!
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              slots: {
                register: (c: {
                  id: string;
                  slot: string;
                  pluginId: string;
                  render: () => unknown;
                }) => { dispose: () => void };
              };
            };
          }
        ).__loomaKernel;
        const brokenSub = k.slots.register({
          id: 'test.recover.slot',
          slot: 'statusbar.left',
          pluginId: 'test.recover',
          render() {
            throw new Error('Initial broken slot render');
          },
        });
        (window as unknown as { __recoverSub?: { dispose: () => void } }).__recoverSub = brokenSub;
      });
      await page.waitForTimeout(80);
      await expect(page.locator('[data-looma-shell="default"]')).toBeVisible();

      // Hot-reload fixed contribution under the EXACT SAME slot item ID
      await page.evaluate(() => {
        const w = window as unknown as {
          __recoverSub?: { dispose: () => void };
          __loomaKernel: {
            slots: {
              register: (c: {
                id: string;
                slot: string;
                pluginId: string;
                render: () => unknown;
              }) => { dispose: () => void };
            };
          };
        };
        w.__recoverSub?.dispose();
        w.__recoverSub = w.__loomaKernel.slots.register({
          id: 'test.recover.slot',
          slot: 'statusbar.left',
          pluginId: 'test.recover',
          render() {
            const span = document.createElement('span');
            span.setAttribute('data-slot-recovered', 'yes');
            span.textContent = 'SLOT_RECOVERED_OK';
            return span;
          },
        });
      });
      await expect(page.locator('[data-slot-recovered="yes"]')).toHaveText('SLOT_RECOVERED_OK');
      await page.evaluate(() => {
        (window as unknown as { __recoverSub?: { dispose: () => void } }).__recoverSub?.dispose();
      });
    });
  });

  test('S-02 & S-03 Enforced Production VFS Boundary: blocks outside reads/scans while allowing standalone sibling images & renamed file save', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-vfs-boundary-'));
    let app: ElectronApplication | undefined;
    try {
      const userData = path.join(tmp, 'user-data');
      const noteDir = path.join(tmp, 'standalone');
      const imgDir = path.join(noteDir, 'images');
      const outsideDir = path.join(tmp, 'outside-secret');
      fs.mkdirSync(imgDir, { recursive: true });
      fs.mkdirSync(outsideDir, { recursive: true });

      const png1x1 = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
        'base64',
      );
      fs.writeFileSync(path.join(imgDir, 'sibling.png'), png1x1);
      const standaloneMd = path.join(noteDir, 'solo.md');
      fs.writeFileSync(standaloneMd, '# Solo\n\n![SiblingImg](./images/sibling.png)\n', 'utf8');
      const secretFile = path.join(outsideDir, 'secret.txt');
      fs.writeFileSync(secretFile, 'TOP_SECRET', 'utf8');

      const env = buildCleanElectronEnv(userData);
      env.LOOMA_ENFORCE_VFS_BOUNDARY = '1';

      app = await electron.launch({
        args: buildElectronArgs(standaloneMd),
        env,
      });
      const page = await app.firstWindow();
      await page.waitForSelector('[data-looma-shell="default"]', { timeout: 20_000 });
      await page.waitForFunction(
        () => Boolean((window as unknown as { __loomaKernel?: unknown }).__loomaKernel),
        undefined,
        { timeout: 15_000 },
      );

      // Wait for standalone CLI file to load and verify sibling image renders in Reading mode (S-03)
      await page.waitForFunction(
        () => {
          const k = (
            window as unknown as {
              __loomaKernel: {
                documents: { getActiveDocument: () => { name: string } | undefined };
              };
            }
          ).__loomaKernel;
          return k.documents.getActiveDocument()?.name === 'solo.md';
        },
        undefined,
        { timeout: 10_000 },
      );
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('view.mode.reading');
      });
      await page.waitForFunction(
        () => {
          const img = document.querySelector<HTMLImageElement>(
            '[data-looma-preview-pane="true"] img[alt="SiblingImg"]',
          );
          return Boolean(img && img.complete && img.naturalWidth > 0);
        },
        undefined,
        { timeout: 10_000 },
      );

      // Verify: (a) unauthorized outside read fails, (b) unauthorized plugin dir scan fails,
      // (c) renaming standalone file + writing to renamed path succeeds!
      const boundaryResult = await page.evaluate(
        async ({ secret, outside, solo }) => {
          const k = (
            window as unknown as {
              __loomaKernel: {
                services: {
                  get: (t: { id: string }) => {
                    readFile: (p: string) => Promise<unknown>;
                    rename: (o: string, n: string) => Promise<{ newPath: string }>;
                    writeFile: (p: string, c: string, eol: string) => Promise<unknown>;
                    scanExternalPluginDir?: (d: string) => Promise<unknown>;
                  };
                };
              };
            }
          ).__loomaKernel;
          const vfs = k.services.get({ id: 'looma.vfs' });
          const desktop = k.services.get({ id: 'looma.desktop.host' });

          let outsideReadBlocked = false;
          try {
            await vfs.readFile(secret);
          } catch {
            outsideReadBlocked = true;
          }

          let outsidePluginScanBlocked = false;
          try {
            await desktop.scanExternalPluginDir?.(outside);
          } catch {
            outsidePluginScanBlocked = true;
          }

          const renamed = await vfs.rename(solo, 'solo-renamed.md');
          let saveAfterRenameOk = false;
          try {
            await vfs.writeFile(renamed.newPath, '# Renamed & Saved\n', 'LF');
            saveAfterRenameOk = true;
          } catch {
            saveAfterRenameOk = false;
          }

          return {
            outsideReadBlocked,
            outsidePluginScanBlocked,
            saveAfterRenameOk,
            renamedPath: renamed.newPath,
          };
        },
        { secret: secretFile, outside: outsideDir, solo: standaloneMd },
      );

      expect(boundaryResult.outsideReadBlocked).toBe(true);
      expect(boundaryResult.outsidePluginScanBlocked).toBe(true);
      expect(boundaryResult.saveAfterRenameOk).toBe(true);
      expect(fs.readFileSync(boundaryResult.renamedPath, 'utf8')).toContain('# Renamed & Saved');
    } finally {
      if (app) await app.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('V1.1 Official Marketplace: mock HTTP registry browse, consent, SHA-256 install, multi-file hot-update, broken-update auto-rollback, uninstall, offline .zip & pure offline disable', async () => {
    const makeStoreZip = (files: Record<string, string>): Buffer => {
      const crcTable = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[i] = c >>> 0;
      }
      const crc32 = (b: Buffer): number => {
        let c = 0xffffffff;
        for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
      };
      const localParts: Buffer[] = [];
      const centralParts: Buffer[] = [];
      let offset = 0;
      const entries = Object.entries(files);
      for (const [name, text] of entries) {
        const nameBuf = Buffer.from(name, 'utf8');
        const dataBuf = Buffer.from(text, 'utf8');
        const crc = crc32(dataBuf);
        const lfh = Buffer.alloc(30);
        lfh.writeUInt32LE(0x04034b50, 0);
        lfh.writeUInt16LE(20, 4);
        lfh.writeUInt16LE(0x0800, 6);
        lfh.writeUInt32LE(crc, 14);
        lfh.writeUInt32LE(dataBuf.length, 18);
        lfh.writeUInt32LE(dataBuf.length, 22);
        lfh.writeUInt16LE(nameBuf.length, 26);
        localParts.push(lfh, nameBuf, dataBuf);

        const cdh = Buffer.alloc(46);
        cdh.writeUInt32LE(0x02014b50, 0);
        cdh.writeUInt16LE(20, 4);
        cdh.writeUInt16LE(20, 6);
        cdh.writeUInt16LE(0x0800, 8);
        cdh.writeUInt32LE(crc, 16);
        cdh.writeUInt32LE(dataBuf.length, 20);
        cdh.writeUInt32LE(dataBuf.length, 24);
        cdh.writeUInt16LE(nameBuf.length, 28);
        cdh.writeUInt32LE(offset, 42);
        centralParts.push(cdh, nameBuf);
        offset += 30 + nameBuf.length + dataBuf.length;
      }
      const centralBuf = Buffer.concat(centralParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(centralBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...localParts, centralBuf, eocd]);
    };

    const sha256 = (buf: Buffer): string =>
      crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();

    const makeDemoPluginZip = (ver: string, broken = false): Buffer =>
      makeStoreZip({
        'demo-wrapper/manifest.json': JSON.stringify({
          id: 'demo.market.multi',
          name: '多文件市场测试插件',
          version: ver,
          apiVersion: '^1.0.0',
          main: 'index.js',
          capabilities: ['ui.slot'],
        }),
        'demo-wrapper/helper.js': `export const BADGE_TEXT = 'MARKET_DEMO_v${ver}';\n`,
        'demo-wrapper/index.js': broken
          ? `export function activate() { throw new Error('BROKEN_V1_2_BOOM'); }\n`
          : `import { BADGE_TEXT } from './helper.js';
export function activate(ctx) {
  ctx.subscriptions.add(ctx.slots.register({
    id: 'demo.market.multi.badge',
    slot: 'statusbar.right',
    pluginId: ctx.manifest.id,
    order: 5,
    render: () => {
      const el = document.createElement('span');
      el.setAttribute('data-looma-market-demo', 'true');
      el.textContent = BADGE_TEXT;
      return el;
    },
  }));
}
`,
      });

    const zipV1 = makeDemoPluginZip('1.0.0');
    const zipV11 = makeDemoPluginZip('1.1.0');
    const zipV12Broken = makeDemoPluginZip('1.2.0', true);
    const zips: Record<string, Buffer> = {
      '1.0.0': zipV1,
      '1.1.0': zipV11,
      '1.2.0': zipV12Broken,
    };
    let activeVer: '1.0.0' | '1.1.0' | '1.2.0' = '1.0.0';

    const server = http.createServer((req, res) => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      if (req.url === '/registry.json') {
        const curZip = zips[activeVer]!;
        const payload = {
          schemaVersion: 1,
          updatedAt: '2026-12-30T00:00:00Z',
          plugins: [
            {
              id: 'demo.market.multi',
              name: '多文件市场测试插件',
              nameEn: 'Multi-File Market Demo',
              description: '验证免重启安装、多文件热更新与异常自动回滚',
              author: 'Looma Test',
              license: 'MIT',
              repository: 'https://github.com/Jasper-Zou/Looma',
              official: true,
              category: 'productivity',
              capabilities: ['ui.slot'],
              apiVersion: '^1.0.0',
              latestVersion: activeVer,
              downloadUrl: `http://127.0.0.1:${port}/plugins/demo-${activeVer}.zip`,
              sha256: sha256(curZip),
              sizeBytes: curZip.length,
            },
          ],
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
        return;
      }
      const m = /^\/plugins\/demo-(1\.\d\.0)\.zip$/.exec(req.url ?? '');
      if (m && zips[m[1]!]) {
        res.writeHead(200, { 'Content-Type': 'application/zip' });
        res.end(zips[m[1]!]);
        return;
      }
      // M1-B3: Rogue mirror returning HTTP 200 HTML -> SHA-256 must fail & auto-fallback to direct origin
      if ((req.url ?? '').startsWith('/bad-mirror/')) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><body>429 Mirror Hijack Page</body></html>');
        return;
      }
      // M1-S1: Malicious 302 redirect to forbidden protocol
      if (req.url === '/redirect-evil') {
        res.writeHead(302, { Location: 'file:///etc/passwd' });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end('Not Found');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-market-e2e-'));
    const userData = path.join(tmp, 'user-data');
    const offlineZipPath = path.join(tmp, 'offline-demo.zip');
    fs.writeFileSync(
      offlineZipPath,
      makeStoreZip({
        'manifest.json': JSON.stringify({
          id: 'demo.offline.zip',
          name: '离线导入插件',
          version: '1.0.0',
          apiVersion: '^1.0.0',
          main: 'index.js',
          capabilities: ['ui.slot'],
        }),
        'index.js': `export function activate(ctx) {
  ctx.subscriptions.add(ctx.slots.register({
    id: 'demo.offline.zip.badge',
    slot: 'statusbar.right',
    pluginId: ctx.manifest.id,
    order: 6,
    render: () => {
      const el = document.createElement('span');
      el.setAttribute('data-looma-offline-zip', 'true');
      el.textContent = 'OFFLINE_ZIP_ACTIVE';
      return el;
    },
  }));
}
`,
      }),
    );

    // M1-B1: Dev directory v1.0.0 vs Marketplace ZIP v2.0.0 with identical plugin ID
    const devConflictDir = path.join(tmp, 'dev-conflict-plugin');
    fs.mkdirSync(devConflictDir, { recursive: true });
    fs.writeFileSync(
      path.join(devConflictDir, 'manifest.json'),
      JSON.stringify({
        id: 'conflict.demo',
        name: 'Conflict Demo',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        main: 'index.js',
        capabilities: ['ui.slot'],
      }),
    );
    fs.writeFileSync(
      path.join(devConflictDir, 'index.js'),
      `export function activate(ctx) {
  ctx.subscriptions.add(ctx.slots.register({
    id: 'conflict.demo.badge', slot: 'statusbar.right', pluginId: ctx.manifest.id, order: 7,
    render: () => { const el = document.createElement('span'); el.setAttribute('data-conflict-demo', 'v1'); el.textContent = 'DEV_DIR_v1'; return el; },
  }));
}\n`,
    );
    const conflictZipV2Path = path.join(tmp, 'conflict-v2.zip');
    fs.writeFileSync(
      conflictZipV2Path,
      makeStoreZip({
        'manifest.json': JSON.stringify({
          id: 'conflict.demo',
          name: 'Conflict Demo',
          version: '2.0.0',
          apiVersion: '^1.0.0',
          main: 'index.js',
          capabilities: ['ui.slot'],
        }),
        'index.js': `export function activate(ctx) {
  ctx.subscriptions.add(ctx.slots.register({
    id: 'conflict.demo.badge', slot: 'statusbar.right', pluginId: ctx.manifest.id, order: 7,
    render: () => { const el = document.createElement('span'); el.setAttribute('data-conflict-demo', 'v2'); el.textContent = 'MARKETPLACE_v2'; return el; },
  }));
}\n`,
      }),
    );

    let app: ElectronApplication | undefined;
    try {
      app = await electron.launch({
        args: buildElectronArgs(),
        env: buildCleanElectronEnv(userData),
      });
      const page = await app.firstWindow();
      await page.waitForSelector('[data-looma-shell="default"]', { timeout: 20_000 });
      await page.waitForFunction(
        () => Boolean((window as unknown as { __loomaKernel?: unknown }).__loomaKernel),
        undefined,
        { timeout: 15_000 },
      );

      // Configure custom local mock registry + ROGUE mirror prefix (M1-B3 fallback test!) & open Marketplace tab
      await page.evaluate(
        async ({ regUrl, badMirror }) => {
          const k = (
            window as unknown as {
              __loomaKernel: {
                configStore: {
                  forPlugin: (id: string) => { set: (key: string, val: unknown) => void };
                };
                commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
              };
            }
          ).__loomaKernel;
          const cfg = k.configStore.forPlugin('official.marketplace');
          cfg.set('sourceMode', 'custom');
          cfg.set('customRegistryUrl', regUrl);
          cfg.set('mirrorPrefix', badMirror);
          await k.commands.execute('marketplace.open');
        },
        {
          regUrl: `http://127.0.0.1:${port}/registry.json`,
          badMirror: `http://127.0.0.1:${port}/bad-mirror/`,
        },
      );

      await expect(page.locator('[data-looma-marketplace="true"]')).toBeVisible();
      await expect(page.locator('[data-looma-market-card="demo.market.multi"]')).toBeVisible();

      // 1. Install v1.0.0 -> Rogue mirror HTML fails SHA-256 -> auto-falls back to direct origin (M1-B3!)
      await page.locator('[data-looma-market-install="demo.market.multi"]').click();
      await expect(page.locator('[data-looma-market-consent="demo.market.multi"]')).toBeVisible();
      await page.locator('[data-looma-market-confirm-install="true"]').click();
      await expect(page.locator('[data-looma-market-demo="true"]')).toHaveText(
        'MARKET_DEMO_v1.0.0',
      );

      // 2. Hot-update v1.0.0 -> v1.1.0 via Batch "Update All" -> MUST show batch permission consent (M1-S2!)
      activeVer = '1.1.0';
      await page.locator('[data-looma-marketplace="true"] button', { hasText: '刷新' }).click();
      await expect(page.locator('[data-looma-market-update-all="true"]')).toBeVisible();
      await page.locator('[data-looma-market-update-all="true"]').click();
      await expect(page.locator('[data-looma-market-consent="batch-update"]')).toBeVisible();
      await page.locator('[data-looma-market-confirm-install="true"]').click();
      await expect(page.locator('[data-looma-market-demo="true"]')).toHaveText(
        'MARKET_DEMO_v1.1.0',
      );

      // 3. Broken update v1.2.0 -> Must auto-rollback cleanly back to working v1.1.0!
      activeVer = '1.2.0';
      await page.locator('[data-looma-marketplace="true"] button', { hasText: '刷新' }).click();
      await expect(page.locator('[data-looma-market-update="demo.market.multi"]')).toBeVisible();
      await page.locator('[data-looma-market-update="demo.market.multi"]').click();
      await page.locator('[data-looma-market-confirm-install="true"]').click();

      await page.waitForFunction(
        () => {
          const k = (
            window as unknown as {
              __loomaKernel: {
                plugins: {
                  getPluginInfo: (
                    id: string,
                  ) => { status: string; manifest: { version: string } } | undefined;
                };
              };
            }
          ).__loomaKernel;
          const info = k.plugins.getPluginInfo('demo.market.multi');
          const el = document.querySelector('[data-looma-market-demo="true"]');
          return (
            info?.status === 'active' &&
            info.manifest.version === '1.1.0' &&
            el?.textContent === 'MARKET_DEMO_v1.1.0'
          );
        },
        undefined,
        { timeout: 10_000 },
      );

      // 4. Uninstall -> Shows confirmation banner (P2-8) before removing plugin & directory
      await page.locator('[data-looma-market-uninstall="demo.market.multi"]').click();
      await expect(
        page.locator('[data-looma-market-uninstall-confirm="demo.market.multi"]'),
      ).toBeVisible();
      await expect(page.locator('[data-looma-market-demo="true"]')).toHaveText(
        'MARKET_DEMO_v1.1.0',
      );
      await page.locator('[data-looma-market-confirm-uninstall="true"]').click();
      await expect(page.locator('[data-looma-market-demo="true"]')).toHaveCount(0);
      expect(fs.existsSync(path.join(userData, 'plugins', 'demo.market.multi'))).toBe(false);

      // 5. Offline local .zip import -> MUST pause for 2-step permission consent BEFORE installing (M1-S2!)
      await page.evaluate(async (zipPath) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.commands.execute('marketplace.installLocalZip', zipPath);
      }, offlineZipPath);
      await expect(page.locator('[data-looma-market-consent="demo.offline.zip"]')).toBeVisible();
      await expect(page.locator('[data-looma-offline-zip="true"]')).toHaveCount(0);
      await page.locator('[data-looma-market-confirm-install="true"]').click();
      await expect(page.locator('[data-looma-offline-zip="true"]')).toHaveText(
        'OFFLINE_ZIP_ACTIVE',
      );

      // 6. M1-B1: Cross-sourceDir same-ID conflict (dev dir v1.0.0 -> marketplace zip v2.0.0 overrides cleanly!)
      await page.evaluate(async (devDir) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.commands.execute('plugins.loadExternalDir', devDir);
      }, devConflictDir);
      await expect(page.locator('[data-conflict-demo="v1"]')).toHaveText('DEV_DIR_v1');

      await page.evaluate(async (zipPath) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.commands.execute('marketplace.installLocalZip', zipPath);
      }, conflictZipV2Path);
      await expect(page.locator('[data-looma-market-consent="conflict.demo"]')).toBeVisible();
      await page.locator('[data-looma-market-confirm-install="true"]').click();
      await expect(page.locator('[data-conflict-demo="v2"]')).toHaveText('MARKETPLACE_v2');

      // 7. M1-S1: Malicious 302 redirect to file:// is HARD-BLOCKED on redirect hop (never followed!)
      const redirectBlocked = await page.evaluate(async (evilUrl) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                get: (t: { id: string }) => {
                  installMarketplacePlugin: (req: {
                    pluginId: string;
                    downloadUrl: string;
                    expectedSha256: string;
                  }) => Promise<unknown>;
                };
              };
            };
          }
        ).__loomaKernel;
        const desktop = k.services.get({ id: 'looma.desktop.host' });
        try {
          await desktop.installMarketplacePlugin({
            pluginId: 'demo.redirect.test',
            downloadUrl: evilUrl,
            expectedSha256: 'a'.repeat(64),
          });
          return 'ALLOWED';
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      }, `http://127.0.0.1:${port}/redirect-evil`);
      expect(redirectBlocked).toMatch(/HTTPS|Blocked|不允许|仅允许/i);

      // 8. Disabling official.marketplace immediately hides the Marketplace tab (100% pure offline),
      //    AND M1-E2: Installed tab STILL allows uninstalling marketplace plugins offline!
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { plugins: { deactivate: (id: string) => Promise<void> } };
          }
        ).__loomaKernel;
        await k.plugins.deactivate('official.marketplace');
      });
      await expect(page.locator('[data-looma-pm-tab="official.marketplace.tab"]')).toHaveCount(0);
      await expect(page.locator('[data-looma-marketplace="true"]')).toHaveCount(0);
      await expect(page.locator('[data-looma-pm-uninstall="demo.offline.zip"]')).toBeVisible();
      await page.locator('[data-looma-pm-uninstall="demo.offline.zip"]').click();
      await expect(page.locator('[data-looma-pm-confirm-dialog="true"]')).toBeVisible();
      await page.locator('[data-looma-pm-confirm-yes="true"]').click();
      await expect(page.locator('[data-looma-offline-zip="true"]')).toHaveCount(0);
      expect(fs.existsSync(path.join(userData, 'plugins', 'demo.offline.zip'))).toBe(false);
    } finally {
      if (app) await app.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('V1.1-M2 Split Scroll Sync: strict tall-image alignment, independent click-locate toggle, 3-state Outline routing & pluggable IPreviewPaneProvider', async () => {
    // Minimal pure-Node STORE ZIP helper for self-contained CI testing
    const makeStoreZip = (files: Record<string, string>): Buffer => {
      const crcTable = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[i] = c >>> 0;
      }
      const crc32 = (b: Buffer): number => {
        let c = 0xffffffff;
        for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
      };
      const localParts: Buffer[] = [];
      const centralParts: Buffer[] = [];
      let offset = 0;
      const entries = Object.entries(files);
      for (const [name, text] of entries) {
        const nameBuf = Buffer.from(name, 'utf8');
        const dataBuf = Buffer.from(text, 'utf8');
        const crc = crc32(dataBuf);
        const lfh = Buffer.alloc(30);
        lfh.writeUInt32LE(0x04034b50, 0);
        lfh.writeUInt16LE(20, 4);
        lfh.writeUInt16LE(0x0800, 6);
        lfh.writeUInt32LE(crc, 14);
        lfh.writeUInt32LE(dataBuf.length, 18);
        lfh.writeUInt32LE(dataBuf.length, 22);
        lfh.writeUInt16LE(nameBuf.length, 26);
        localParts.push(lfh, nameBuf, dataBuf);
        const cdh = Buffer.alloc(46);
        cdh.writeUInt32LE(0x02014b50, 0);
        cdh.writeUInt16LE(20, 4);
        cdh.writeUInt16LE(20, 6);
        cdh.writeUInt16LE(0x0800, 8);
        cdh.writeUInt32LE(crc, 16);
        cdh.writeUInt32LE(dataBuf.length, 20);
        cdh.writeUInt32LE(dataBuf.length, 24);
        cdh.writeUInt16LE(nameBuf.length, 28);
        cdh.writeUInt32LE(offset, 42);
        centralParts.push(cdh, nameBuf);
        offset += 30 + nameBuf.length + dataBuf.length;
      }
      const centralBuf = Buffer.concat(centralParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(centralBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...localParts, centralBuf, eocd]);
    };

    // M2-B4: Load REAL `official.split-scroll-sync` v1.0.1 plugin files when sibling repo exists
    // (with full v1.0.1 fallback copy for standalone GitHub Actions CI checkouts).
    const siblingPluginDir = path.resolve(
      ROOT_DIR,
      '..',
      'looma-official-plugins',
      'plugins',
      'official-split-scroll-sync',
    );
    const hasSiblingPlugin =
      fs.existsSync(path.join(siblingPluginDir, 'manifest.json')) &&
      fs.existsSync(path.join(siblingPluginDir, 'index.js')) &&
      fs.existsSync(path.join(siblingPluginDir, 'anchor-math.js'));

    const fallbackAnchorMathSrc = `
export function clamp(v, min, max) { return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : min; }
export function buildMonotonicAnchors({ getEditorLineMetrics, previewBlocks, totalLines, editorMaxScroll, previewMaxScroll }) {
  const safeEdMax = Math.max(0, editorMaxScroll || 0);
  const safePrMax = Math.max(0, previewMaxScroll || 0);
  if (safeEdMax <= 0.5 && safePrMax <= 0.5) return [{ editorY: 0, previewY: 0 }];
  if (safeEdMax <= 0.5 || safePrMax <= 0.5) return [{ editorY: 0, previewY: 0 }, { editorY: safeEdMax, previewY: safePrMax }];
  const raw = [];
  const EPS = 0.5;
  for (const b of previewBlocks || []) {
    const s = clamp(Math.round(b.startLine), 1, Math.max(1, totalLines || 1));
    const e = clamp(Math.round(b.endLine || s), s, Math.max(1, totalLines || 1));
    const sm = getEditorLineMetrics(s);
    if (!sm) continue;
    const et = Math.max(0, sm.top), pt = Math.max(0, b.top);
    if (et > EPS && et < safeEdMax - EPS && pt > EPS && pt < safePrMax - EPS) raw.push({ editorY: et, previewY: pt, isTop: true });
    if ((b.height || 0) >= 4) {
      const em = e === s ? sm : getEditorLineMetrics(e);
      if (em) {
        const eb = Math.max(et, em.top + Math.max(1, em.height)), pb = pt + b.height;
        if (eb > EPS && eb < safeEdMax - EPS && pb > EPS && pb < safePrMax - EPS) raw.push({ editorY: eb, previewY: pb, isTop: false });
      }
    }
  }
  raw.sort((a, b) => a.editorY - b.editorY || Number(b.isTop) - Number(a.isTop) || a.previewY - b.previewY);
  const working = [{ editorY: 0, previewY: 0, isTop: true }];
  for (const pt of raw) {
    const prev = working[working.length - 1];
    if (pt.editorY <= prev.editorY + EPS) {
      if (pt.isTop && !prev.isTop && working.length >= 2 && pt.previewY > working[working.length - 2].previewY + EPS) working[working.length - 1] = pt;
      continue;
    }
    if (pt.previewY <= prev.previewY + EPS) continue;
    working.push(pt);
  }
  const mono = working.map(({ editorY, previewY }) => ({ editorY, previewY }));
  mono.push({ editorY: safeEdMax, previewY: safePrMax });
  return mono;
}
function interp(val, anchors, fromK, toK) {
  if (!anchors.length) return 0;
  if (val <= anchors[0][fromK]) return anchors[0][toK];
  const last = anchors[anchors.length - 1];
  if (val >= last[fromK]) return last[toK];
  let lo = 0, hi = anchors.length - 1;
  while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (anchors[mid][fromK] <= val) lo = mid; else hi = mid; }
  const a = anchors[lo], b = anchors[hi], span = b[fromK] - a[fromK];
  return span <= 1e-6 ? a[toK] : a[toK] + clamp((val - a[fromK]) / span, 0, 1) * (b[toK] - a[toK]);
}
export const mapEditorToPreviewY = (y, a) => interp(y, a, 'editorY', 'previewY');
export const mapPreviewToEditorY = (y, a) => interp(y, a, 'previewY', 'editorY');
export const resolveClickedSourceLine = (s, e, f) => s + Math.round(clamp(f, 0, 1) * Math.max(0, e - s));
export const resolveOutlineJumpAction = ({ activeEditingPane, syncScrollEnabled }) => {
  if (activeEditingPane === 'editor') return { jumpEditor: true, jumpPreview: Boolean(syncScrollEnabled) };
  if (activeEditingPane === 'preview') return { jumpEditor: Boolean(syncScrollEnabled), jumpPreview: true };
  return { jumpEditor: true, jumpPreview: true };
};
`;

    const fallbackIndexSrc = `
import { buildMonotonicAnchors, mapEditorToPreviewY, mapPreviewToEditorY, resolveClickedSourceLine, resolveOutlineJumpAction } from './anchor-math.js';
const TOKEN = Object.freeze({ id: 'looma.editor.split-scroll' });
export function activate(ctx) {
  ctx.subscriptions.add(ctx.i18n.registerLocale({ locale: 'en-US', displayName: 'English', messages: {
    'cmd.splitScroll.toggleSync': 'Split Scroll: Toggle Sync Scroll On/Off',
    'settings.section.section.splitScrollSync': 'Split Scroll Sync & Locate',
  }}, ctx.manifest.id));
  const getSync = () => ctx.config.get('syncScrollEnabled', true) !== false;
  const getLocate = () => ctx.config.get('clickLocateWhenUnsynced', true) !== false;
  let lockOwner = null, lockUntil = 0, activeBridge = null, bridgeSubs = [], raf = 0, pDir = null, pTop = 0;
  const lock = (o, ms = 140) => { lockOwner = o; lockUntil = performance.now() + ms; };
  const blocked = (src) => lockOwner && performance.now() <= lockUntil && (lockOwner === 'both' || lockOwner !== src);
  const getAnchors = (b) => {
    const snap = b?.getSnapshot();
    if (!snap || snap.viewMode !== 'split') return null;
    return { snap, anchors: buildMonotonicAnchors({ getEditorLineMetrics: (l) => b.getEditorLineMetrics(l), previewBlocks: b.getPreviewBlockAnchors(), totalLines: snap.totalLines, editorMaxScroll: snap.editorMaxScroll, previewMaxScroll: snap.previewMaxScroll }) };
  };
  const schedule = (dir, top) => {
    pDir = dir; pTop = top;
    if (raf) return;
    raf = window.requestAnimationFrame(() => {
      raf = 0; const d = pDir, t = pTop; pDir = null;
      if (!d || !getSync() || !activeBridge || blocked(d)) return;
      const data = getAnchors(activeBridge); if (!data) return;
      if (d === 'editor') {
        const y = mapEditorToPreviewY(t, data.anchors);
        if (Math.abs(y - data.snap.previewScrollTop) >= 1) { lock('editor'); activeBridge.scrollPreviewToY(y, false); }
      } else {
        const y = mapPreviewToEditorY(t, data.anchors);
        if (Math.abs(y - data.snap.editorScrollTop) >= 1) { lock('preview'); activeBridge.scrollEditorToY(y, false); }
      }
    });
  };
  const unbind = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } while (bridgeSubs.length) bridgeSubs.pop().dispose(); activeBridge = null; };
  const bind = (b) => {
    if (b === activeBridge) return;
    unbind();
    if (!b) return;
    activeBridge = b;
    bridgeSubs.push(b.setBuiltinSyncSuppressed(true));
    bridgeSubs.push(b.onEditorScroll(({ scrollTop }) => { if (getSync() && !blocked('editor')) schedule('editor', scrollTop); }));
    bridgeSubs.push(b.onPreviewScroll(({ scrollTop }) => { if (getSync() && !blocked('preview')) schedule('preview', scrollTop); }));
    bridgeSubs.push(b.onEditorClick(({ line, fraction }) => {
      const s = b.getSnapshot(); if (!s || s.viewMode !== 'split' || getSync() || !getLocate()) return;
      lock('both', 300); b.scrollPreviewToLine(line, { align: 'center', smooth: false, highlight: true, fraction });
    }));
    bridgeSubs.push(b.onPreviewClick(({ line, endLine, fraction }) => {
      const s = b.getSnapshot(); if (!s || s.viewMode !== 'split' || getSync() || !getLocate()) return;
      lock('both', 300); b.scrollEditorToLine(resolveClickedSourceLine(line, endLine, fraction), { align: 'center', smooth: false, highlight: true, moveCursor: true, focus: true });
    }));
    bridgeSubs.push(b.onNavigateToLine((ev) => {
      const s = b.getSnapshot(); if (!s || s.viewMode !== 'split' || ev.source !== 'outline') return;
      ev.handled = true;
      const plan = resolveOutlineJumpAction({ activeEditingPane: ev.activeEditingPane, syncScrollEnabled: getSync() });
      lock('both', 300);
      if (plan.jumpEditor) b.scrollEditorToLine(ev.line, { align: 'center', smooth: false, highlight: true, moveCursor: true, focus: ev.activeEditingPane === 'editor' });
      if (plan.jumpPreview) b.scrollPreviewToLine(ev.line, { align: 'center', smooth: false, highlight: true });
    }));
  };
  bind(ctx.services.tryGet(TOKEN) ?? null);
  ctx.subscriptions.add(ctx.services.onDidChange(TOKEN, (n) => bind(n ?? null)));
  ctx.subscriptions.add({ dispose: unbind });
  ctx.subscriptions.add(ctx.commands.register({ id: 'splitScroll.toggleSync', title: '分屏滚动：切换同步滚动开/关', category: '视图', when: 'hasActiveDoc' }, () => ctx.config.set('syncScrollEnabled', !getSync()), ctx.manifest.id));
  ctx.subscriptions.add(ctx.settings.registerSection({ id: 'section.splitScrollSync', pluginId: ctx.manifest.id, title: '分屏同步滚动与定位', order: 24, fields: [] }));
  ctx.subscriptions.add(ctx.slots.register({
    id: 'official.split-scroll-sync.statusbar', slot: 'statusbar.right', pluginId: ctx.manifest.id, order: 15,
    render: () => ({
      key: 'official.split-scroll-sync.statusbar',
      __loomaMount(host) {
        const group = document.createElement('div');
        group.setAttribute('data-looma-split-sync-bar', 'true');
        const syncBtn = document.createElement('button');
        syncBtn.setAttribute('data-looma-split-sync-toggle', 'true');
        syncBtn.addEventListener('click', () => ctx.config.set('syncScrollEnabled', !getSync()));
        const locBtn = document.createElement('button');
        locBtn.setAttribute('data-looma-split-click-locate-toggle', 'true');
        locBtn.addEventListener('click', () => ctx.config.set('clickLocateWhenUnsynced', !getLocate()));
        group.appendChild(syncBtn); group.appendChild(locBtn); host.appendChild(group);
        let sig = '';
        const upd = () => {
          const split = ctx.documents.getActiveDocument()?.viewMode === 'split';
          const en = String(ctx.i18n.getLocale() || '').startsWith('en');
          const sOn = getSync(), lOn = getLocate();
          const nextSig = split ? '1|' + en + '|' + sOn + '|' + lOn : '0';
          if (nextSig === sig) return;
          sig = nextSig;
          group.style.display = split ? 'inline-flex' : 'none';
          if (!split) return;
          syncBtn.textContent = sOn ? (en ? 'Sync Scroll: ON' : '同步滚动: 开') : (en ? 'Sync Scroll: OFF' : '同步滚动: 关');
          locBtn.style.display = sOn ? 'none' : 'inline-flex';
          locBtn.textContent = lOn ? (en ? 'Click Locate: ON' : '点击定位: 开') : (en ? 'Click Locate: OFF' : '点击定位: 关');
        };
        upd();
        const subs = [ctx.documents.onDidChange(upd), ctx.config.onDidChange(upd), ctx.i18n.onDidChange(upd)];
        return () => subs.forEach((s) => s.dispose());
      },
    }),
  }));
}
`;

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-split-sync-e2e-'));
    const userData = path.join(tmp, 'user-data');
    const pluginZipPath = path.join(tmp, 'split-scroll-sync.zip');
    fs.writeFileSync(
      pluginZipPath,
      makeStoreZip(
        hasSiblingPlugin
          ? {
              'manifest.json': fs.readFileSync(
                path.join(siblingPluginDir, 'manifest.json'),
                'utf8',
              ),
              'anchor-math.js': fs.readFileSync(
                path.join(siblingPluginDir, 'anchor-math.js'),
                'utf8',
              ),
              'index.js': fs.readFileSync(path.join(siblingPluginDir, 'index.js'), 'utf8'),
              'styles.css': fs.readFileSync(path.join(siblingPluginDir, 'styles.css'), 'utf8'),
            }
          : {
              'manifest.json': JSON.stringify({
                id: 'official.split-scroll-sync',
                name: '分屏精准同步滚动与定位',
                version: '1.0.1',
                apiVersion: '^1.0.0',
                main: 'index.js',
                capabilities: ['ui.slot', 'style.tokens'],
              }),
              'anchor-math.js': fallbackAnchorMathSrc,
              'index.js': fallbackIndexSrc,
            },
      ),
    );

    // Tall 480px SVG image (1 line in editor vs 480px tall in preview -> destroys naive percentage sync!)
    const tallSvgDataUrl =
      'data:image/svg+xml;utf8,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="480"><rect width="320" height="480" fill="#5E6AD2"/></svg>',
      );

    const longMdLines: string[] = [
      '---',
      'title: Split Scroll Sync Precision Test',
      '---',
      '',
      '# Section 1 Intro',
      '',
      'Intro paragraph line A.',
      '',
      '## Section 2 Tall Diagram',
      '',
      `![TallDiagram](${tallSvgDataUrl})`,
      '',
      '## Section 3 Data Table',
      '',
      '| Key | Value |',
      '| --- | :---: |',
      '| R1 | Alpha |',
      '| R2 | Beta |',
      '| R3 | Gamma |',
      '| R4 | Delta |',
      '',
      '## Section 4 Strict Alignment Checkpoint',
      '',
      ...Array.from({ length: 14 }, (_, i) => `Section 4 filler paragraph ${i + 1}.\n`),
      '## Section 5 Code & Links',
      '',
      '```ts',
      'export function hello() {',
      '  return "looma";',
      '}',
      '```',
      '',
      'Visit [Example](https://example.com) safely.',
      '',
      ...Array.from({ length: 12 }, (_, i) => `- List item ${i + 1}`),
      '',
      '## Section 6 Reverse Sync Checkpoint',
      '',
      ...Array.from({ length: 16 }, (_, i) => `Section 6 filler paragraph ${i + 1}.\n`),
      '## Section 7 Final Target',
      '',
      ...Array.from({ length: 18 }, (_, i) => `Final section filler paragraph ${i + 1}.\n`),
    ];
    const longMd = longMdLines.join('\n');

    let app: ElectronApplication | undefined;
    try {
      app = await electron.launch({
        args: buildElectronArgs(),
        env: buildCleanElectronEnv(userData),
      });
      const page = await app.firstWindow();
      await page.waitForSelector('[data-looma-shell="default"]', { timeout: 20_000 });
      await page.waitForFunction(
        () => Boolean((window as unknown as { __loomaKernel?: unknown }).__loomaKernel),
        undefined,
        { timeout: 15_000 },
      );

      // Install real split-scroll-sync plugin via 2-step local ZIP consent & open long doc in Split View
      await page.evaluate(async (zipPath) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.commands.execute('marketplace.installLocalZip', zipPath);
      }, pluginZipPath);
      await expect(
        page.locator('[data-looma-market-consent="official.split-scroll-sync"]'),
      ).toBeVisible();
      await page.locator('[data-looma-market-confirm-install="true"]').click();
      await page.waitForFunction(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              plugins: { getPluginInfo: (id: string) => { status: string } | undefined };
            };
          }
        ).__loomaKernel;
        return k.plugins.getPluginInfo('official.split-scroll-sync')?.status === 'active';
      });
      // Close Plugin Manager modal cleanly via ModalHost
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: { tryGet: (t: { id: string }) => { close: () => void } | undefined };
            };
          }
        ).__loomaKernel;
        k.services.tryGet({ id: 'looma.ui.modal-host' })?.close();
      });

      const secLines = await page.evaluate((md) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              configStore: {
                forPlugin: (id: string) => { set: (key: string, val: unknown) => void };
              };
              documents: {
                openDocument: (i: {
                  filePath: null;
                  name: string;
                  content: string;
                  activate: true;
                }) => { id: string };
                updateViewState: (id: string, p: { viewMode: 'split' }) => void;
              };
              layout: { updateRegion: (id: string, p: { visible: boolean }) => void };
            };
          }
        ).__loomaKernel;
        // Disable smooth animation during deterministic scroll position assertions
        k.configStore.forPlugin('official.split-scroll-sync').set('smoothLocate', false);
        k.layout.updateRegion('sidebar', { visible: true });
        const doc = k.documents.openDocument({
          filePath: null,
          name: 'split-sync-test.md',
          content: md,
          activate: true,
        });
        k.documents.updateViewState(doc.id, { viewMode: 'split' });
        const arr = md.split('\n');
        const findLine = (needle: string): number => arr.findIndex((l) => l.includes(needle)) + 1;
        return {
          sec1: findLine('# Section 1 Intro'),
          sec4: findLine('## Section 4 Strict Alignment Checkpoint'),
          sec5: findLine('## Section 5 Code & Links'),
          sec6: findLine('## Section 6 Reverse Sync Checkpoint'),
          sec7: findLine('## Section 7 Final Target'),
        };
      }, longMd);

      await expect(page.locator('[data-looma-split-sync-toggle="true"]')).toHaveText(
        '同步滚动: 开',
      );
      // Wait for tall SVG image to decode completely in preview
      await page.waitForFunction(
        () => {
          const img = document.querySelector<HTMLImageElement>(
            '[data-looma-preview-pane="true"] img[alt="TallDiagram"]',
          );
          return Boolean(img && img.complete && img.getBoundingClientRect().height >= 400);
        },
        undefined,
        { timeout: 10_000 },
      );

      // A. Verify full block-level [data-looma-line] tagging across headings, p, tr, li, pre, frontmatter
      const blockTags = await page.evaluate(() => {
        const art = document.querySelector('[data-looma-preview-pane="true"] article')!;
        return {
          fm: art.querySelectorAll('aside[data-looma-frontmatter][data-looma-line]').length,
          p: art.querySelectorAll('p[data-looma-line]').length,
          tr: art.querySelectorAll('tr[data-looma-line]').length,
          li: art.querySelectorAll('li[data-looma-line]').length,
          pre: art.querySelectorAll('pre[data-looma-line]').length,
        };
      });
      expect(blockTags.fm).toBe(1);
      expect(blockTags.p).toBeGreaterThan(10);
      expect(blockTags.tr).toBe(5); // header + 4 rows
      expect(blockTags.li).toBe(12);
      expect(blockTags.pre).toBe(1);

      // B1. Sync ON (Left -> Right): scroll left to Section 4 (AFTER 480px tall image!)
      // Right preview's Section 4 heading MUST align within <= 24px of preview viewport top!
      const fwdAlignDelta = await page.evaluate(async (line4) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                get: (t: { id: string }) => {
                  getEditorLineMetrics: (l: number) => { top: number; height: number } | null;
                  scrollEditorToY: (y: number, smooth?: boolean) => void;
                };
              };
            };
          }
        ).__loomaKernel;
        const bridge = k.services.get({ id: 'looma.editor.split-scroll' });
        const m = bridge.getEditorLineMetrics(line4)!;
        bridge.scrollEditorToY(m.top, false);
        await new Promise((r) => setTimeout(r, 220));
        const scroller = document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!;
        const h2 = scroller.querySelector<HTMLElement>(`[data-looma-line="${line4}"]`)!;
        return Math.abs(h2.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
      }, secLines.sec4);
      expect(fwdAlignDelta).toBeLessThanOrEqual(24);

      // B2. Sync ON (Right -> Left): scroll right to Section 6 heading -> left editor Section 6 aligns!
      const revAlignDelta = await page.evaluate(async (line6) => {
        await new Promise((r) => setTimeout(r, 200)); // clear direction lock
        const scroller = document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!;
        const h2 = scroller.querySelector<HTMLElement>(`[data-looma-line="${line6}"]`)!;
        const targetPrTop =
          h2.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop;
        scroller.scrollTop = targetPrTop;
        await new Promise((r) => setTimeout(r, 240));
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                get: (t: { id: string }) => {
                  getEditorLineMetrics: (l: number) => { top: number } | null;
                  getSnapshot: () => { editorScrollTop: number } | null;
                };
              };
            };
          }
        ).__loomaKernel;
        const bridge = k.services.get({ id: 'looma.editor.split-scroll' });
        const m = bridge.getEditorLineMetrics(line6)!;
        const edTop = bridge.getSnapshot()!.editorScrollTop;
        return Math.abs(edTop - m.top);
      }, secLines.sec6);
      expect(revAlignDelta).toBeLessThanOrEqual(30);

      // C. Turn Sync Scroll OFF (Click-Locate stays ON by default!)
      await page.locator('[data-looma-split-sync-toggle="true"]').click();
      await expect(page.locator('[data-looma-split-sync-toggle="true"]')).toHaveText(
        '同步滚动: 关',
      );
      await expect(page.locator('[data-looma-split-click-locate-toggle="true"]')).toHaveText(
        '点击定位: 开',
      );

      // Scroll Left to 0 -> Right MUST NOT move!
      const rightUnmoved = await page.evaluate(async () => {
        const scroller = document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!;
        const before = scroller.scrollTop;
        const cmScroller = document.querySelector<HTMLElement>('.cm-scroller')!;
        cmScroller.scrollTop = 0;
        await new Promise((r) => setTimeout(r, 150));
        return { before, after: scroller.scrollTop };
      });
      expect(rightUnmoved.before).toBeGreaterThan(200);
      expect(Math.abs(rightUnmoved.after - rightUnmoved.before)).toBeLessThanOrEqual(2);

      // Click Left line 5 (# Section 1 Intro) -> Right MUST jump back to top & flash highlight!
      await page.locator('.cm-content .cm-line', { hasText: 'Section 1 Intro' }).click();
      await page.waitForFunction(
        () => {
          const scroller = document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]');
          return Boolean(scroller && scroller.scrollTop < 120);
        },
        undefined,
        { timeout: 5_000 },
      );
      await expect(
        page.locator('[data-looma-preview-pane="true"] .looma-locate-flash'),
      ).toHaveCount(1);

      // Click Right heading Section 7 -> Left MUST jump down to Section 7 & flash CM6 line!
      await page
        .locator('[data-looma-preview-pane="true"] h2', { hasText: 'Section 7 Final Target' })
        .click();
      await page.waitForFunction(
        () => {
          const cmScroller = document.querySelector<HTMLElement>('.cm-scroller');
          return Boolean(cmScroller && cmScroller.scrollTop > 400);
        },
        undefined,
        { timeout: 5_000 },
      );
      await expect(page.locator('.cm-looma-locate-flash')).toHaveCount(1);

      // Clicking code copy button in preview MUST NOT jump editor
      const copyNoJump = await page.evaluate(async () => {
        const cmScroller = document.querySelector<HTMLElement>('.cm-scroller')!;
        cmScroller.scrollTop = 0;
        await new Promise((r) => setTimeout(r, 80));
        const btn = document.querySelector<HTMLButtonElement>('[data-looma-code-copy="true"]')!;
        btn.click();
        await new Promise((r) => setTimeout(r, 120));
        return cmScroller.scrollTop;
      });
      expect(copyNoJump).toBeLessThan(20);

      // D. Turn Click-Locate OFF -> clicking either side MUST NOT jump the opposite side!
      await page.locator('[data-looma-split-click-locate-toggle="true"]').click();
      await expect(page.locator('[data-looma-split-click-locate-toggle="true"]')).toHaveText(
        '点击定位: 关',
      );
      await page.evaluate(() => {
        const scroller = document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!;
        scroller.scrollTop = scroller.scrollHeight;
        document.querySelector<HTMLElement>('.cm-scroller')!.scrollTop = 0;
      });
      await page.locator('.cm-content .cm-line', { hasText: 'Section 1 Intro' }).click();
      await page.waitForTimeout(150);
      const rightStayedBottom = await page.evaluate(
        () => document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!.scrollTop,
      );
      expect(rightStayedBottom).toBeGreaterThan(500);

      // E. M2-B4 Smart Outline Routing via REAL Sidebar Outline DOM Button Clicks (all 3 states with Sync OFF!)
      await expect(page.locator('[data-looma-sidebar-outline="true"]')).toBeVisible();

      // E1: activeEditingPane = 'editor' -> real Outline click MUST jump ONLY left editor!
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                get: (t: { id: string }) => {
                  reportEditingPane: (p: 'editor' | 'preview' | null) => void;
                };
              };
            };
          }
        ).__loomaKernel;
        document.querySelector<HTMLElement>('.cm-scroller')!.scrollTop = 0;
        document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!.scrollTop = 0;
        k.services.get({ id: 'looma.editor.split-scroll' }).reportEditingPane('editor');
      });
      await page
        .locator(
          `[data-looma-sidebar-outline="true"] button[data-looma-outline-line="${secLines.sec7}"]`,
        )
        .click();
      await page.waitForTimeout(160);
      const e1 = await page.evaluate(() => ({
        ed: document.querySelector<HTMLElement>('.cm-scroller')!.scrollTop,
        pr: document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!.scrollTop,
      }));
      expect(e1.ed).toBeGreaterThan(400);
      expect(e1.pr).toBeLessThan(20);

      // E2: activeEditingPane = 'preview' -> real Outline click MUST jump ONLY right preview!
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                get: (t: { id: string }) => {
                  reportEditingPane: (p: 'editor' | 'preview' | null) => void;
                };
              };
            };
          }
        ).__loomaKernel;
        document.querySelector<HTMLElement>('.cm-scroller')!.scrollTop = 0;
        document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!.scrollTop = 0;
        k.services.get({ id: 'looma.editor.split-scroll' }).reportEditingPane('preview');
      });
      await page
        .locator(
          `[data-looma-sidebar-outline="true"] button[data-looma-outline-line="${secLines.sec6}"]`,
        )
        .click();
      await page.waitForTimeout(160);
      const e2 = await page.evaluate(() => ({
        ed: document.querySelector<HTMLElement>('.cm-scroller')!.scrollTop,
        pr: document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!.scrollTop,
      }));
      expect(e2.ed).toBeLessThan(20);
      expect(e2.pr).toBeGreaterThan(400);

      // E3: activeEditingPane = null -> real Outline click MUST jump BOTH sides!
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                get: (t: { id: string }) => {
                  reportEditingPane: (p: 'editor' | 'preview' | null) => void;
                };
              };
            };
          }
        ).__loomaKernel;
        document.querySelector<HTMLElement>('.cm-scroller')!.scrollTop = 0;
        document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!.scrollTop = 0;
        k.services.get({ id: 'looma.editor.split-scroll' }).reportEditingPane(null);
      });
      await page
        .locator(
          `[data-looma-sidebar-outline="true"] button[data-looma-outline-line="${secLines.sec5}"]`,
        )
        .click();
      await page.waitForTimeout(160);
      const e3 = await page.evaluate(() => ({
        ed: document.querySelector<HTMLElement>('.cm-scroller')!.scrollTop,
        pr: document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!.scrollTop,
      }));
      expect(e3.ed).toBeGreaterThan(200);
      expect(e3.pr).toBeGreaterThan(400);

      // G. M2-B3 Part 1: Live -> Split mode switch preserves activeEditingPane = 'editor' when CM6 has focus!
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('view.mode.live');
      });
      await page.locator('.cm-content').click();
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('view.mode.split');
      });
      await page.waitForTimeout(100);
      const preservedPane = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                get: (t: { id: string }) => { getActiveEditingPane: () => string | null };
              };
            };
          }
        ).__loomaKernel;
        return k.services.get({ id: 'looma.editor.split-scroll' }).getActiveEditingPane();
      });
      expect(preservedPane).toBe('editor');

      // H. M2-E1: Zero statusbar DOM mutations while typing 5 characters in Split View!
      await page.evaluate(() => {
        const bar = document.querySelector('[data-looma-split-sync-bar="true"]')!;
        const w = window as unknown as {
          __splitBarMutations?: number;
          __splitBarObs?: MutationObserver;
        };
        w.__splitBarMutations = 0;
        const obs = new MutationObserver((records) => {
          w.__splitBarMutations = (w.__splitBarMutations ?? 0) + records.length;
        });
        obs.observe(bar, { childList: true, subtree: true, characterData: true, attributes: true });
        w.__splitBarObs = obs;
      });
      await page.locator('.cm-content').click();
      await page.keyboard.type('hello');
      await page.waitForTimeout(120);
      const typingMutations = await page.evaluate(() => {
        const w = window as unknown as {
          __splitBarMutations?: number;
          __splitBarObs?: MutationObserver;
        };
        w.__splitBarObs?.disconnect();
        return w.__splitBarMutations ?? -1;
      });
      expect(typingMutations).toBe(0);

      // I. M2-B3 Part 2: Reloading `builtin.editor-cm6` automatically rebinds `official.split-scroll-sync`!
      await page.locator('[data-looma-split-sync-toggle="true"]').click(); // Turn Sync back ON
      await expect(page.locator('[data-looma-split-sync-toggle="true"]')).toHaveText(
        '同步滚动: 开',
      );
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              plugins: {
                deactivate: (id: string) => Promise<void>;
                activate: (id: string) => Promise<boolean>;
              };
            };
          }
        ).__loomaKernel;
        await k.plugins.deactivate('builtin.editor-cm6');
        await k.plugins.activate('builtin.editor-cm6');
      });
      await page.waitForSelector('[data-looma-preview-pane="true"] article', { timeout: 10_000 });
      await page.waitForTimeout(200);
      const postReloadDelta = await page.evaluate(async (line4) => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                get: (t: { id: string }) => {
                  getEditorLineMetrics: (l: number) => { top: number } | null;
                  scrollEditorToY: (y: number, smooth?: boolean) => void;
                };
              };
            };
          }
        ).__loomaKernel;
        const bridge = k.services.get({ id: 'looma.editor.split-scroll' });
        const m = bridge.getEditorLineMetrics(line4)!;
        bridge.scrollEditorToY(m.top, false);
        await new Promise((r) => setTimeout(r, 240));
        const scroller = document.querySelector<HTMLElement>('[data-looma-preview-pane="true"]')!;
        const h2 = scroller.querySelector<HTMLElement>(`[data-looma-line="${line4}"]`)!;
        return Math.abs(h2.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
      }, secLines.sec4);
      expect(postReloadDelta).toBeLessThanOrEqual(28);

      // J. M2-E1: English mode translates statusbar, Command Palette & Settings Center section!
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.commands.execute('i18n.setLocale', 'en-US');
      });
      await expect(page.locator('[data-looma-split-sync-toggle="true"]')).toHaveText(
        'Sync Scroll: ON',
      );
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('palette.openCommands');
      });
      await page.locator('[data-looma-palette="commands"] input').fill('Split Scroll');
      await expect(page.locator('[data-looma-palette="commands"]')).toContainText(
        'Split Scroll: Toggle Sync Scroll On/Off',
      );
      await page.keyboard.press('Escape');
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('settings.open');
      });
      await expect(page.locator('[data-looma-settings="true"]')).toContainText(
        'Split Scroll Sync & Locate',
      );
      await page.keyboard.press('Escape');
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.commands.execute('i18n.setLocale', 'zh-CN');
      });

      // F. Future Preview-Side Live Editing Foundation (`IPreviewPaneProvider`)
      const previewProviderOk = await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                register: (
                  t: { id: string },
                  impl: unknown,
                  opts: { pluginId: string; priority: number },
                ) => {
                  dispose: () => void;
                };
                get: (t: { id: string }) => { getActiveEditingPane: () => string | null };
              };
            };
          }
        ).__loomaKernel;
        const sub = k.services.register(
          { id: 'looma.editor.preview-pane' },
          {
            id: 'test.wysiwyg.preview',
            pluginId: 'test.wysiwyg',
            displayName: 'Test WYSIWYG Preview',
            supportsLiveEditing: true,
            mount(mCtx: {
              container: HTMLElement;
              onEditingFocusChange: (editing: boolean) => void;
            }) {
              const div = document.createElement('div');
              div.textContent = 'WYSIWYG_LIVE_PREVIEW_MOUNTED';
              div.setAttribute('data-test-wysiwyg', 'true');
              mCtx.container.appendChild(div);
              mCtx.onEditingFocusChange(true);
              return {
                dispose: () => {
                  div.remove();
                },
              };
            },
          },
          { pluginId: 'test.wysiwyg', priority: 50 },
        );
        await new Promise((r) => setTimeout(r, 120));
        const mounted = Boolean(document.querySelector('[data-test-wysiwyg="true"]'));
        const activePane = k.services
          .get({ id: 'looma.editor.split-scroll' })
          .getActiveEditingPane();
        sub.dispose();
        await new Promise((r) => setTimeout(r, 120));
        const restored = Boolean(document.querySelector('[data-looma-preview-pane="true"]'));
        return { mounted, activePane, restored };
      });
      expect(previewProviderOk).toEqual({ mounted: true, activePane: 'preview', restored: true });

      // Close dirty test document before Electron shutdown so unsaved-changes dialog won't block app.close()
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: {
                listDocuments: () => Array<{ id: string }>;
                closeDocument: (id: string) => void;
              };
            };
          }
        ).__loomaKernel;
        for (const d of k.documents.listDocuments()) {
          k.documents.closeDocument(d.id);
        }
      });
    } finally {
      if (app) await app.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('V1.1.1 Review Fixes E2E: P0 SafeMode & Dirty F5, P1 UX flows, i18n, Frontmatter, Living Preview & External SVG guard', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'looma-v111-fixes-e2e-'));
    const userData = path.join(tmp, 'user-data');
    const wsRoot = path.join(tmp, 'workspace');
    const docsDir = path.join(wsRoot, 'docs');
    const notesDir = path.join(wsRoot, 'notes');
    fs.mkdirSync(docsDir, { recursive: true });
    fs.mkdirSync(notesDir, { recursive: true });

    const archPath = path.join(docsDir, 'architecture.md');
    const dailyPath = path.join(notesDir, 'daily.md');
    const externalSvgPath = path.join(docsDir, 'diagram.draw.svg');

    fs.writeFileSync(dailyPath, '# Daily Note\n\nCross-directory link target reached!\n', 'utf8');
    fs.writeFileSync(
      externalSvgPath,
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60" width="120" height="60"><rect width="120" height="60" fill="#5E6AD2"/><text x="12" y="36" fill="#FFFFFF">EXT_SVG</text></svg>',
      'utf8',
    );
    fs.writeFileSync(
      archPath,
      [
        '---',
        'title: Architecture Spec',
        'author: Looma',
        '---',
        '',
        '# Architecture',
        '',
        'Jump to [Daily Note](../notes/daily.md).',
        '',
        'Status: [status:DOING] and [btn:Toggle|cmd:view.toggleSidebar]',
        '',
        ':::actions',
        '- 切换侧栏 | cmd:view.toggleSidebar',
        ':::',
        '',
        '![External Diagram](./diagram.draw.svg)',
        '',
        'FindTargetWord line here.',
        '',
      ].join('\n'),
      'utf8',
    );

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    let app: ElectronApplication | undefined;
    try {
      app = await electron.launch({
        args: buildElectronArgs(),
        env: buildCleanElectronEnv(userData),
      });
      const page = await app.firstWindow();
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text());
      });
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.waitForSelector('[data-looma-shell="default"]', { timeout: 20_000 });
      await page.waitForFunction(
        () => Boolean((window as unknown as { __loomaKernel?: unknown }).__loomaKernel),
        undefined,
        { timeout: 15_000 },
      );

      // --- P0-1: Safe Mode RAII round-trip restores EVERY active plugin ---
      const safeModeResult = await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              plugins: {
                listPlugins: () => Array<{ status: string; manifest: { id: string } }>;
                setSafeMode: (v: boolean) => Promise<void>;
              };
            };
          }
        ).__loomaKernel;
        const activeIds = () =>
          k.plugins
            .listPlugins()
            .filter((p) => p.status === 'active')
            .map((p) => p.manifest.id)
            .sort();
        const before = activeIds();
        await k.plugins.setSafeMode(true);
        const during = activeIds();
        await k.plugins.setSafeMode(false);
        const after = activeIds();
        return { before, during, after };
      });
      expect(safeModeResult.during.length).toBeLessThan(safeModeResult.before.length);
      expect(safeModeResult.after).toEqual(safeModeResult.before);

      // Open workspace & architecture.md
      await page.evaluate(
        async ({ dir, file }) => {
          const k = (
            window as unknown as {
              __loomaKernel: {
                commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
              };
            }
          ).__loomaKernel;
          await k.commands.execute('workspace.openFolder', dir);
          await k.commands.execute('file.openPath', file);
        },
        { dir: wsRoot, file: archPath },
      );
      await expect(page.locator('[data-looma-editor="cm6"]')).toBeVisible();

      // --- P2-2: YAML Frontmatter must have normal weight (400), NOT bold (700) in Live, Split Left, AND Source ---
      for (const mode of ['live', 'split', 'source'] as const) {
        await page.evaluate(async (m) => {
          const k = (
            window as unknown as {
              __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
            }
          ).__loomaKernel;
          await k.commands.execute(`view.mode.${m}`);
        }, mode);
        const fmWeight = await page.evaluate(() => {
          const fmLine = document.querySelector('.cm-lp-frontmatter');
          return fmLine ? Number(getComputedStyle(fmLine).fontWeight) : -1;
        });
        expect(fmWeight).toBe(400);
      }
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('view.mode.live');
      });

      // --- P2-6: External non-Looma .draw.svg renders read-only preview (never 0 elements) ---
      await expect(page.locator('[data-looma-sketch-readonly="true"]')).toBeVisible();

      // --- P0-2: F5 reload on dirty doc opens confirmation modal; Cancel keeps edits, Confirm reloads ---
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type('\nUNSAVED_SENTINEL_LINE');
      const dirtyBeforeF5 = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: {
                getActiveDocument: () => { dirty: boolean; content: string } | undefined;
              };
            };
          }
        ).__loomaKernel;
        return k.documents.getActiveDocument();
      });
      expect(dirtyBeforeF5?.dirty).toBe(true);
      expect(dirtyBeforeF5?.content).toContain('UNSAVED_SENTINEL_LINE');

      await page.keyboard.press('F5');
      await expect(page.locator('[data-looma-reload-dialog="true"]')).toBeVisible();
      await page.locator('[data-looma-reload-cancel="true"]').click();
      await expect(page.locator('[data-looma-reload-dialog="true"]')).toHaveCount(0);

      const contentAfterCancel = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: { getActiveDocument: () => { content: string } | undefined };
            };
          }
        ).__loomaKernel;
        return k.documents.getActiveDocument()?.content ?? '';
      });
      expect(contentAfterCancel).toContain('UNSAVED_SENTINEL_LINE');

      // Confirm reload -> restores disk content cleanly
      await page.keyboard.press('F5');
      await expect(page.locator('[data-looma-reload-dialog="true"]')).toBeVisible();
      await page.locator('[data-looma-reload-confirm="true"]').click();
      await expect(page.locator('[data-looma-reload-dialog="true"]')).toHaveCount(0);
      const contentAfterConfirm = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: {
                getActiveDocument: () => { dirty: boolean; content: string } | undefined;
              };
            };
          }
        ).__loomaKernel;
        return k.documents.getActiveDocument();
      });
      expect(contentAfterConfirm?.dirty).toBe(false);
      expect(contentAfterConfirm?.content).not.toContain('UNSAVED_SENTINEL_LINE');

      // --- P1-10: Find bar prefills selection & Esc returns focus back to CM6 editor ---
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: {
                getActiveDocument: () => { id: string; content: string } | undefined;
                updateViewState: (
                  id: string,
                  patch: { selectionAnchor: number; selectionHead: number; cursorOffset: number },
                ) => void;
              };
            };
          }
        ).__loomaKernel;
        const d = k.documents.getActiveDocument()!;
        const idx = d.content.indexOf('FindTargetWord');
        k.documents.updateViewState(d.id, {
          selectionAnchor: idx,
          selectionHead: idx + 'FindTargetWord'.length,
          cursorOffset: idx + 'FindTargetWord'.length,
        });
      });
      await page.keyboard.press('Control+f');
      const findBar = page.locator('[data-looma-find-bar="true"]');
      await expect(findBar).toBeVisible();
      await expect(findBar.locator('input').first()).toHaveValue('FindTargetWord');

      // P1-10 layered Escape: when BOTH Find bar and Slash menu are open, 1st Esc closes ONLY Slash menu, 2nd Esc closes Find bar!
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type('\n/h1');
      await expect(page.locator('[data-looma-slash-menu="true"]')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-looma-slash-menu="true"]')).toHaveCount(0);
      await expect(findBar).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(findBar).toHaveCount(0);
      const focusedBackInEditor = await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[data-looma-editor="cm6"]')),
      );
      expect(focusedBackInEditor).toBe(true);
      // Reload clean after typing `/h1`
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.commands.execute('file.reload', undefined, { force: true });
      });

      // --- P1-1, P1-2, P1-3, P2-4: Settings defaults to Appearance, typing `2` then `0` -> `20`,
      //     right-click Paste on number input throws 0 errors, and Ctrl+F is shielded while modal open ---
      await page.keyboard.press('Control+,');
      const settingsModal = page.locator('[data-looma-settings="true"]');
      await expect(settingsModal).toBeVisible();
      // P2-4: Default landing section is Appearance (3-mode switcher present immediately!)
      await expect(settingsModal.locator('[data-looma-settings-mode="dark"]')).toBeVisible();

      // P1-3: Pressing Ctrl+F while Settings modal is open MUST NOT open Find bar behind modal
      await page.keyboard.press('Control+f');
      await expect(page.locator('[data-looma-find-bar="true"]')).toHaveCount(0);

      // P1-1: Type `2` then `0` into editor font size number input -> stays `2` then commits `20`!
      const fontInput = settingsModal.locator('input[type="number"]').first();
      await fontInput.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('2');
      await expect(fontInput).toHaveValue('2');
      await page.keyboard.type('0');
      await expect(fontInput).toHaveValue('20');
      await fontInput.press('Enter');
      const fontAfterType = await page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue('--looma-font-size-editor')
          .trim(),
      );
      expect(fontAfterType).toBe('20px');

      // P1-1 Esc rollback inside DraftNumberInput: typing `25` then Esc reverts to `20` WITHOUT closing Settings!
      await fontInput.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('25');
      await expect(fontInput).toHaveValue('25');
      await page.keyboard.press('Escape');
      await expect(settingsModal).toBeVisible();
      await expect(fontInput).toHaveValue('20');
      const fontAfterEscRollback = await page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue('--looma-font-size-editor')
          .trim(),
      );
      expect(fontAfterEscRollback).toBe('20px');

      // P1-2: Right-click number input -> Paste valid number must succeed with ZERO errors
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              services: {
                get: (t: { id: string }) => { writeClipboardText: (s: string) => Promise<void> };
              };
            };
          }
        ).__loomaKernel;
        await k.services.get({ id: 'looma.desktop.host' }).writeClipboardText('18');
      });
      await fontInput.click({ button: 'right' });
      await expect(page.locator('[data-looma-context-menu="input"]')).toBeVisible();
      await page.locator('[data-looma-context-item="shell.input.paste"]').click();
      await expect(fontInput).toHaveValue('18');

      // Close Settings: 1st Esc exits focused number input (already blurred or rolls back if focused), 2nd Esc closes Settings
      await fontInput.blur();
      await page.keyboard.press('Escape');
      await expect(settingsModal).toHaveCount(0);

      // --- P1-7: Command Palette hides internal dead commands & formats shortcuts in Title-Case ---
      await page.keyboard.press('Control+Shift+P');
      const palette = page.locator('[data-looma-palette="commands"]');
      await expect(palette).toBeVisible();
      const paletteIds = await palette.innerText();
      expect(paletteIds).not.toContain('file.openPath');
      expect(paletteIds).not.toContain('file.openFromDeepLink');
      expect(paletteIds).not.toContain('editor.setSearchHighlights');
      expect(paletteIds).not.toContain('theme.setPalette');
      expect(paletteIds).toContain('Ctrl+S');
      await page.keyboard.press('Escape');

      // --- P1-8: Keybindings lists unbound commands (fmt.task) & rejects bare single letter ---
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
      await kbModal.locator('input').first().fill('任务列表');
      await expect(kbModal).toContainText('任务列表');
      await kbModal.locator('button', { hasText: '录制' }).first().click();
      await page.keyboard.press('a');
      // Bare single letter `a` must be rejected (recording input stays active or binding stays empty)
      const taskComboAfterBareA = await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: { keybindings: { getEffectiveCombo: (id: string) => string } };
          }
        ).__loomaKernel;
        return k.keybindings.getEffectiveCombo('fmt.task');
      });
      expect(taskComboAfterBareA).toBe('');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');

      // --- P1-5, P1-4, P2-5: Pure Reading mode blocks replace, renders living pills, and opens cross-subdir link ---
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: { commands: { execute: (id: string) => Promise<unknown> } };
          }
        ).__loomaKernel;
        await k.commands.execute('view.mode.reading');
      });
      const previewPane = page.locator('[data-looma-preview-pane="true"]');
      await expect(previewPane).toBeVisible();
      // P2-5: Living doc status pill & action bar render in Reading mode
      await expect(previewPane.locator('[data-looma-status-pill="DOING"]')).toBeVisible();
      await expect(previewPane.locator('[data-looma-actions-preview="true"]')).toBeVisible();

      // P1-5: Ctrl+H in Reading mode must NOT open replace controls
      await page.keyboard.press('Control+h');
      await expect(page.locator('[data-looma-replace-controls="true"]')).toHaveCount(0);

      // P1-4: Cross-subdir relative link `../notes/daily.md` opens daily.md!
      await previewPane.locator('a', { hasText: 'Daily Note' }).click();
      await page.waitForFunction(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: { getActiveDocument: () => { name: string } | undefined };
            };
          }
        ).__loomaKernel;
        return k.documents.getActiveDocument()?.name === 'daily.md';
      });

      // --- P1-6: Auto-save saves cleanly WITHOUT popping a success toast ---
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              configStore: {
                forPlugin: (id: string) => { set: (k: string, v: unknown) => void };
              };
              documents: {
                getActiveDocument: () => { id: string; content: string } | undefined;
                applyTransaction: (tx: {
                  docId: string;
                  changes: Array<{ from: number; to: number; insert: string }>;
                  origin: string;
                }) => void;
              };
            };
          }
        ).__loomaKernel;
        k.configStore.forPlugin('builtin.session-guard').set('autoSave', true);
        const d = k.documents.getActiveDocument()!;
        k.documents.applyTransaction({
          docId: d.id,
          changes: [
            { from: d.content.length, to: d.content.length, insert: '\nAutoSavedSilently' },
          ],
          origin: 'test',
        });
      });
      await page.waitForFunction(
        () => {
          const k = (
            window as unknown as {
              __loomaKernel: {
                documents: { getActiveDocument: () => { dirty: boolean } | undefined };
              };
            }
          ).__loomaKernel;
          return k.documents.getActiveDocument()?.dirty === false;
        },
        undefined,
        { timeout: 6_000 },
      );
      const savedToastCount = await page
        .locator('[data-looma-toast="success"]', { hasText: '已保存' })
        .count();
      expect(savedToastCount).toBe(0);

      // --- P1-11: English locale translates Settings select options, customCss placeholder, theme toggle title & toasts ---
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        await k.commands.execute('i18n.setLocale', 'en-US');
        await k.commands.execute('view.zoomReset');
        await k.commands.execute('theme.cycleMode');
        await k.commands.execute('settings.open');
      });
      const enSettings = page.locator('[data-looma-settings="true"]');
      await expect(enSettings).toBeVisible();
      const customCssPlaceholder = await enSettings
        .locator('textarea')
        .last()
        .getAttribute('placeholder');
      expect(customCssPlaceholder).toContain('Example');
      expect(customCssPlaceholder).not.toMatch(/[\u4e00-\u9fa5]/);
      const themeToggleTitle = await page
        .locator('[data-looma-slot="titlebar.right"] button[title]')
        .first()
        .getAttribute('title');
      expect(themeToggleTitle ?? '').not.toMatch(/[\u4e00-\u9fa5]/);
      const allToastTexts = await page.locator('[data-looma-toast]').allInnerTexts();
      const newEnToasts = allToastTexts.slice(-3);
      expect(newEnToasts.length).toBeGreaterThanOrEqual(2);
      expect(newEnToasts.join(' ')).toContain('Editor font size reset to default');
      expect(newEnToasts.join(' ')).toContain('Switched to');
      expect(newEnToasts.join(' ')).not.toMatch(/[\u4e00-\u9fa5]/);

      await enSettings.locator('nav button', { hasText: 'Editor Behavior' }).click();
      const selectOptionsText = await enSettings.locator('select').innerText();
      expect(selectOptionsText).toContain('Soft Fade');
      expect(selectOptionsText).not.toContain('柔和淡化');
      await page.keyboard.press('Escape');

      // --- P1-8: Unbinding `file.new` hides shortcut badge on WelcomeScreen (never shows fake Ctrl+N) ---
      await page.evaluate(() => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              documents: {
                listDocuments: () => Array<{ id: string }>;
                closeDocument: (id: string) => void;
              };
              keybindings: {
                setOverride: (id: string, combo: string) => void;
              };
            };
          }
        ).__loomaKernel;
        for (const d of k.documents.listDocuments()) {
          k.documents.closeDocument(d.id);
        }
        k.keybindings.setOverride('file.new', '');
      });
      const welcome = page.locator('[data-looma-welcome="true"]');
      await expect(welcome).toBeVisible();
      await expect(welcome.locator('kbd', { hasText: /^Ctrl\+N$/ })).toHaveCount(0);

      // Restore default keybindings & zh-CN before shutdown
      await page.evaluate(async () => {
        const k = (
          window as unknown as {
            __loomaKernel: {
              keybindings: { resetOverride: (id: string) => void };
              commands: { execute: (id: string, ...a: unknown[]) => Promise<unknown> };
            };
          }
        ).__loomaKernel;
        k.keybindings.resetOverride('file.new');
        await k.commands.execute('i18n.setLocale', 'zh-CN');
      });

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      if (app) await app.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
