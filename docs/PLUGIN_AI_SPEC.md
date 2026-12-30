# Looma AI-Native Plugin Development Specification (`PLUGIN_AI_SPEC`)

> **如何使用本规范**：你不需要懂 TypeScript、React 或任何前端构建工具。只需把**本文件全文**发给任意 AI（Gemini / Claude / GPT / DeepSeek 等），再补一句你的需求——例如：
>
> _「请严格按上面的 Looma 插件规范，帮我写一个外部插件：在编辑器右键菜单和划词气泡中增加「转为大写」按钮，并支持 Ctrl+Z 撤销。」_
>
> 将 AI 生成的文件夹放到 Looma 的插件目录 `<UserData>/plugins/<你的插件ID>/`，或在 Looma 内按 `Ctrl+Shift+X` 点击 **「加载本地外部插件目录」** 即可免重启热加载使用！

---

## 1. 外部插件目录结构（零构建标准 ESM）

Looma 外部插件直接采用浏览器/Electron 原生 **ES Module (`.js`)**，**不需要 `npm install`、不需要 Webpack/Vite、不需要 React**，界面直接返回原生 DOM `HTMLElement` 或有状态 `{ __loomaMount(el) }` 挂载句柄即可被内核的 `DomOrReact` 桥接器无损挂载到任何插槽、弹窗、微件甚至整窗外壳中。

在 Electron 桌面环境中，外部插件通过内置安全协议 `looma-plugin://local/<plugin-id>/...` 加载，**原生支持多文件相对路径导入**（例如 `import { helper } from './helper.js'`），不再受限于单文件打包！

```text
<plugin-id>/
├── manifest.json   # 必填：插件元数据、ABI 兼容范围与权限声明（兼容 V1.1 插件市场）
├── index.js        # 必填：标准 ES Module 入口，导出 default: { activate(ctx), deactivate?() }
├── helper.js       # 可选：任意同目录/子目录 ESM 模块，可通过相对路径 import
└── styles.css      # 可选：由内核自动按插件作用域注入，停用/卸载时自动清理零残留
```

### 标准 `manifest.json` 模板（V1.1 插件市场就绪）

```json
{
  "id": "author.my-plugin",
  "name": "我的插件名称",
  "version": "1.0.0",
  "apiVersion": "^1.0.0",
  "engines": {
    "looma": "^1.0.0"
  },
  "kind": "external",
  "main": "index.js",
  "styles": "styles.css",
  "description": "一句话说明插件用途",
  "author": "Your Name",
  "license": "MIT",
  "repository": "https://github.com/owner/repo",
  "keywords": ["markdown", "productivity"],
  "capabilities": ["ui.slot", "doc.widget"]
}
```

- **`id`**：全局唯一命名空间 ID，须满足严格安全白名单 `/^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/i`（推荐 `作者名.插件名`；严禁 `.staging`、首尾点号、`..` 及 Windows 保留设备名 `CON`/`NUL`/`COM1` 等；社区插件不可使用 `official.` 前缀）。
- **`engines.looma` / `apiVersion`**：当前 SDK ABI 版本为 **`1.0.0`**，填写 `"^1.0.0"`。
- **`capabilities`**（**运行时强制执行的权限声明**，并在插件管理中心透明展示给用户；未声明的权限在外部插件调用时会被内核拦截并抛出 `PluginCapabilityError`）：
  - `'style.tokens'`（注册主题 / 注入作用域 CSS / 修改样式变量）
  - `'ui.slot'`（注册工作台插槽项或右键菜单项）
  - `'ui.shell'`（注册/接管或置顶 `IWorkbenchShell` 整窗外壳）
  - `'doc.widget'`（注册正文块微件 / 行内微件 / `/` 斜杠菜单 / 划词气泡 / 装订线按钮）
  - `'doc.pipeline'`（注册 Markdown 预览管线钩子）
  - `'view.provider'`（注册自定义文件视角 `IViewProvider`）
  - `'vfs.read'` / `'vfs.write'`（通过 `VfsServiceToken` 读写工作区文件，仅声明 `vfs.read` 时强制只读包装）
  - `'index.extract'`（注册工作区增量索引提取器）
  - `'command.deeplink'`（将命令暴露给外部 `looma://` 协议调用）
  - `'net.fetch'`（声明需要网络请求，面向 V1.1 插件市场审核展示）

