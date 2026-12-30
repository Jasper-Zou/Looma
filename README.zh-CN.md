<div align="center">
  <img src="assets/logo.svg" alt="Looma Logo" width="88" height="88" />
  <h1>Looma</h1>
  <p><strong>高颜值、彻底「All is Plugin」插件化架构的跨平台开源 Markdown 编辑器与活文档写作空间</strong></p>
  <p>
    <a href="README.md">English</a> ·
    <a href="docs/ARCHITECTURE.md">架构设计</a> ·
    <a href="docs/PLUGIN_AI_SPEC.md">AI 插件开发规范</a> ·
    <a href="CONTRIBUTING.md">参与贡献</a> ·
    <a href="CHANGELOG.md">更新日志</a>
  </p>
  <p>
    <a href="https://github.com/Jasper-Zou/Looma/actions/workflows/ci.yml"><img src="https://github.com/Jasper-Zou/Looma/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <img src="https://img.shields.io/badge/license-MIT-5E6AD2.svg" alt="License: MIT" />
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-10B981.svg" alt="Platforms" />
    <img src="https://img.shields.io/badge/architecture-All%20is%20Plugin-7C86F7.svg" alt="All is Plugin" />
    <img src="https://img.shields.io/badge/markdown-CommonMark%20%2F%20GFM-0F172A.svg" alt="CommonMark / GFM" />
  </p>
</div>

---

**Looma**（源自 _Loom_ 织机）是一款从零以**极简微内核 + 彻底插件化**打造的开源跨平台桌面端 Markdown 编辑器。默认严格遵循标准 **CommonMark / GFM**，绝不向你的 `.md` 文档注入私有污染语法；同时，从状态栏按钮、正文交互微件、原位矢量画板，直至**整个窗口的外观与顶层布局外壳本身**，全部以插件形式经由同一套公开 `@looma/plugin-sdk` 组装而成。

<div align="center">
  <img src="docs/screenshots/hero-light-live.png" alt="Looma 浅色单栏实时预览与活文档演示" width="100%" />
  <p><em>曜石靛紫 · 浅色模式：单栏实时预览、静默三段手风琴侧栏、行内状态胶囊、<code>:::actions</code> 交互操作栏与原位 <code>.draw.svg</code> 矢量画板。</em></p>
</div>

---

## 核心特性

- **四平面彻底「All is Plugin」微内核架构** — `packages/kernel` 零硬编码业务 UI 与 Markdown 逻辑；全部 12 个基础内置插件（含与 UI 外壳解耦的无头命令插件 `builtin.document-commands`）、3 个灵活度示范插件与第三方外部插件共用同一套公开 `@looma/plugin-sdk`（无后门 API），并内置运行时 `manifest.capabilities` 权限隔离、多文件 `looma-plugin://` ESM 加载与单插件崩溃自动熔断。
- **默认标准 Markdown，活文档优雅降级** — 严格保真原始换行符（`CRLF`/`LF`）与行尾硬换行；交互式活文档能力由插件按需注入并遵守 Living Markdown 规范（例如原位矢量画图保存为合法独立的 `.draw.svg` 并以标准 `![](...)` 引用，传到 GitHub 或其他编辑器依然清晰呈现）。
- **四态融合 CodeMirror 6 编辑器** — 支持**实时预览（Live Preview）/ 左右分屏 / 纯源码 / 纯阅读**一键切换，切标签、切模式、甚至切换整窗外壳都不丢失光标位置与 `Ctrl+Z` 撤销历史。
- **6 大精选色系 × 3 种明暗模式 + 五层视觉 Token 引擎** — 内置 _曜石靛紫 / 极光青翠 / 暖铜陶韵 / 钴蓝精工 / 暮樱绯霞 / 墨玉极简_ × _浅色 / 深色 / 护眼_ 共 18 套预设主题，并提供可视化外观微调面板（正文 `11px–36px` 超宽字号、界面 `11px–24px` 全局缩放、行高、版心、主题 CSS 导出）与可一键分享的 **织机配方（Profiles）**。
- **安装版 & 绿色便携版一体双生** — 同一份二进制支持两种形态：在程序同级目录放置 `portable` 标志文件（或 `UserData/` 文件夹）即自动进入零注册表绿色便携模式，否则遵循系统标准用户目录。
- **100% 本地离线纯净** — 无遥测、无强制登录、无捆绑云服务；仅预留标准 `IAIProvider` 接口供有需要的用户以插件形式自行挂载。

---

## 实机界面预览

### 深色左右分屏（YAML Frontmatter 卡片 · 对齐 GFM 表格 · 语法高亮 · 脚注）

<img src="docs/screenshots/dark-split-preview.png" alt="Looma 曜石靛紫深色分屏预览" width="100%" />

### 平面 A · 整窗外壳无缝重构（`example.shell-zen` 禅模式 + 暖铜陶韵护眼主题）

任意插件均可注册更高优先级的 `IWorkbenchShell` 彻底重构整个窗口界面，切换外壳时自动保留全部已打开文档、光标与撤销栈；若第三方外壳异常崩溃，内核自动安全回退到默认外壳。

<img src="docs/screenshots/zen-shell-plane-a.png" alt="Looma 平面 A 整壳替换禅模式" width="100%" />

### 外观与排版微调面板（18 套预设主题 + 五层 CSS Token 引擎）

