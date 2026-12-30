# Looma 当前热态交接快照（`CURRENT_STATE`）

> **维护铁律**：本文件始终只保留「此时此刻」的最新状态（严格 ≤ 180 行）。每完成一个版本/里程碑覆写刷新，历史细节归档至 [archive/MILESTONES.md](archive/MILESTONES.md)。  
> **最后更新**：2026-12-30（`v1.1.0` 正式发版后 + 长期记忆库上线）

---

## 1. 三仓库线上版本与健康状态

| 仓库                         | 本地路径                                          |       当前版本 / Tag       |            最新基线 Commit            |                GitHub Actions CI                 |
| :--------------------------- | :------------------------------------------------ | :------------------------: | :-----------------------------------: | :----------------------------------------------: |
| **`Looma`**（主程序）        | `D:\Tool\self-using_Tools\Looma`                  |        **`v1.1.0`**        | `fc0e216`（`v1.1.0`）+ 记忆库文档提交 | CI `#52750455015` ✅ · Release `#52750475520` ✅ |
| **`looma-official-plugins`** | `D:\Tool\self-using_Tools\looma-official-plugins` | `split-scroll-sync-v1.0.1` |               `d065876`               |        Validate & Pack `#52712256422` ✅         |
| **`looma-registry`**         | `D:\Tool\self-using_Tools\looma-registry`         |     `schemaVersion: 1`     |               `f985d4f`               |       Validate Registry `#52749146958` ✅        |

- **公开 Release 下载**：`https://github.com/Jasper-Zou/Looma/releases/tag/v1.1.0`（9 项三端产物含 `SHA256SUMS.txt`）
- **插件 SDK ABI 版本**：`LOOMA_SDK_API_VERSION = '1.0.0'`（`packages/plugin-sdk` 保持 `1.0.0` 向后兼容所有 `^1.0.0` 插件）

---

## 2. 当前已验证质量门禁基线

- **主仓静态门禁**：`pnpm memory:check` / `pnpm format:check` / `pnpm typecheck`（`strict: true`）/ `pnpm lint` → **0 错误 0 警告**
- **主仓单元测试（Vitest）**：14 个测试文件，**89 / 89** 全绿（含安全边界、VFS、ZIP 安装器、IPv6/SSRF、全块行号、Emoji 代理对）
- **主仓真机 E2E（Playwright for Electron）**：**19 / 19** 全绿（覆盖冷启动 CLI/DeepLink、4 模式编辑、Zen 整壳、活文档按钮/画板、生产 VFS 边界、完整插件市场闭环、真实 `official.split-scroll-sync@1.0.1` 分屏对齐与大纲真实 DOM 点击）
- **官方插件单测**：`looma-official-plugins` `node --test` → **5 / 5** 全绿（含文末不对称高图双射与平台去重）
- **跨层隔离红线**：`plugins/*` → `@looma/kernel` 静态扫描 **0 违规**

---

## 3. 现役插件全景清单（共 17 个）

### 内置核心工作台插件（12 个，位于 `Looma/plugins/builtin-*`）

1. `builtin.workbench-shell` — 默认无边框浮岛工作台外壳（可被整壳插件替换）
2. `builtin.document-commands` — 与外壳解耦的无头文档生命周期命令集
3. `builtin.editor-cm6` — CodeMirror 6 四态融合编辑器 + 全块级行号预览 + `ISplitScrollBridge` + `IPreviewPaneProvider` 底座
4. `builtin.sidebar-explorer` — 静默手风琴三段侧栏（已打开 / 文件夹 / 全局唯一稳定大纲）
5. `builtin.command-palette` — 全局命令面板 (`Ctrl+Shift+P`) 与快速跳文件 (`Ctrl+P`)
6. `builtin.find-replace` — 四态统一查找替换浮层（含 ReDoS 防护）
7. `builtin.theme-system` — 6 大色系 × 3 模式（18 套主题）+ 像素级外观微调
8. `builtin.keybindings` — 可视化快捷键管理器（严格区分主动解绑与恢复默认）
9. `builtin.settings-center` — 动态设置中心 + F9 织机配方导入导出
10. `builtin.plugin-manager` — 插件管理中心（启停、本地目录热重载、离线卸载、外壳置顶、安全模式）
11. `builtin.i18n` — `zh-CN` / `en-US` 运行时双语切换（含命令/快捷键/设置/OS 对话框全覆盖）
12. `builtin.session-guard` — 会话恢复、自动保存、崩溃草稿快照、外部变更提醒与关闭守卫

### 内置官方扩展 & 灵活度示范插件（4 个，位于 `Looma/plugins/`）

13. `official.marketplace` — 官方 GitHub 插件市场（默认启用；禁用后软件恢复 100% 纯离线）
14. `example.shell-zen` — 平面 A 示范：一键整壳接管为沉浸式禅写作模式
15. `example.inline-actions` — 平面 C 示范：块级多按钮工具栏 + 行内状态胶囊 + `Ctrl+Z` 撤销
16. `example.inline-sketch` — 平面 C + D 示范：Living Markdown `.draw.svg` 正文内矢量画板

### 线上可一键安装的官方市场插件（1 个，位于 `looma-official-plugins`）

17. `official.split-scroll-sync`（**`v1.0.1`**）— 左右分屏严格分段线性双射同步滚动、独立点击定位开关、大纲 3 态智能路由、敲字 0 次状态栏 DOM 变异、完整中英双语

---

## 4. 下一步立即推进方向（详见 [ROADMAP.md](ROADMAP.md)）

1. **V1.2 高频官方插件批次**：在 `looma-official-plugins` 中以纯插件零内核改动落地高频实用扩展（候选：数学公式 KaTeX + Mermaid 图表渲染、Markdown 表格可视化编辑、多格式导出 HTML/PDF、文档字数/阅读时长统计等，开工前先由产品负责人点菜确认）。
2. **渲染侧实时编辑（WYSIWYG Preview Editing）**：底座 `IPreviewPaneProvider` + `ISplitScrollBridge` + `computeMinimalDiff`（UTF-16 代理对安全）已于 `v1.1.0` 就绪，可作为独立插件探索落地。
3. **生态演进**：保持 `packages/kernel` 极简纯洁，优先通过外部插件验证并扩展能力边界。