---

## 2. 入口合约与 RAII 生命周期铁律

```js
export default {
  activate(ctx) {
    // 所有注册调用均返回一个 Disposable（{ dispose() }），务必全部塞进 ctx.subscriptions.add(...)！
    // 当用户禁用或热重载插件时，内核会自动按逆序析构所有资源，保证零内存/样式/菜单泄漏。
    ctx.subscriptions.add(
      ctx.commands.register(
        { id: 'myPlugin.hello', title: '打个招呼', category: '示例' },
        () => ctx.notifications.notify('success', 'Hello from Looma plugin!'),
        ctx.manifest.id,
      ),
    );
  },
  deactivate() {
    // 可选：额外清理自定义定时器或全局监听
  },
};
```

> **核心红线（AI 生成代码必须遵守）**：
>
> 1. **严禁** `import` `react`、`@looma/kernel`、`electron` 或未打包的 npm 包；外部零构建 `.js` 插件只使用标准 Web/DOM API 与参数传入的 `ctx`。
> 2. **必须**将每一次 `register` / `onDidChange` / `onBefore` / `onAfter` 返回的 `Disposable` 加入 `ctx.subscriptions.add(...)`。
> 3. **严禁**在文档正文中注入破坏标准 CommonMark/GFM 的私有噪声；如需在正文中做交互组件，遵循 **Living Markdown** 优雅降级规范（详见第 5 节）。
> 4. **视觉配色必须使用 `--looma-*` CSS 变量**，严禁写死黑底或白底十六进制颜色，确保自动适配 Looma 内置 6 大色系 × 浅色/深色/护眼全部 18 套主题。

---

## 3. `PluginContext` (`ctx`) 完整公开 API 速查表

### 3.1 命令与快捷键

- `ctx.commands.register(descriptor, handler, pluginId)` → `Disposable`
  - `descriptor`: `{ id: string, title: string, category?: string, when?: string, defaultKeybinding?: string, allowExternalDeepLink?: boolean }`
- `ctx.commands.execute(commandId, ...args)` → `Promise<unknown>`
- `ctx.commands.has(commandId)` → `boolean`
- `ctx.keybindings.registerDefault(commandId, combo, { when?, pluginId })` → `Disposable`
  - 组合键写法：`'CmdOrCtrl+Shift+Y'`、`'Alt+K'`、`'F2'`

### 3.2 上下文条件键（`when` 表达式）与事件总线

- `ctx.contextKeys.set(key, value)` / `get(key)` / `evaluate(expr)`
  - 内置键：`hasActiveDoc`、`editorFocus`、`hasSelection`、`viewMode`（`'live'|'split'|'source'|'reading'|'none'`）、`modalOpen`、`activeModalId`、`contextMenuOpen`、`shellId`、`shellPluginId`
  - 支持表达式：`hasActiveDoc && !modalOpen`、`viewMode == 'live'`、`shellId == 'zen'`、`shellPluginId == 'example.shell-zen'`
- `ctx.events.onBefore(eventName, ({ payload, cancel, mutate }) => ...)` / `onAfter(eventName, (payload) => ...)` / `emit(eventName, payload)`
  - 常用内置事件：`app:before-close`、`plugin:activated`、`plugin:deactivated`、`plugin:faulted`

### 3.3 平面 A：整窗外壳与声明式布局

- **接管整个窗口外壳（`IWorkbenchShell`）**：
  - 使用服务容器注册：`const token = { id: 'looma.workbench.shell' };`（或从 `ctx.services` 按优先级注册：`ctx.services.register({ id: 'looma.workbench.shell' }, shellImpl, { pluginId: ctx.manifest.id, priority: 100 })`）
  - `shellImpl`: `{ id: string, displayName: string, description?: string, render(props): HTMLElement }`
  - `render(props)` 返回的根 `HTMLElement` 若挂载了自定义监听，可挂 `el.__loomaDispose = () => { ... }` 由宿主机在切壳卸载时自动调用。
