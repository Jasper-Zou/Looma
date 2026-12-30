# Looma 代码与三仓精准导航地图（`SYSTEM_MAP`）

> **用途**：让任意 AI 在 1 轮内精准定位子系统源码与测试位置，避免全仓盲搜。  
> **规则**：涉及跨仓库文件时用反引号路径或 GitHub URL 标注；主仓内路径均为相对链接，由 `pnpm memory:check` 自动守护零死链。

---

## 1. 主仓 `Looma` Monorepo 顶层分层

```text
Looma/
├── packages/
│   ├── plugin-sdk/      # L1 唯一公开契约层（纯接口 + Token + Markdown 边界工具，零外部运行时依赖）
│   ├── kernel/          # L0 极简微内核（注册表、生命周期、能力代理、VFS、安全 ZIP 安装器，零 UI 硬编码）
│   └── ui-kit/          # 共享 React 渲染辅助（useLoomaRevision、6×3 预设色盘数据、DomOrReact 桥）
├── apps/desktop/        # Electron 桌面宿主机（main / preload / renderer bootstrap + 打包配置）
├── plugins/             # 12 builtin-* + 1 official-marketplace + 3 example-*（全部严禁 import @looma/kernel）
├── assets/              # 矢量 Logo 源（logo.svg / logo-app-icon.svg）+ 跨平台图标生成脚本
├── templates/           # 零构建外部插件最小脚手架 templates/plugin-starter/
├── scripts/             # 工程自动化校验脚本（含 check-memory.mjs）
├── tests/               # tests/unit/（Vitest）+ tests/e2e/（Playwright for Electron）
└── docs/                # ARCHITECTURE / PLUGIN_AI_SPEC / PROJECT_MEMORY / memory/
```

---

## 2. 按子系统精准定位表（Subsystem → File & Key Symbols）

### L1 · 公开 SDK (`packages/plugin-sdk/src/`)

- **服务容器与令牌**：[services.ts](../../packages/plugin-sdk/src/services.ts) — `IServiceRegistry`, `createServiceToken`
- **插件生命周期与权限声明**：[plugin.ts](../../packages/plugin-sdk/src/plugin.ts) — `LOOMA_SDK_API_VERSION`, `PluginManifest`, `PluginCapability`, `PluginContext`, `IPlugin`, `IPluginManager`
- **桌面宿主机与模态/工作区令牌**：[host-services.ts](../../packages/plugin-sdk/src/host-services.ts) — `DesktopBridgeToken`, `PluginManagerToken`, `WorkspaceServiceToken`, `ModalHostToken`, `IDesktopHostBridge`
- **文档模型、正文扩展、分屏滚动桥与预览底座**：[document.ts](../../packages/plugin-sdk/src/document.ts) — `IDocumentService`, `DocumentTransaction`, `IDocumentExtensionRegistry`, `IMarkdownPipeline`, `ISplitScrollBridge`, `SplitScrollBridgeToken`, `IPreviewPaneProvider`, `PreviewPaneProviderToken`
- **工作台平面 A/B**：[workbench.ts](../../packages/plugin-sdk/src/workbench.ts) — `IWorkbenchShell`, `ILayoutEngine`, `ISlotRegistry`, `IContextMenuService`
- **视觉令牌与主题**：[styles.ts](../../packages/plugin-sdk/src/styles.ts) — `IStyleTokenService`, `StyleTokenName`, `ThemePreset`
- **插件市场契约**：[marketplace.ts](../../packages/plugin-sdk/src/marketplace.ts) — `MarketplaceRegistryIndex`, `MarketplacePluginEntry`, `MarketplaceInstallRequest`, `LocalZipInspectResult`
- **Markdown 边界铁律纯函数**：[markdown-rules.ts](../../packages/plugin-sdk/src/markdown-rules.ts) — `extractFrontmatter`, `extractFootnotes`, `parseFenceTransition`, `computeFenceMarker`, `buildLinkInsertion`, `isDocumentDirty`, `normalizePathKey`

### L0 · 微内核 (`packages/kernel/src/`)

