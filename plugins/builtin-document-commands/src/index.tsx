import {
  DesktopBridgeToken,
  ModalHostToken,
  VfsServiceToken,
  WorkspaceServiceToken,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
} from '@looma/plugin-sdk';

export const manifest: PluginManifest = {
  id: 'builtin.document-commands',
  name: '无头文档与文件命令集',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  engines: { looma: '^1.0.0' },
  kind: 'builtin',
  main: 'src/index.tsx',
  description:
    '独立于窗口外壳的文档新建/打开/保存/另存为/安全关闭/重载、协议打开、开发者工具及通用输入框右键菜单',
  author: 'Looma Core',
  license: 'MIT',
  capabilities: ['vfs.read', 'vfs.write'],
  essentialInSafeMode: true,
};

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    const tr = (key: string, fallback: string): string => {
      const val = ctx.i18n.t(key);
      return val === key ? fallback : val;
    };

    const openFileByPath = async (filePath: string): Promise<void> => {
      const vfs = ctx.services.tryGet(VfsServiceToken);
      if (!vfs) return;
      try {
        const payload = await vfs.readFile(filePath);
        const parts = payload.path.split(/[\\/]/);
        const name = parts[parts.length - 1] ?? payload.path;
        ctx.documents.openDocument({
          filePath: payload.path,
          name,
          content: payload.content,
          eol: payload.eol,
          mtime: payload.mtime,
          activate: true,
        });
        vfs.watchFile(payload.path);
      } catch (err) {
        ctx.notifications.notify(
          'error',
          `${tr('doc.openFailed', '无法打开文件：')}${err instanceof Error ? err.message : String(err)}`,
          { detail: filePath },
        );
      }
    };

    const saveDocument = async (
      docId?: string,
      forceSaveAs = false,
      opts?: { readonly silent?: boolean },
    ): Promise<boolean> => {
      const doc = docId ? ctx.documents.getDocument(docId) : ctx.documents.getActiveDocument();
      if (!doc) return false;
      const vfs = ctx.services.tryGet(VfsServiceToken);
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      const workspace = ctx.services.tryGet(WorkspaceServiceToken);
      if (!vfs) return false;

      let targetPath = forceSaveAs ? null : doc.filePath;
      if (!targetPath) {
        if (!desktop) return false;
        targetPath = await desktop.saveFileAsDialog({
          defaultName: doc.name,
          defaultDir: workspace?.getRootDir() ?? undefined,
        });
        if (!targetPath) return false;
      }

      const emitBefore = await ctx.events.emit('document:save', {
        docId: doc.id,
        filePath: targetPath,
      });
      if (emitBefore.canceled) return false;

      try {
        const res = await vfs.writeFile(targetPath, doc.content, doc.eol);
        const parts = res.path.split(/[\\/]/);
        const name = parts[parts.length - 1] ?? doc.name;
        ctx.documents.markSaved(doc.id, { filePath: res.path, name, mtime: res.mtime });
        vfs.watchFile(res.path);
        void desktop?.removeDraft(doc.id);
        void workspace?.refresh();
        if (!opts?.silent) {
          ctx.notifications.notify('success', `${tr('doc.saved', '已保存')} ${name}`, {
            durationMs: 1800,
          });
        }
        return true;
      } catch (err) {
        ctx.notifications.notify(
          'error',
          `${tr('doc.saveFailed', '保存失败：')}${err instanceof Error ? err.message : String(err)}`,
        );
        return false;
      }
    };

    // Core headless file commands (survive disabling or replacing builtin.workbench-shell!)
    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.new',
          title: '新建 Markdown 文档',
          category: '文件',
          defaultKeybinding: 'CmdOrCtrl+N',
          allowExternalDeepLink: true,
        },
        async () => {
          const workspace = ctx.services.tryGet(WorkspaceServiceToken);
          const vfs = ctx.services.tryGet(VfsServiceToken);
          const rootDir = workspace?.getRootDir();
          if (rootDir && vfs) {
            try {
              const created = await vfs.createFileInDir(rootDir);
              ctx.documents.openDocument({
                filePath: created.path,
                name: created.name,
                content: created.content,
                eol: created.eol,
                mtime: created.mtime,
                activate: true,
              });
              vfs.watchFile(created.path);
              await workspace?.refresh();
              return;
            } catch (err) {
              const isEn = ctx.i18n.getLocale().startsWith('en');
              ctx.notifications.notify(
                'error',
                `${isEn ? 'Failed to create file: ' : '新建文件失败：'}${err instanceof Error ? err.message : String(err)}`,
              );
              return;
            }
          }
          ctx.documents.createUntitled();
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.new', 'CmdOrCtrl+N', { pluginId: manifest.id }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'file.open', title: '打开文件…', category: '文件', defaultKeybinding: 'CmdOrCtrl+O' },
        async () => {
          const desktop = ctx.services.tryGet(DesktopBridgeToken);
          const workspace = ctx.services.tryGet(WorkspaceServiceToken);
          const paths = await desktop?.openFilesDialog(workspace?.getRootDir() ?? undefined);
          if (!paths) return;
          for (const p of paths) await openFileByPath(p);
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.open', 'CmdOrCtrl+O', { pluginId: manifest.id }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'file.openPath', title: '按路径打开文件', category: '文件', hiddenInPalette: true },
        async (filePath: unknown) => {
          if (typeof filePath === 'string' && filePath) await openFileByPath(filePath);
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.openFromDeepLink',
          title: '从 looma:// 协议打开文件',
          category: '文件',
          allowExternalDeepLink: true,
          hiddenInPalette: true,
        },
        async (filePath: unknown) => {
          if (typeof filePath === 'string' && filePath) await openFileByPath(filePath);
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.save',
          title: '保存当前文档',
          category: '文件',
          when: 'hasActiveDoc',
          defaultKeybinding: 'CmdOrCtrl+S',
        },
        (docId?: unknown, opts?: unknown) => {
          const silent = Boolean(
            opts && typeof opts === 'object' && (opts as { silent?: boolean }).silent,
          );
          return saveDocument(typeof docId === 'string' ? docId : undefined, false, { silent });
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.save', 'CmdOrCtrl+S', {
        when: 'hasActiveDoc',
        pluginId: manifest.id,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.saveAs',
          title: '另存为…',
          category: '文件',
          when: 'hasActiveDoc',
          defaultKeybinding: 'CmdOrCtrl+Shift+S',
        },
        () => saveDocument(undefined, true),
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.saveAs', 'CmdOrCtrl+Shift+S', {
        when: 'hasActiveDoc',
        pluginId: manifest.id,
      }),
    );

    const promptUnsavedDecision = (
      title: string,
      description: string,
    ): Promise<'save' | 'discard' | 'cancel'> => {
      const modalHost = ctx.services.tryGet(ModalHostToken);
      if (!modalHost) return Promise.resolve('discard');
      return new Promise((resolve) => {
        let settled = false;
        const finish = (choice: 'save' | 'discard' | 'cancel'): void => {
          if (settled) return;
          settled = true;
          modalHost.close('modal.unsaved-confirm');
          resolve(choice);
        };
        const sub = modalHost.onDidChange((active) => {
          if (!active || active.id !== 'modal.unsaved-confirm') {
            sub.dispose();
            if (!settled) {
              settled = true;
              resolve('cancel');
            }
          }
        });
        modalHost.open({
          id: 'modal.unsaved-confirm',
          title,
          width: 'sm',
          render: () => (
            <div className="flex flex-col gap-4 p-4 text-sm" data-looma-unsaved-dialog="true">
              <p style={{ color: 'var(--looma-fg-secondary)' }}>{description}</p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  data-looma-unsaved-cancel="true"
                  onClick={() => finish('cancel')}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium hover:bg-[var(--looma-bg-hover)]"
                  style={{
                    border: '1px solid var(--looma-border-strong)',
                    color: 'var(--looma-fg-secondary)',
                  }}
                >
                  {tr('dialog.cancel', '取消')}
                </button>
                <button
                  type="button"
                  data-looma-unsaved-discard="true"
                  onClick={() => finish('discard')}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium"
                  style={{
                    background: 'rgba(220, 38, 38, 0.12)',
                    color: 'var(--looma-danger, #DC2626)',
                    border: '1px solid rgba(220, 38, 38, 0.35)',
                  }}
                >
                  {tr('dialog.dontSave', '不保存')}
                </button>
                <button
                  type="button"
                  data-looma-unsaved-save="true"
                  onClick={() => finish('save')}
                  className="rounded-lg px-3.5 py-1.5 text-xs font-medium"
                  style={{
                    background: 'var(--looma-accent)',
                    color: 'var(--looma-accent-fg)',
                  }}
                >
                  {tr('dialog.save', '保存')}
                </button>
              </div>
            </div>
          ),
        });
      });
    };

    const closeDocumentSafe = async (docId?: string, force = false): Promise<boolean> => {
      const doc =
        typeof docId === 'string'
          ? ctx.documents.getDocument(docId)
          : ctx.documents.getActiveDocument();
      if (!doc) return true;

      if (doc.dirty && !force) {
        const isEn = ctx.i18n.getLocale().startsWith('en');
        const decision = await promptUnsavedDecision(
          tr('dialog.unsavedTitle', '保存未保存的修改？'),
          isEn
            ? `"${doc.name}" has unsaved changes. Closing now will discard them.`
            : `文档「${doc.name}」包含尚未保存的更改。如果直接关闭，这些修改将会丢失。`,
        );
        if (decision === 'cancel') return false;
        if (decision === 'save') {
          const saved = await saveDocument(doc.id, false);
          if (!saved) return false;
        }
      }

      const vfs = ctx.services.tryGet(VfsServiceToken);
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      if (doc.filePath) vfs?.unwatchFile(doc.filePath);
      void desktop?.removeDraft(doc.id);
      ctx.documents.closeDocument(doc.id);
      return true;
    };

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'app.confirmCloseDirtyDocs',
          title: '关闭窗口前确认未保存文档',
          category: '文件',
          hiddenInPalette: true,
        },
        async () => {
          const dirtyDocs = ctx.documents.listDocuments().filter((d) => d.dirty);
          if (dirtyDocs.length === 0) return true;
          const isEn = ctx.i18n.getLocale().startsWith('en');
          const names = dirtyDocs
            .map((d) => (isEn ? `"${d.name}"` : `「${d.name}」`))
            .join(isEn ? ', ' : '、');
          const decision = await promptUnsavedDecision(
            tr('dialog.unsavedQuitTitle', '退出前保存修改？'),
            isEn
              ? `${dirtyDocs.length} document(s) have unsaved changes (${names}). Save before quitting?`
              : `共有 ${dirtyDocs.length} 份文档有未保存修改（${names}）。是否在退出前保存？`,
          );
          if (decision === 'cancel') return false;
          if (decision === 'save') {
            for (const d of dirtyDocs) {
              const saved = await saveDocument(d.id, false);
              if (!saved) return false;
            }
          } else {
            const desktop = ctx.services.tryGet(DesktopBridgeToken);
            for (const d of dirtyDocs) {
              await desktop?.removeDraft(d.id);
            }
          }
          return true;
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.close',
          title: '关闭当前文档',
          category: '文件',
          when: 'hasActiveDoc',
          defaultKeybinding: 'CmdOrCtrl+W',
        },
        (docId?: unknown, opts?: unknown) => {
          const force = Boolean(
            opts && typeof opts === 'object' && (opts as { force?: boolean }).force,
          );
          return closeDocumentSafe(typeof docId === 'string' ? docId : undefined, force);
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.close', 'CmdOrCtrl+W', {
        when: 'hasActiveDoc',
        pluginId: manifest.id,
      }),
    );

    const promptReloadDirtyConfirm = (docName: string): Promise<boolean> => {
      const modalHost = ctx.services.tryGet(ModalHostToken);
      if (!modalHost) return Promise.resolve(false);
      const isEn = ctx.i18n.getLocale().startsWith('en');
      return new Promise((resolve) => {
        let settled = false;
        const finish = (confirmed: boolean): void => {
          if (settled) return;
          settled = true;
          modalHost.close('modal.reload-confirm');
          resolve(confirmed);
        };
        const sub = modalHost.onDidChange((active) => {
          if (!active || active.id !== 'modal.reload-confirm') {
            sub.dispose();
            if (!settled) {
              settled = true;
              resolve(false);
            }
          }
        });
        modalHost.open({
          id: 'modal.reload-confirm',
          title: tr('dialog.reloadDirtyTitle', '放弃未保存更改并重新加载？'),
          width: 'sm',
          render: () => (
            <div className="flex flex-col gap-4 p-4 text-sm" data-looma-reload-dialog="true">
              <p style={{ color: 'var(--looma-fg-secondary)' }}>
                {isEn
                  ? `"${docName}" has unsaved changes. Reloading from disk will discard your edits and clear the undo history.`
                  : `文档「${docName}」包含尚未保存的修改。从磁盘重新加载将覆盖当前内存内容并清空撤销栈（Ctrl+Z 无法恢复）。`}
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  data-looma-reload-cancel="true"
                  onClick={() => finish(false)}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium hover:bg-[var(--looma-bg-hover)]"
                  style={{
                    border: '1px solid var(--looma-border-strong)',
                    color: 'var(--looma-fg-secondary)',
                  }}
                >
                  {tr('dialog.cancel', '取消')}
                </button>
                <button
                  type="button"
                  data-looma-reload-confirm="true"
                  onClick={() => finish(true)}
                  className="rounded-lg px-3.5 py-1.5 text-xs font-medium"
                  style={{
                    background: 'rgba(220, 38, 38, 0.14)',
                    color: 'var(--looma-danger, #DC2626)',
                    border: '1px solid rgba(220, 38, 38, 0.35)',
                  }}
                >
                  {tr('dialog.reloadDiscard', '放弃更改并重新加载')}
                </button>
              </div>
            </div>
          ),
        });
      });
    };

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'file.reload',
          title: '从磁盘重新加载当前文档',
          category: '文件',
          when: 'hasActiveDoc',
          defaultKeybinding: 'F5',
        },
        async (docId?: unknown, opts?: unknown) => {
          const doc =
            typeof docId === 'string'
              ? ctx.documents.getDocument(docId)
              : ctx.documents.getActiveDocument();
          const vfs = ctx.services.tryGet(VfsServiceToken);
          if (!doc?.filePath || !vfs) return;
          const force = Boolean(
            opts && typeof opts === 'object' && (opts as { force?: boolean }).force,
          );
          if (doc.dirty && !force) {
            const confirmed = await promptReloadDirtyConfirm(doc.name);
            if (!confirmed) return;
          }
          const payload = await vfs.readFile(doc.filePath);
          ctx.documents.reloadContent(doc.id, payload.content, payload.eol, payload.mtime);
          ctx.notifications.notify('info', `${tr('doc.reloaded', '已重新加载')} ${doc.name}`);
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('file.reload', 'F5', {
        when: 'hasActiveDoc',
        pluginId: manifest.id,
      }),
    );

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'app.toggleDevTools',
          title: '切换开发者工具',
          category: '开发',
          defaultKeybinding: 'CmdOrCtrl+Shift+D',
        },
        () => ctx.services.tryGet(DesktopBridgeToken)?.toggleDevTools(),
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('app.toggleDevTools', 'CmdOrCtrl+Shift+D', {
        pluginId: manifest.id,
      }),
    );

    // Universal fallback context menu for all text inputs & textareas (Find, Rename, Settings)
    const supportsSelectionRange = (el: HTMLInputElement | HTMLTextAreaElement): boolean =>
      el instanceof HTMLTextAreaElement ||
      (el instanceof HTMLInputElement && el.type.toLowerCase() !== 'number');

    const setNativeInputValue = (
      el: HTMLInputElement | HTMLTextAreaElement,
      nextValue: string,
      caretPos: number,
    ): void => {
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, nextValue);
      else el.value = nextValue;
      if (supportsSelectionRange(el)) {
        try {
          el.setSelectionRange(caretPos, caretPos);
        } catch {
          // Non-selectable input types (e.g. number/date/range) throw InvalidStateError
        }
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.focus();
    };

    const readClip = async (): Promise<string> => {
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      if (desktop) return desktop.readClipboardText();
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        return navigator.clipboard.readText();
      }
      return '';
    };

    const writeClip = async (text: string): Promise<void> => {
      const desktop = ctx.services.tryGet(DesktopBridgeToken);
      if (desktop) await desktop.writeClipboardText(text);
      else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
    };

    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'shell.input.cut',
        menuId: 'input',
        pluginId: manifest.id,
        label: '剪切',
        shortcut: 'Ctrl+X',
        group: '10.clipboard',
        order: 10,
        isEnabled: (t) => Boolean(t.hasSelection) && !t.readOnly,
        action: async (t) => {
          const el = t.element as HTMLInputElement | HTMLTextAreaElement | undefined;
          if (!el) return;
          if (!supportsSelectionRange(el)) {
            const val = el.value;
            if (!val) return;
            await writeClip(val);
            setNativeInputValue(el, '', 0);
            return;
          }
          const start = el.selectionStart ?? 0;
          const end = el.selectionEnd ?? 0;
          if (start === end) return;
          await writeClip(el.value.slice(start, end));
          setNativeInputValue(el, el.value.slice(0, start) + el.value.slice(end), start);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'shell.input.copy',
        menuId: 'input',
        pluginId: manifest.id,
        label: '复制',
        shortcut: 'Ctrl+C',
        group: '10.clipboard',
        order: 20,
        isEnabled: (t) => Boolean(t.hasSelection),
        action: async (t) => {
          const text = String(t.selectedText ?? '');
          if (text) await writeClip(text);
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'shell.input.paste',
        menuId: 'input',
        pluginId: manifest.id,
        label: '粘贴',
        shortcut: 'Ctrl+V',
        group: '10.clipboard',
        order: 30,
        isEnabled: (t) => !t.readOnly,
        action: async (t) => {
          const el = t.element as HTMLInputElement | HTMLTextAreaElement | undefined;
          if (!el) return;
          const text = await readClip();
          if (!text) return;
          if (!supportsSelectionRange(el)) {
            const numericText = text.trim();
            if (!numericText || !Number.isFinite(Number(numericText))) return;
            setNativeInputValue(el, numericText, numericText.length);
            return;
          }
          const start = el.selectionStart ?? el.value.length;
          const end = el.selectionEnd ?? start;
          setNativeInputValue(
            el,
            el.value.slice(0, start) + text + el.value.slice(end),
            start + text.length,
          );
        },
      }),
    );
    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: 'shell.input.selectAll',
        menuId: 'input',
        pluginId: manifest.id,
        label: '全选',
        shortcut: 'Ctrl+A',
        group: '20.select',
        order: 10,
        action: (t) => {
          const el = t.element as HTMLInputElement | HTMLTextAreaElement | undefined;
          el?.focus();
          el?.select();
        },
      }),
    );
  },
};