- **读写声明式布局**：`ctx.layout.getBlueprint()` / `updateRegion(regionId, { visible?, size?, collapsed?, ratio? })` / `onDidChange(cb)`

### 3.4 平面 B：工作台插槽与右键菜单

- **命名的 10 个工作台渲染插槽**（命令面板、设置分组、右键菜单分别走独立的强类型注册表 `ctx.commands`、`ctx.settings`、`ctx.contextMenu`）：
  `'titlebar.left'` | `'titlebar.center'` | `'titlebar.right'` | `'sidebar.section'` | `'sidebar.footer'` | `'main.toolbar'` | `'main.banner'` | `'rightbar.panel'` | `'statusbar.left'` | `'statusbar.right'`
- `ctx.slots.register({ id, slot, pluginId, order?, when?, replaces?, render: () => HTMLElement | LoomaMountHandle | string | null })` → `Disposable`
  - **有状态交互面板推荐写法（防重渲染丢焦点）**：当插槽内包含输入框或内部状态时，返回一个稳定对象 `{ key: 'my-panel', __loomaMount(container) { /* 只挂载一次 */ return () => { /* 卸载清理 */ }; } }`，宿主机在父组件刷新时不会销毁重建你的 DOM！
- **可插拔右键菜单（`ctx.contextMenu`）**：
  - 标准区域 `menuId`：`'file-tree'` | `'open-tabs'` | `'editor'` | `'preview'` | `'input'`
  - `ctx.contextMenu.registerItem({ id, menuId, pluginId, label, group?, order?, shortcut?, danger?, when?, isVisible?(target), isEnabled?(target), action(target) })` → `Disposable`
  - `editor` 区域的 `target` 包含：`{ docId, viewMode, selectedText, hasSelection }`
  - `preview` 区域的 `target` 包含：`{ docId, viewMode, selectedText, hasSelection, inCodeBlock, codeText, linkHref }`
  - `file-tree` 区域的 `target` 包含：`{ nodeType: 'file'|'dir'|'root', path, name, rootDir }`

### 3.5 平面 C：文档正文流交互（块微件 / 行内微件 / 斜杠 / 划词气泡 / 装订线 / 统一撤销事务）

- **读写活跃文档**：
  - `ctx.documents.getActiveDocument()` → `{ id, filePath, name, content, dirty, eol, viewMode, cursorOffset, selectionAnchor, selectionHead }`
  - `ctx.documents.listDocuments()` / `getDocument(docId)` / `openDocument(...)` / `createUntitled(name?, content?)` / `onDidChange(cb)`
- **统一原子事务（所有修改自动进入 `Ctrl+Z` 撤销栈与脏标记！）**：
  ```js
  ctx.docExtensions.dispatchTransaction({
    docId: doc.id,
    changes: [{ from: startOffset, to: endOffset, insert: '新文本' }],
    selection: { anchor: startOffset + 3 },
    origin: `plugin:${ctx.manifest.id}`,
    addToHistory: true,
  });
  ```
