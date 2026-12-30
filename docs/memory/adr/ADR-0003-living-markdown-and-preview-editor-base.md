# ADR-0003 · 严格标准 Markdown 优雅降级与渲染侧实时编辑底座

- **状态**：Accepted
- **日期**：2026-12-30
- **相关模块**：[packages/plugin-sdk/src/document.ts](../../../packages/plugin-sdk/src/document.ts), [plugins/builtin-editor-cm6/src/index.tsx](../../../plugins/builtin-editor-cm6/src/index.tsx), [plugins/builtin-editor-cm6/src/preview-pane.tsx](../../../plugins/builtin-editor-cm6/src/preview-pane.tsx)

## 背景（Context）

一方面，用户坚持文档底层必须是纯净标准的 CommonMark/GFM（丢到 GitHub 或其他编辑器都能原样显示、零私有噪声）；另一方面，用户要求左右分屏下做到图片/表格/折行场景的严格内容对齐、独立模式可选点击跳转、大纲精准路由至当前活跃编辑侧，并提前为未来「渲染侧所见即所得实时编辑（WYSIWYG）」预留干净底座。

## 决策（Decision）

1. **Living Markdown 优雅降级规范**：正文画板采用 `.draw.svg`（合法高清 SVG + `<metadata>` 内嵌可编辑矢量 JSON）配合标准 `![alt](./assets/xxx.draw.svg)` 引用；外挂元信息走 `IDocumentMetaStore` Sidecar，绝不污染 `.md` 原文。
2. **全块级 1-based 源码行号映射**：在 `preview-pane.tsx` 对 `marked.lexer` 产出树做递归源码行标注（涵盖标题、段落、多级嵌套列表与列表内代码块、表格表头与每行、代码围栏、引用块、分割线、块 HTML、Frontmatter、1-based 脚注），并按渲染周期缓存叶子 `[data-looma-line]` DOM 节点供高频采样。
3. **公开 `ISplitScrollBridge` 服务契约**：编辑器插件暴露 `SplitScrollBridgeToken`，提供 `getSnapshot`、`getEditorLineMetrics`（含 `documentPadding.top`）、`getPreviewBlockAnchors`、`activeEditingPane` 状态机、滚动/点击/大纲导航事件与 RAII `setBuiltinSyncSuppressed(true)`。高阶滚动算法（如 `official.split-scroll-sync` 的内域严格递增双射分段线性插值）以独立官方插件形态叠加。
4. **预留渲染侧实时编辑底座 `IPreviewPaneProvider`**：
   - `PreviewPaneProviderToken`（受 `view.provider` 权限守护）允许未来 WYSIWYG 插件无缝替换分屏右侧/纯阅读区，并上报 `onEditingFocusChange(true)` 融入大纲 3 态路由；
   - `computeMinimalDiff` 采用 UTF-16 代理对安全最小差量回写，确保跨侧编辑回写 `DocumentService` 时完整保留 CM6 光标与 `Ctrl+Z` 撤销栈。

## 备选方案与否决理由（Alternatives Considered）

- **方案 B（用传统百分比滚动同步）**：只要文中有 480px 高图或大表格，单行源码对应半屏渲染，百分比同步会瞬间错位几百像素。
- **方案 C（把分屏高精度同步写死在 `builtin.editor-cm6`）**：剥夺了用户按需启用/替换滚动策略的插件化自由，也无法实证 `ISplitScrollBridge` 公开 SDK 的完备性。

## 后果与演进边界（Consequences）

- **收益**：`official.split-scroll-sync@1.0.1` 验证了零内核修改即可实现像素级双向同步与大纲三态路由；未来做渲染侧实时编辑无需推翻编辑器内核。
- **约束**：预览层任何新增块渲染器（如未来 KaTeX / Mermaid 插件）都应尽量保留根元素上的 `data-looma-line` / `data-looma-line-end` 属性以享受精准同步对齐。