- **内核总装**：[kernel.ts](../../packages/kernel/src/kernel.ts) — `createKernel()`
- **插件生命周期与熔断**：[plugin-manager.ts](../../packages/kernel/src/plugin-manager.ts) — 拓扑排序、安全模式、热重载、故障计数
- **运行时能力权限代理**：[capability-guard.ts](../../packages/kernel/src/capability-guard.ts) — 按 `manifest.capabilities` 包装外部插件 `PluginContext`
- **注册表核心**：[service-registry.ts](../../packages/kernel/src/service-registry.ts)（含 `pin` 仲裁）、[command-registry.ts](../../packages/kernel/src/command-registry.ts)、[keybinding-service.ts](../../packages/kernel/src/keybinding-service.ts)、[slot-registry.ts](../../packages/kernel/src/slot-registry.ts)、[context-menu-service.ts](../../packages/kernel/src/context-menu-service.ts)、[context-key-service.ts](../../packages/kernel/src/context-key-service.ts)、[event-bus.ts](../../packages/kernel/src/event-bus.ts)
- **整壳与样式**：[shell-host.ts](../../packages/kernel/src/shell-host.ts)、[layout-engine.ts](../../packages/kernel/src/layout-engine.ts)、[style-token-service.ts](../../packages/kernel/src/style-token-service.ts)
- **文档/索引/配方/深链**：[document-service.ts](../../packages/kernel/src/document-service.ts)、[doc-extension-bridge.ts](../../packages/kernel/src/doc-extension-bridge.ts)、[workspace-index-service.ts](../../packages/kernel/src/workspace-index-service.ts)、[profile-service.ts](../../packages/kernel/src/profile-service.ts)、[deep-link-service.ts](../../packages/kernel/src/deep-link-service.ts)、[support-services.ts](../../packages/kernel/src/support-services.ts)（`I18nService` 分层叠加）
- **Node 宿主机专用模块**（入口 [node.ts](../../packages/kernel/src/node.ts)）：
  - [vfs-node.ts](../../packages/kernel/src/vfs-node.ts) — 异步 VFS、防 Windows `EBUSY` 监听释放、双形态便携探测
  - [vfs-auth.ts](../../packages/kernel/src/vfs-auth.ts) — 主进程路径白名单与 `realpathSync` 防符号链接逃逸
  - [marketplace-installer.ts](../../packages/kernel/src/marketplace-installer.ts) — 零依赖安全 ZIP 解析/预检/安装/回滚、严格插件 ID 校验、`isPrivateOrLoopbackHost`、SemVer 2.0.0 预发布比较

### Electron 桌面宿主机 (`apps/desktop/`)

- **主进程**：[apps/desktop/src/main/index.ts](../../apps/desktop/src/main/index.ts) — `looma-plugin://~g<N>` 代际协议、3 种 `AppUserModelID`、`nativeImage` 窗口图标、CSP、`sandbox: true`、VFS IPC、手动逐跳抗 SSRF 下载器、两段式本地 `.zip` 安装 IPC
- **一次性 Preload 桥**：[apps/desktop/src/preload/index.ts](../../apps/desktop/src/preload/index.ts) — `__loomaClaimDesktopBridge()` 一次性认领
- **渲染进程启动器**：[apps/desktop/src/renderer/main.tsx](../../apps/desktop/src/renderer/main.tsx)、[apps/desktop/src/renderer/KernelRoot.tsx](../../apps/desktop/src/renderer/KernelRoot.tsx)（`SlotItemBoundary` + `ShellErrorBoundary` + 全局快捷键分发）、[apps/desktop/src/renderer/ipc-bridges.ts](../../apps/desktop/src/renderer/ipc-bridges.ts)
- **打包与图标**：[apps/desktop/electron-builder.yml](../../apps/desktop/electron-builder.yml)、[apps/desktop/scripts/pack-portable-win.mjs](../../apps/desktop/scripts/pack-portable-win.mjs)、[assets/scripts/generate-icons.mjs](../../assets/scripts/generate-icons.mjs)

### 核心业务插件 (`plugins/`)