- **块级交互微件**：
  `ctx.docExtensions.registerBlockWidget({ id, pluginId, priority?, match(docText, docPath) => [{ from, to, rawText, data }], render({ match, docId, docPath, commit, executeCommand, toggleSource }) => HTMLElement })`
  - 注意：`match()` 必须自行跳过围栏代码块（` ``` ` / `~~~`），且如需清理事件监听可挂 `el.__loomaDispose = () => ...`。
- **行内交互微件**：
  `ctx.docExtensions.registerInlineWidget({ id, pluginId, priority?, matchLine(lineText, lineFrom) => [{ from, to, rawText, data }], render({ match, docId, commit, executeCommand }) => HTMLElement })`
- **斜杠 `/` 插入菜单**：
  `ctx.docExtensions.registerSlashMenuItem({ id, pluginId, label, keywords: ['...'], description?, order?, execute({ docId, range, dispatch, executeCommand }) })`
- **划词选中浮动气泡**：
  `ctx.docExtensions.registerSelectionBubbleItem({ id, pluginId, label, order?, execute({ docId, from, to, selectedText, dispatch, executeCommand }) })`
- **行侧装订线按钮**：
  `ctx.docExtensions.registerGutterActionProvider({ id, pluginId, getLineActions(lineNumber, lineText, docId) => [{ id, label, icon, onClick }] })`

### 3.6 平面 D：多文件视角、渲染管线、视觉令牌、设置与持久化

- **多文件 / 多视角视图（`IViewProvider`）**：
  `ctx.views.register({ id, pluginId, displayName, supportedExtensions: ['.md'] /* 或 ['.csv', '.draw.svg'] */, priority?, mount({ container, doc }) => Disposable })`
- **可插拔分屏右侧渲染 / 实时编辑视图（`IPreviewPaneProvider`，V1.1-M2）**：
  - 声明 `'view.provider'` 权限后，可通过 `ctx.services.register({ id: 'looma.editor.preview-pane' }, provider, { pluginId, priority: 100 })` 接管左右分屏与纯阅读模式的右侧面板（同时保留左侧 CodeMirror 编辑器），并在获得编辑焦点时通过 `onEditingFocusChange(true)` 上报活跃编辑侧，通过 `ctx.docExtensions.dispatchTransaction` 走增量无损同步回文档模型。
- **分屏精准滚动与定位桥接（`ISplitScrollBridge`，V1.1-M2）**：
  - 通过 `const bridge = ctx.services.tryGet({ id: 'looma.editor.split-scroll' })` 探测（只读消费无需特权权限），获取：
    - `getSnapshot()` / `getActiveEditingPane()` / `reportEditingPane('editor'|'preview'|null)`
    - `getEditorLineMetrics(line)` / `getEditorTopPosition()` / `getPreviewBlockAnchors()`（对应全块级 `[data-looma-line, data-looma-line-end]` 锚点）
    - `scrollEditorToY` / `scrollEditorToLine` / `scrollPreviewToY` / `scrollPreviewToLine`
    - `setBuiltinSyncSuppressed(true)`（返回 RAII `Disposable`）
    - `onEditorScroll` / `onPreviewScroll` / `onEditorClick` / `onPreviewClick` / `onNavigateToLine`（可接管左侧栏大纲跳转路由）
- **4 阶段 Markdown 预览管线**：
  `ctx.markdownPipeline.registerHook({ id, pluginId, stage: 'pre-parse'|'ast-transform'|'widget-render'|'post-sanitize', priority?, transform(input, { docId, docPath, meta }) => string })`
- **五层样式令牌与主题扩展（F1）**：
  - `ctx.styles.registerThemePreset({ id, paletteId, mode: 'light'|'dark'|'eyecare', name, tokens: { '--looma-bg-canvas': '...', '--looma-accent': '...' } }, ctx.manifest.id)`
  - `ctx.styles.registerScopedCss(sheetId, cssText, ctx.manifest.id)`
  - `ctx.styles.getToken('--looma-accent')` / `setUserOverride('--looma-font-size-editor', '18px')`
- **动态设置中心与插件配置持久化**：
  - `ctx.settings.registerSection({ id, pluginId, title, order?, fields: [{ key, label, description?, kind: 'boolean'|'number'|'string'|'select'|'color'|'range', defaultValue, min?, max?, step?, unit?, options? }] })`
  - `ctx.config.get(key, defaultValue)` / `set(key, value)` / `onDidChange(cb)`
- **无污染文档外挂元信息（F7 Sidecar）**：
  - `ctx.docMeta.get(docKey, namespace)` / `set(docKey, namespace, value)`（持久化至用户数据区，不污染 `.md` 源码）
- **可选系统能力探测（F6）**：
  - 跨平台文件系统（需在 `manifest.json` 声明 `vfs.read` / `vfs.write`）：`const vfs = ctx.services.tryGet({ id: 'looma.vfs' });`（`readFile`、`writeFile`、`scanDirectory`；在生产包中同时受主进程工作区授权路径边界保护）
  - 剪贴板与系统交互：外部插件直接调用标准 `navigator.clipboard` 或执行内核公开命令（`ctx.commands.execute(...)`），无需也不应直接访问内部 `DesktopBridgeToken`
- **内置主题感知通用样式类（零 CSS 开箱美观）**：外部插件可直接复用 `.looma-btn`、`.looma-btn-primary`、`.looma-card`、`.looma-input`、`.looma-badge`，自动适配全部 18 套内置主题与用户自定义配色。
- **通知提示**：`ctx.notifications.notify('info'|'success'|'warning'|'error', message, { detail?, durationMs? })`

---

## 4. 常用 `--looma-*` CSS 视觉变量速查

| 分类       | 令牌变量                                                                                                                                                                         |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 背景表面   | `--looma-bg-canvas`、`--looma-bg-sidebar`、`--looma-bg-titlebar`、`--looma-bg-elevated`、`--looma-bg-hover`、`--looma-bg-active`                                                 |
| 边框与文字 | `--looma-border-subtle`、`--looma-border-strong`、`--looma-fg-primary`、`--looma-fg-secondary`、`--looma-fg-muted`                                                               |
| 强调与语义 | `--looma-accent`、`--looma-accent-fg`、`--looma-accent-soft`、`--looma-success`、`--looma-warning`、`--looma-danger`                                                             |
| 字体与圆角 | `--looma-font-ui`、`--looma-font-editor`、`--looma-font-mono`、`--looma-font-size-ui`、`--looma-font-size-editor`、`--looma-radius-sm`、`--looma-radius-md`、`--looma-radius-lg` |

---

## 5. 四类可直接复制给 AI 参考的最小实战配方

### 配方 A：划词气泡 + 右键菜单转换选中文本（可 `Ctrl+Z` 撤销）

```js
export default {
  activate(ctx) {
    const transformUpper = (docId, from, to, text) => {
      ctx.docExtensions.dispatchTransaction({
        docId,
        changes: [{ from, to, insert: text.toUpperCase() }],
        selection: { anchor: from, head: from + text.length },
        origin: `plugin:${ctx.manifest.id}`,
        addToHistory: true,
      });
    };

    ctx.subscriptions.add(
      ctx.docExtensions.registerSelectionBubbleItem({
        id: `${ctx.manifest.id}.upper`,
        pluginId: ctx.manifest.id,
        label: '转大写',
        order: 50,
        execute: ({ docId, from, to, selectedText }) =>
          transformUpper(docId, from, to, selectedText),
      }),
    );

    ctx.subscriptions.add(
      ctx.contextMenu.registerItem({
        id: `${ctx.manifest.id}.ctxUpper`,
        menuId: 'editor',
        pluginId: ctx.manifest.id,
        label: '选中文本转为大写',
        group: '45.text',
        isEnabled: (t) => Boolean(t.hasSelection),
        action: () => {
          const doc = ctx.documents.getActiveDocument();
          if (!doc) return;
          const from = Math.min(doc.selectionAnchor, doc.selectionHead);
          const to = Math.max(doc.selectionAnchor, doc.selectionHead);
          if (to > from) transformUpper(doc.id, from, to, doc.content.slice(from, to));
        },
      }),
    );
  },
};
```

### 配方 B：新增一套自定义主题色系（自动出现在设置中心主题下拉框）

```js
export default {
  activate(ctx) {
    ctx.subscriptions.add(
      ctx.styles.registerThemePreset(
        {
          id: 'community.forest-night.dark',
          paletteId: 'forest-night',
          mode: 'dark',
          name: '深林松墨 · 深色 Dark',
          tokens: {
            '--looma-bg-canvas': '#111815',
            '--looma-bg-sidebar': '#0D1310',
            '--looma-bg-titlebar': '#0D1310',
            '--looma-bg-statusbar': '#0D1310',
            '--looma-bg-elevated': '#18231E',
            '--looma-bg-hover': '#1F2E27',
            '--looma-bg-active': 'rgba(52, 211, 153, 0.16)',
            '--looma-border-subtle': '#24352D',
            '--looma-border-strong': '#334C41',
            '--looma-fg-primary': '#E6F0EB',
            '--looma-fg-secondary': '#A7BEB3',
            '--looma-fg-muted': '#708A7E',
            '--looma-accent': '#34D399',
            '--looma-accent-fg': '#072219',
            '--looma-accent-soft': 'rgba(52, 211, 153, 0.16)',
            '--looma-syntax-heading': '#6EE7B7',
            '--looma-syntax-link': '#34D399',
            '--looma-syntax-code-fg': '#6EE7B7',
            '--looma-syntax-code-bg': '#192620',
            '--looma-syntax-quote': '#9BB5A8',
            '--looma-selection-bg': 'rgba(52, 211, 153, 0.24)',
          },
        },
        ctx.manifest.id,
      ),
    );
  },
};
```

### 配方 C：正文行内状态徽章（点击原子更新，支持 `Ctrl+Z`）

```js
export default {
  activate(ctx) {
    ctx.subscriptions.add(
      ctx.docExtensions.registerInlineWidget({
        id: `${ctx.manifest.id}.priority`,
        pluginId: ctx.manifest.id,
        matchLine(lineText, lineFrom) {
          const out = [];
          const re = /\[P([0-3])\]/g;
          let m;
          while ((m = re.exec(lineText)) !== null) {
            out.push({
              from: lineFrom + m.index,
              to: lineFrom + m.index + m[0].length,
              rawText: m[0],
              data: Number(m[1]),
            });
          }
          return out;
        },
        render({ match, commit }) {
          const level = match.data;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = `P${level}`;
          btn.style.cssText =
            'padding:0 7px;border-radius:999px;font-size:11px;font-weight:600;cursor:pointer;background:var(--looma-accent-soft);color:var(--looma-accent);border:1px solid var(--looma-border-subtle);';
          btn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const next = (level + 1) % 4;
            commit([{ from: match.from, to: match.to, insert: `[P${next}]` }]);
          });
          return btn;
        },
      }),
    );
  },
};
```

---

### 3.8 V1.1 新增：分屏滚动桥接、预览面板扩展点与插件双语叠加

- **分屏严格滚动与导航桥接（`ISplitScrollBridge`，令牌 `{ id: 'looma.editor.split-scroll' }`）**：
  - 任意外部插件可直接读取该服务（仅消费无需特权；覆盖注册受 `view.provider` 守护）：
    - `getSnapshot()` → `{ docId, viewMode, totalLines, activeEditingPane, editorScrollTop, editorMaxScroll, previewScrollTop, previewMaxScroll, ... }`
    - `getEditorLineMetrics(line)` / `getPreviewBlockAnchors()` → 精确 1-based 源码行与全块级 DOM 像素坐标
    - `scrollEditorToY` / `scrollEditorToLine` / `scrollPreviewToY` / `scrollPreviewToLine`
    - `setBuiltinSyncSuppressed(true)` → 返回 `Disposable`，在插件启用期间接管内置朴素百分比同步
    - 事件监听：`onEditorScroll`、`onPreviewScroll`、`onEditorClick`、`onPreviewClick`、`onNavigateToLine`
  - **热重载健壮性铁律**：务必同时订阅 `ctx.services.onDidChange({ id: 'looma.editor.split-scroll' }, rebind)`，确保用户热重载 `builtin.editor-cm6` 时自动解绑旧桥、重绑新桥！
- **可插拔预览/实时编辑面板（`IPreviewPaneProvider`，令牌 `{ id: 'looma.editor.preview-pane' }`）**：
  - 声明 `'view.provider'` 权限的插件可高优先级注册自定义预览或所见即所得（WYSIWYG）编辑器替换分屏右侧与纯阅读区，并通过 `onEditingFocusChange(true)` 接入左侧大纲三态智能路由。
- **插件双语词条叠加（`ctx.i18n.registerLocale`）**：
  - 外部插件可调用 `ctx.i18n.registerLocale({ locale: 'en-US', displayName: 'English', messages: { 'cmd.<id>': '...', 'settings.section.<secId>': '...', 'settings.field.<key>': '...', 'settings.desc.<key>': '...', 'settings.option.<key>.<val>': '...' } }, ctx.manifest.id)`，命令面板、快捷键管理与设置中心均会自动随界面语言实时切换！

---

## 6. 本地调试、离线打包与上架 GitHub 插件市场（F8 + V1.1）

1. 在本地新建插件目录（如 `D:\my-looma-plugins\hello-plugin\`），放入 `manifest.json` + `index.js`（可选 `styles.css` 及任意相对导入子模块）。
2. 打开 Looma，按 `Ctrl+Shift+X` 打开「插件管理中心」→ 点击 **「加载本地外部插件目录」** → 选择该目录。
3. 每次修改 `index.js`、`styles.css` 或 `manifest.json` 后，只需在插件管理中心点击该插件卡片上的 **「热重载」**，即可**无需重启软件**实时生效（通过 `looma-plugin://local/<id>/~g<N>/...` 自动破除多文件 ESM 缓存）。
4. 离线 `.zip` 分发：将插件目录打包为标准 `.zip`（根部含 `manifest.json` 或单层顶目录包裹，自动忽略 macOS Finder 的 `__MACOSX/` 与 `._*`），在插件市场 (`Ctrl+Shift+M`) 点击 **「本地 .zip 安装」**，系统会先内存预检并展示权限确认卡，确认后经 SHA-256 复核落盘至 `<UserData>/plugins/<plugin-id>/` 并免重启生效。
5. **上架官方插件市场（`Jasper-Zou/looma-registry`）**：
   - 将你的 `.zip` 发布到自己仓库的 GitHub Release 并计算 SHA-256（`sha256sum your.plugin-1.0.0.zip`）；
   - 向 [Jasper-Zou/looma-registry](https://github.com/Jasper-Zou/looma-registry) 的 `registry.json` 提交 PR（社区插件须设置 `"official": false`，且 `id` 不得以 `official.` 开头）；
   - 仓库自动化 CI (`validate-registry.yml`) 会校验 JSON 格式、插件 ID 白名单、HTTPS 逐跳防重定向降级与抗私网 SSRF、下载 `.zip` 重算 SHA-256 与字节数、累计 20 MB ZIP 炸弹/防 Zip-Slip/防符号链接安检，并强验包内 `manifest.json` 的 `id` / `version` / `apiVersion` / `capabilities` / `main` / `styles` 全部存在且与登记一致，合并后即对全球 Looma 用户可见。

---

## 7. 安全边界与信任模型说明

- **四层防御架构**：
  1. **运行时 `manifest.capabilities` 权限代理**：外部插件在 `ctx` 层面受能力代理约束，未声明权限无法读取/写入 VFS、接管整壳、替换预览/滚动桥接服务、跨插件修改设置或操作 `PluginManagerToken` / `DesktopBridgeToken`。
  2. **一次性 Preload 桥回收**：宿主在启动瞬间即消费并封存底层 Electron IPC 桥接对象，避免外部插件通过 `window.loomaDesktop` 直调底层 IPC。
  3. **主进程 VFS 授权路径边界**：正式打包版本中，主进程强制校验所有文件读写仅落在用户通过原生对话框、拖拽或工作区显式授权的目录内，并用 `realpathSync` 阻断符号链接逃逸。
  4. **插件市场安装器安检**：强制逐跳手动 HTTPS 校验（防 HTTPS→HTTP 降级与私网/IPv6 SSRF）、20 MB 累计解压 / 500 文件上限、CRC-32 / 防 Zip-Slip / 防符号链接 / EOCD 注释长度校验解包、镜像回退循环内强制 SHA-256 核对、全链路权限确认卡（单装、批量更新与两段式本地 `.zip` TOCTOU 复核）、落盘强校 `expectedVersion` 与 `expectedCapabilities`、`.staging/` 原子替换及更新激活失败自动回滚。
- **诚实边界说明**：零构建 ESM 外部插件运行在渲染进程主窗口上下文中（以便直接操作 DOM 与实时交互），因此当前权限体系定位于**「本地可信插件 + 协作式最小权限约束 + 市场溯源/哈希校验」**，而非抗恶意代码的硬进程沙箱。禁用内置的 `official.marketplace` 插件即可让 Looma 恢复 100% 离线模式。
