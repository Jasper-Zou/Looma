# Looma 中长期产品演进与 Backlog（`ROADMAP`）

> **定位**：记录 V1.2 及以后超长期演进方向与架构护栏。原则：**能用纯外部插件实现的，绝不写进微内核**；每个新阶段开工前必须由产品负责人挑选范围并确认方案。

---

## 1. 已交付里程碑速览

- **V1.0.0**：四平面微内核 + `@looma/plugin-sdk` + 11 个基础插件 + 3 个灵活度示范插件 + 三端自动化发版。
- **V1.0.1**：三阶段安全/性能/架构纯化 + 一次性 Preload 桥 + 运行时 `capabilities` 代理 + 主进程 VFS 边界 + `looma-plugin://` 多文件 ESM。
- **V1.1.0**：官方 GitHub 插件市场（`official.marketplace`）+ 伴生双仓（`looma-official-plugins` / `looma-registry`）+ 首发高频插件 `official.split-scroll-sync@1.0.1` + 全块级行号与 `ISplitScrollBridge` / `IPreviewPaneProvider` 底座 + Windows 32-bit DIB 图标根治 + 两轮红队 16+2 项缺陷全清零。

---

## 2. V1.2 · 高频实用官方插件矩阵（纯插件，零内核修改优先）

> 产品负责人明确要求：**现阶段优先做高频刚需实用功能，娱乐类功能放到后期**。

| 候选官方插件                                           | 目标平面 / 扩展点                                      | 核心价值                                                                                             |                                 底座就绪度                                  |
| :----------------------------------------------------- | :----------------------------------------------------- | :--------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------: |
| **`official.math-mermaid`**（数学公式 + 图表）         | 平面 C/D：`IMarkdownPipeline` + `IBlockWidgetProvider` | 标准 `$...$` / `$$...$$`（KaTeX）与 ` ```mermaid ` 实时预览与分屏渲染，严格保护代码块内 `$` 不误触发 | ✅ 底座已就绪（`IMarkdownPipeline` 4 阶段 + `extractFrontmatter` 行号守恒） |
| **`official.export-studio`**（HTML / PDF / Word 导出） | 平面 D：`IExportProvider` + 命令/菜单插槽              | 导出带当前 `--looma-*` 主题样式的独立 HTML（内嵌本地图片/SVG）及原生 `printToPDF` 导出               |            ⚠️ 需评估主进程是否补充受控 `printToPDF` 宿主桥接方法            |
| **`official.table-editor`**（表格可视化快捷编辑）      | 平面 C：`IBlockWidgetProvider` + `DocumentTransaction` | 增删行列、列对齐切换、Tab 跳格，底层 100% 输出标准 GFM 表格与 `<br>` 换行                            |                                ✅ 底座已就绪                                |
| **`official.writing-stats`**（写作统计与大纲阅读时长） | 平面 B：`statusbar` 插槽 + `documents` 服务            | 精确中英文混排字数、字符数、预计阅读时长与选中字数统计（严守零抖动节流）                             |                                ✅ 底座已就绪                                |
| **`official.image-tools`**（图片本地化与压缩管理）     | 平面 C/D：`vfs.write` + `docExtensions`                | 远程图一键下载本地化、未引用图片清理、拖拽缩放                                                       |                                ✅ 底座已就绪                                |

---

## 3. V1.3 · 渲染侧实时编辑（WYSIWYG Preview Editing）

- **用户已明确提出该远期方向**，且在 `v1.1.0` 已专门预留全部关键底座（详见 [ADR-0003](adr/ADR-0003-living-markdown-and-preview-editor-base.md)）：
  - `PreviewPaneProviderToken`（`IPreviewPaneProvider`）：外部插件声明 `view.provider` 即可无缝接管分屏右侧或纯阅读区，挂载所见即所得编辑器；
  - `SplitScrollBridgeToken`（`ISplitScrollBridge`）：已内置 `activeEditingPane: 'editor' | 'preview' | null`，大纲点击已自动区分「左侧编辑 / 右侧编辑 / 均未编辑」三态路由；
  - `computeMinimalDiff`：已具备 UTF-16 代理对安全保护，支持外部双向编辑回写 `DocumentService` 时保留 CM6 光标与 `Ctrl+Z` 撤销栈。
- **待攻克关键设计**（开工前需专项评审）：
  - 选型双向 Markdown↔富文本引擎（如 ProseMirror / Milkdown / TipTap 封装为独立外部插件或按需加载包），严格保证 **CommonMark/GFM 零脏化回写**（不乱改原始空白、列表符号、围栏长度与脚注）。

---

## 4. V2.0+ · 多视角活文档与可选生态

- **多视角 `IViewProvider` 插件**：同一份 `.md` 文件挂载「思维导图视角（Mindmap）」、「幻灯片演示视角（Slides / Marp 风格）」、「自由白板视角（Canvas）」。
- **可选 `IAIProvider` 扩展插件**：严格遵循「不装任何 AI 插件时软件 100% 本地离线纯净」铁律，以插件形式支持本地 Ollama 或自定义 OpenAI/Gemini 兼容端点。
- **插件市场体验增强**：插件截图预览、更新日志展示、版本回退选择、社区多索引源订阅。

---

## 5. 架构非目标与护栏（Explicit Non-Goals）

1. **绝不在微内核硬编码特定业务功能**：哪怕是极高频的 KaTeX / Mermaid / 表格 / 导出，只要 SDK 能承载，就必须做成可卸载/可替换的插件。
2. **绝不引入破坏标准 Markdown 的私有格式**：打开任意 `.md` 放进 GitHub / VS Code / Typora 都必须干净可读。
3. **绝不破坏「绿色便携 + 标准安装双形态」**：任何新功能产生的数据必须统一走 `userData` / `UserData/` 抽象，绝不硬编码写系统注册表或跨目录污染。
4. **绝不为图省事放宽安全边界**：不重新暴露全局 IPC、不关 `sandbox: true`、不放宽 `manifest.capabilities` 或市场重定向/哈希校验。