- **编辑器与全块行号预览**：
  - [plugins/builtin-editor-cm6/src/index.tsx](../../plugins/builtin-editor-cm6/src/index.tsx) — CM6 封装、`EditorStateCache`、`SplitScrollBridgeImpl`、`CustomPreviewPaneHost`、`computeMinimalDiff`
  - [plugins/builtin-editor-cm6/src/live-preview.ts](../../plugins/builtin-editor-cm6/src/live-preview.ts) — Lezer AST 隐藏与平面 C 块/行内微件
  - [plugins/builtin-editor-cm6/src/preview-pane.tsx](../../plugins/builtin-editor-cm6/src/preview-pane.tsx) — `annotateTokensWithSourceLines`、缓存叶子节点 `getBlockAnchors`、Frontmatter/Footnote/代码高亮/安全本地图片
- **工作台与管理插件**：[builtin-workbench-shell](../../plugins/builtin-workbench-shell/src/index.tsx)、[builtin-document-commands](../../plugins/builtin-document-commands/src/index.tsx)、[builtin-sidebar-explorer](../../plugins/builtin-sidebar-explorer/src/index.tsx)、[builtin-plugin-manager](../../plugins/builtin-plugin-manager/src/index.tsx)、[official-marketplace](../../plugins/official-marketplace/src/index.tsx)、[builtin-settings-center](../../plugins/builtin-settings-center/src/index.tsx)、[builtin-command-palette](../../plugins/builtin-command-palette/src/index.tsx)、[builtin-keybindings](../../plugins/builtin-keybindings/src/index.tsx)、[builtin-find-replace](../../plugins/builtin-find-replace/src/index.tsx)、[builtin-theme-system](../../plugins/builtin-theme-system/src/index.tsx)、[builtin-i18n](../../plugins/builtin-i18n/src/index.ts)、[builtin-session-guard](../../plugins/builtin-session-guard/src/index.tsx)
- **三示范插件**：[example-shell-zen](../../plugins/example-shell-zen/src/index.tsx)、[example-inline-actions](../../plugins/example-inline-actions/src/index.ts)、[example-inline-sketch](../../plugins/example-inline-sketch/src/index.ts)

### 测试与 CI (`tests/`, `.github/workflows/`)

- **单元测试**：`packages/*/test/*.test.ts` + `tests/unit/*.test.ts`（重点：[v11-marketplace.test.ts](../../tests/unit/v11-marketplace.test.ts)、[v11-split-scroll.test.ts](../../tests/unit/v11-split-scroll.test.ts)）
- **真机 Electron E2E**：[tests/e2e/looma.spec.ts](../../tests/e2e/looma.spec.ts)（7 项核心）+ [tests/e2e/audit-regressions.spec.ts](../../tests/e2e/audit-regressions.spec.ts)（12 项审计与 V1.1 回归）
- **CI / Release**：[.github/workflows/ci.yml](../../.github/workflows/ci.yml)、[.github/workflows/release.yml](../../.github/workflows/release.yml)

---

## 3. 两个伴生 GitHub 仓库地图

1. **`Jasper-Zou/looma-official-plugins`**（本地 `D:\Tool\self-using_Tools\looma-official-plugins`）
   - `plugins/official-split-scroll-sync/`：`manifest.json`、`anchor-math.js`（纯数学双射模块）、`index.js`（动态桥接重绑 + `lastUiSig` 零变异 + rAF + 双语 `i18n`）、`styles.css`
   - `scripts/pack-plugin.mjs`：确定性 ZIP + `.sha256` 打包脚本
   - `tests/anchor-math.test.mjs`：Node 原生 `node:test` 单元测试
   - `.github/workflows/release-plugin.yml`：分支/PR 全量校验，Tag `<slug>-v*` 仅打包并上传目标插件
2. **`Jasper-Zou/looma-registry`**（本地 `D:\Tool\self-using_Tools\looma-registry`）
   - `registry.json`：市场静态索引目录（`schemaVersion: 1`，根字段 `updatedAt`）
   - `scripts/validate-registry.mjs`：零依赖 PR 安检脚本（`official` 白名单、累计 20 MB ZIP 炸弹防护、入口/样式/`apiVersion`/权限核验、逐跳 HTTPS/抗 SSRF）
   - `.github/workflows/validate-registry.yml`：推送与 PR 自动运行线上校验
