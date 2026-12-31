/**
 * Looma External Plugin Starter (Zero-Build Standard ESM)
 * Works directly in <UserData>/plugins/<id>/ or via "加载本地外部插件目录" with F8 hot-reload!
 */

function estimateMinutes(text) {
  const trimmed = (text || '').trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u4e00-\u9fa5]/g) || []).length;
  const words = trimmed
    .replace(/[\u4e00-\u9fa5]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  const total = cjk + words;
  return Math.max(1, Math.ceil(total / 260));
}

export default {
  activate(ctx) {
    // 1. Register a zero-DOM-churn statusbar badge using `{ key, __loomaMount }` + `lastUiSig`
    //    (recommended pattern: survives parent re-renders and causes 0 unnecessary DOM mutations while typing!)
    ctx.subscriptions.add(
      ctx.slots.register({
        id: 'starter.reading-time.badge',
        slot: 'statusbar.right',
        pluginId: ctx.manifest.id,
        order: 15,
        render: () => ({
          key: 'starter.reading-time.badge',
          __loomaMount(host) {
            const el = document.createElement('span');
            el.className = 'looma-starter-badge';
            el.setAttribute('data-looma-external-badge', ctx.manifest.id);
            host.appendChild(el);

            let lastUiSig = '';
            let timer = null;
            let lastDocId = null;

            const updateUi = () => {
              const doc = ctx.documents.getActiveDocument();
              if (!doc) {
                if (lastUiSig !== '0') {
                  lastUiSig = '0';
                  el.style.display = 'none';
                }
                return;
              }
              const mins = estimateMinutes(doc.content);
              const text = mins > 0 ? `约 ${mins} 分钟读完` : '空白文档';
              const sig = `1|${text}`;
              if (sig === lastUiSig) return;
              lastUiSig = sig;
              el.style.display = '';
              el.textContent = text;
            };

            updateUi();
            lastDocId = ctx.documents.getActiveDocument()?.id ?? null;

            const docSub = ctx.documents.onDidChange(() => {
              const nextId = ctx.documents.getActiveDocument()?.id ?? null;
              if (nextId !== lastDocId) {
                lastDocId = nextId;
                if (timer) {
                  clearTimeout(timer);
                  timer = null;
                }
                updateUi();
                return;
              }
              if (timer) clearTimeout(timer);
              timer = setTimeout(() => {
                timer = null;
                updateUi();
              }, 180);
            });

            return () => {
              if (timer) clearTimeout(timer);
              docSub.dispose();
            };
          },
        }),
      }),
    );

    // 2. Register a command callable from Command Palette (Ctrl+Shift+P)
    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'starter.insertCallout',
          title: '插入标准提示引用块 (Starter 外部插件)',
          category: '外部插件',
          when: 'hasActiveDoc',
        },
        () => {
          const doc = ctx.documents.getActiveDocument();
          if (!doc) return;
          const pos = doc.selectionHead ?? doc.content.length;
          const snippet = '\n> **提示**：这是一段由外部插件插入的标准 Markdown 引用块。\n';
          ctx.docExtensions.dispatchTransaction({
            docId: doc.id,
            changes: [{ from: pos, to: pos, insert: snippet }],
            selection: { anchor: pos + snippet.length },
            origin: `plugin:${ctx.manifest.id}`,
            addToHistory: true,
          });
          ctx.notifications.notify('success', '已通过外部插件插入提示块');
        },
        ctx.manifest.id,
      ),
    );

    // 3. Register a Slash `/` menu entry
    ctx.subscriptions.add(
      ctx.docExtensions.registerSlashMenuItem({
        id: 'starter.slash.callout',
        pluginId: ctx.manifest.id,
        label: '标准提示块 (Starter)',
        keywords: ['callout', 'note', 'tip', 'starter', '提示'],
        description: '插入标准 GFM 引用提示块',
        order: 80,
        execute: ({ docId, range, dispatch }) => {
          const snippet = '> **提示**：在此输入说明内容\n';
          dispatch({
            docId,
            changes: [{ from: range.from, to: range.to, insert: snippet }],
            selection: { anchor: range.from + snippet.length - 1 },
            origin: `plugin:${ctx.manifest.id}`,
            addToHistory: true,
          });
        },
      }),
    );
  },
};