<img src="docs/screenshots/appearance-customizer.png" alt="Looma 设置中心与外观排版微调" width="100%" />

---

## 四平面架构总览

| 扩展平面                  | 核心扩展契约                                                           | 插件可实现的能力                                                                                                                  | V1.0 内置 / 实证插件                              |
| :------------------------ | :--------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------ |
| **平面 A · 整壳与布局**   | `IWorkbenchShell`、`ILayoutEngine`                                     | 彻底接管整窗界面或声明式布局蓝图，切壳不丢文档状态，异常自动熔断回退                                                              | `builtin.workbench-shell`、`example.shell-zen`    |
| **平面 B · 工作台插槽**   | `ISlotRegistry`、`IContextMenuService`                                 | 向标题栏、侧栏、状态栏、命令面板、设置中心与全局主题右键菜单注入/排序/替换项                                                      | 全部 11 个 `builtin.*` 基础插件                   |
| **平面 C · 正文流交互**   | `IBlockWidgetProvider`、`IInlineWidgetProvider`、`DocumentTransaction` | 块级交互组件（`:::actions`）、行内胶囊（`[status:DONE]`）、原位画板、`/` 斜杠菜单、划词气泡、装订线按钮，统一接入 `Ctrl+Z` 撤销栈 | `example.inline-actions`、`example.inline-sketch` |
| **平面 D · 多视角与系统** | `IViewProvider`、`IVfsService`、`IWorkspaceIndexService`               | 同一 `.md` 多视角或接管 `.draw.svg` 等任意文件、跨平台防 `EBUSY` 监听读写、工作区共享增量索引                                     | `builtin.editor-cm6`、`example.inline-sketch`     |

> 完整微内核设计请见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。不懂前端也没关系——直接把 [docs/PLUGIN_AI_SPEC.md](docs/PLUGIN_AI_SPEC.md) 交给任意 AI 助手，即可生成零构建、可直接放入 Looma 热重载的外部插件。

---

## 下载安装与绿色便携版

前往 [GitHub Releases](https://github.com/Jasper-Zou/Looma/releases) 下载对应平台产物（每次推送 `v*` 标签由 GitHub Actions 自动构建发布）：

- **Windows**：
  - 安装版：`Looma-Setup-<version>-win-x64.exe`（NSIS 向导安装，支持自定义安装路径与 `.md` / `.draw.svg` 关联）
  - 绿色便携版：`Looma-<version>-win-x64-portable.zip`（解压即用，内置 `portable` 标志，零注册表写入，所有配置、草稿与插件均保存在同级 `UserData/` 目录）
- **macOS**：`Looma-<version>-mac-arm64.dmg`（Apple Silicon） / `Looma-<version>-mac-x64.dmg`（Intel）
- **Linux**：`Looma-<version>-linux-x64.AppImage` 或 `.deb`

> **首次启动说明（未商业签名的开源构建）**：当前 GitHub Releases 自动构建产物暂未购买商业代码签名证书。
>
> - **Windows**：若 SmartScreen 提示「Windows 已保护你的电脑」，点击 **「更多信息」→「仍要运行」** 即可。
> - **macOS**：若系统 Gatekeeper 提示「已损坏」或「无法验证开发者」，在终端执行 `xattr -cr /Applications/Looma.app`（或在 Finder 中右键应用选择「打开」）即可放行。

### 加载外部插件（免编译、支持多文件热重载）

将包含 `manifest.json` 与标准 ES Module `index.js`（支持同目录相对路径 `import './helper.js'` 多文件拆分）的插件文件夹放入 `<UserData>/plugins/<plugin-id>/`，或在「插件管理」中点击「加载本地外部插件目录」即可直接启用并一键热重载。最小零构建插件模板见 [templates/plugin-starter/](templates/plugin-starter/)。

---

## 本地开发与构建指南

### 环境依赖

- **Node.js** `>= 20`（推荐 22 / 24 LTS）
- **pnpm** `>= 10`

### 常用命令

```bash
# 1. 安装依赖
pnpm install

# 2. 开发模式一键启动（支持热更新）
pnpm dev

# 3. 跑通完整质量门禁（严格类型检查 + Lint + 单元测试）
pnpm verify

# 4. 构建 SDK 与桌面端生产产物
pnpm build

# 5. 本地预览运行生产包
pnpm start

# 6. 运行 Playwright 真机 Electron 端到端测试
pnpm test:e2e

# 7. 本地打包桌面安装包
pnpm package:win    # Windows 安装版 (.exe) + 绿色便携版 (.zip)
pnpm package:mac    # macOS DMG + ZIP（需在 macOS 下运行）
pnpm package:linux  # Linux AppImage + deb（需在 Linux 下运行）
```

---

## 演进路线图

- **V1.0（当前版本）**：L0 微内核、公开 `@looma/plugin-sdk`、11 个基础工作台内置插件、3 个四平面灵活度实证插件、零构建外部插件热加载、三端 CI/Release 自动化发布与绿色便携版。
- **V1.1（下一阶段）**：首个官方扩展插件 **GitHub 插件市场**（`official.marketplace` + 轻量 `looma-registry` 索引仓库），以及按需安装的官方生态插件（KaTeX 公式、Mermaid 图表、多格式导出、思维导图/演示视角等）。

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
