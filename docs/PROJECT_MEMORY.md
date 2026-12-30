# Looma · 项目持久化架构记忆（Project Memory）

> **用途**：本项目唯一权威决策与演进记忆文件，供跨会话续研、新成员/AI 接手与防回归核对使用。每完成一个里程碑须同步更新「里程碑进度」与「关键变更记录」。

---

## 1. 产品定位与协作契约

- **项目名称**：**Looma**（源自 _Loom_ 织机，寓意用插件自由编织个人写作空间与交互式活文档）
- **仓库根目录**：`D:\Tool\self-using_Tools\Looma`
- **开源协议**：MIT
- **目标平台**：Windows（安装版 + 绿色便携版双形态）+ macOS（DMG）+ Linux（AppImage / deb）
- **只读参考原型**：`D:\Tool\self-using_Tools\MarkPad-1.0.0`（**严禁修改任何文件**）
- **沟通规则**：产品负责人熟悉 C++ / 少量 Python，不写前端代码。沟通采用通俗语言 + C++ 概念类比；严格按 M0–M4 里程碑门禁推进，每阶段必须先跑通全部自动化验证后再汇报等待验收确认。

---

## 2. 已锁定的视觉与技术决策

### 2.1 品牌 Logo 与色彩系统

- **Logo 形态**：**方案 A · 交织几何 `L` 丝带徽标**（一条 C1 连续折叠 8 字形丝带在单一 90° 正交点一上一下自然交织成抽象 `L`，统一坐标系渐变 + 折带微影，缩至 16×16 仍锐利无接缝）。
  - 透明矢量源文件：[assets/logo.svg](../assets/logo.svg)
  - 桌面端深色圆角应用图标源文件：[assets/logo-app-icon.svg](../assets/logo-app-icon.svg)
  - 生成图标产物目录：`assets/icons/`（`icon.ico`、`icon.icns`、`icon-16..1024.png`）
- **出厂默认主色**：**P1 曜石靛紫（Obsidian Indigo）**（`#5E6AD2` / `#7C86F7`）。
- **全量内置 6 大色系 × 3 种明暗模式（共 18 套预设主题 Token）**：
  1. `obsidian-indigo`（P1 曜石靛紫）
  2. `nordic-teal`（P2 极光青翠）
  3. `atelier-copper`（P3 暖铜陶韵）
  4. `cobalt-precision`（P4 钴蓝精工）
  5. `rose-quartz`（P5 暮樱绯霞）
  6. `monochrome-ink`（P6 墨玉极简）
  - 每套色系均内置 `light`（浅色）/ `dark`（深色）/ `eyecare`（护眼）三态，且通过五层 `IStyleTokenService` 允许插件与用户覆盖文字/语法色、字号、行高、版心、面板背景/尺寸/圆角/紧凑度。

### 2.2 锁定的技术栈

- **桌面壳**：Electron + TypeScript（全程 `strict: true`）
- **工程管理**：pnpm Monorepo（`packages/` + `apps/` + `plugins/`）+ `electron-vite` + `electron-builder`
- **UI 层**：React + TypeScript + Tailwind CSS（全部配色与几何尺寸通过 `--looma-*` CSS 变量 Token 驱动）
- **默认编辑器内核**：CodeMirror 6（通过可插拔 `IViewProvider` / `IEditorProvider` 封装；支持「单栏实时预览 Live Preview / 左右分屏 / 纯源码 / 纯阅读」模式自由切换）
- **文档底线**：**默认严格标准 CommonMark / GFM Markdown**，零私有语法污染；一切交互组件（按钮、画板、表单等）由插件按需注入并遵守 Living Markdown 优雅降级原则（如 `.draw.svg` 合法高清矢量图 + 标准 `![](...)` 引用）。
- **验证门禁**：`tsc --noEmit` + ESLint + Prettier + Vitest（单测）+ Playwright for Electron（真机 E2E）

---

## 3. 四平面 “All is Plugin” 核心架构与 F1–F11 全纳入清单

> **核心铁律**：`packages/kernel` 严禁硬编码具体业务 UI 或 Markdown 功能；所有 12 个基础内置插件（含与 UI 外壳解耦的无头命令插件 `builtin.document-commands`）、3 个示范插件与第三方外部插件一律只依赖公开的 `@looma/plugin-sdk`（零后门 API），且外部插件受运行时 `manifest.capabilities` 权限代理与 `looma-plugin://` 多文件 ESM 安全协议约束。

- **平面 A · 整窗外壳与布局重构**：`IWorkbenchShell`、`ILayoutEngine`（声明式布局蓝图 JSON）、`ShellHost` 优先级解析 + 用户显式置顶 `pin` + React ErrorBoundary / 异步异常熔断自愈回退至默认外壳，且切壳不丢文件、光标与撤销历史。
- **平面 B · 工作台命名插槽**：`ISlotRegistry`（标题栏、左侧手风琴区、主工作区、右侧栏、状态栏、命令面板、设置中心、右键菜单），支持注入、排序、隐藏、替换与 `when` 条件显隐。
- **平面 C · 文档正文流交互原语**：`IBlockWidgetProvider`、`IInlineWidgetProvider`、`ISlashMenuItem` / 划词浮动气泡 / 行侧装订线挂点、`DocumentTransaction` 统一原子事务（统一进入 `Ctrl+Z` 撤销栈、脏标记与自动保存）。
- **平面 D · 多视角、跨平台 VFS 与扩展契约**：`IViewProvider`（支持同一 `.md` 多视角及扩展接管 `.draw.svg` 等多文件类型）、`IVfsService`（跨平台路径/EOL/二进制拦截/防 `EBUSY` 监听释放/双形态便携）、`IExportProvider`、`II18nProvider`、`IAIProvider`。
- **已全量拍板纳入 V1.0 的 F1–F11 极致灵活度能力**：
  - **F1** 五层可级联视觉令牌引擎 `IStyleTokenService`（像素级全量文字/面板/尺寸 Token）
  - **F2** 可视化「外观与排版微调面板」（滑块/取色器/导出主题 JSON/重置）
  - **F3** 多插件冲突仲裁与用户显式置顶（`pin` + 正文重叠区间唯一胜出仲裁）
  - **F4** 上下文条件表达式引擎 `IContextKeyService`（`when` 规则求值）
  - **F5** 严格标准 CommonMark/GFM 分阶段管线 `IMarkdownPipeline`
  - **F6** 插件间可选能力探测 `services.tryGet(token)`
  - **F7** 无污染文档外挂元信息存储 `IDocumentMetaStore`（Sidecar，不污染 `.md`）
  - **F8** 插件权限声明 `capabilities` + 外部本地插件一键热重载
  - **F9** 「织机配方」工作空间快照 `IProfileService`（整壳 + 布局 + 主题 + Token + 插件列表打包导入导出与一键切换）
  - **F10** 工作区共享增量索引引擎 `IWorkspaceIndexService` + `IIndexExtractor` 扩展点
  - **F11** 泛化多文件类型 `IViewProvider` + 外部 `looma://cmd/...` Deep Link 安全命令遥控协议

---

## 4. 继承自 MarkPad-1.0.0 的 22 条实战边界铁律（回归红线）

1. 严禁清洗行尾空白，保留硬换行 `` `  \n` ``。
2. 脏判断仅忽略文末尾随空行（`\n+$`）并统一换行符，防止刚打开即误标脏。
3. 读盘剥离 UTF-8 BOM 并记录原 EOL（`CRLF`/`LF`），写盘严格按原 EOL 还原。
4. 反斜杠仅在后跟 ASCII Markdown 标点时转义，保护 `\alpha`、`C:\Users`、`snake_case`、`[1]`、`2 * 3`。
5. 行内代码/围栏内容原样保真，围栏长度 = 正文最长连续反引号数 + 1（≥ 3）。
6. 公式/Frontmatter/脚注预处理严格保持总行数与源码一致，防止大纲与滚动行号漂移。
7. 表格换行写 `<br>`；`<details>` 等原生 HTML 块保真；文末块边界回溯避免吞掉 `[ref]:` 链接定义。
8. 插入链接时有选区高亮 URL、无选区高亮文字占位符。
9. 禁用 `Insert` 覆盖打字模式。
10. 40vh 底部留白加在 `.cm-content` 而非 `.cm-scroller`，杜绝 `scrollIntoView` 跳屏。
11. 块编辑提交禁止触发编辑器反向跳行。
12. 分栏拖拽使用像素 `Math.round` + 最小宽 200px 夹紧，拖拽中不逐帧重排编辑器。
13. 侧栏分区比例存百分比；大纲区全局唯一并始终跟随激活文档。
14. 重命名/移动/移入回收站前必先递归释放子树全部 `fs.watch` 句柄（根治 Windows `EBUSY`），完成后按新前缀重建监听。
15. 目录前缀替换带分隔符边界校验（防 `old-sub` 误改 `old-sub2`）。
16. 自身写盘记录 `selfWriteTimestamp`（1.6s 窗口）并刷新 `mtime`，防误报外部变更。
17. 拦截 >32MB 文件及前 8KB 含 `0x00` 的二进制文件。
18. 删除一律走系统回收站 `shell.trashItem`；新建不静默覆盖；禁止目录移入自身或子目录；目录扫描忽略 `.git`/`node_modules`/`UserData` 并限深限额。
19. 安装版与便携版一体双生：探测同级 `portable` 文件或 `UserData/`，不可写时自动回退系统标准目录。
20. 无边框自绘标题栏保留原生缩放，交互控件显式 `no-drag`；阻断 `will-navigate`，外链走 `shell.openExternal`。
21. 快捷键覆盖表以 `""` 严格表示「主动解绑」，删键才表示「恢复默认」。
22. 启动 Electron 测试时自动清洗 `ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS`；编辑单测采用逐字节等价判据。

---

## 5. 插件分发与未来“插件市场”协议（V1.1 就绪）

- **GitHub 仓库解耦拓扑**（类似 C++ `vcpkg`）：
  1. `Looma`（主程序仓库）：微内核 + `@looma/plugin-sdk` + 11 个核心内置插件 + 3 个 V1.0 示范插件（M4 统一建仓并接入 GitHub Actions 自动发版）。
  2. `looma-registry`（V1.1 轻量索引库）：仅存 `registry.json` 元数据目录，指向官方及第三方插件各自的 GitHub 仓库与 Release 资产（支持镜像源加速）。
  3. `official.marketplace`（定为 **V1.1 首个官方扩展插件**）：插件市场本身也是插件，在软件内完成 GitHub 插件的浏览、SHA-256 校验安装、原子更新与安全卸载。
- **统一外部插件包布局（M3 起生效）**：
  - 安装版与绿色便携版统一扫描 `<UserData>/plugins/<plugin-id>/`（并保留手动添加任意本地开发目录热重载）。
  - `manifest.json` 标准字段：`id`、`name`、`version`、`apiVersion` / `engines.looma`（ABI 兼容校验）、`main`、可选 `styles`、`repository`、`license`、`capabilities`。

---

## 6. 里程碑进度看板

| 里程碑                                                      | 目标范围                                                                                                                                                                                                                                                                                                                                                                                       | 当前状态           | 验证门禁                                                                                           |
| :---------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------- | :------------------------------------------------------------------------------------------------- |
| **M0**                                                      | 工程底座、Monorepo、TS/Lint/Vitest 门禁、SVG Logo 与三端图标                                                                                                                                                                                                                                                                                                                                   | ✅ 已验收          | `pnpm typecheck` + `pnpm lint` + `pnpm test` + 图标校验                                            |
| **M1**                                                      | L0 微内核 `@looma/kernel` + L1 `@looma/plugin-sdk`（含 F1–F11 全契约）                                                                                                                                                                                                                                                                                                                         | ✅ 已验收          | 严格类型检查 + Lint + 35 项核心单元测试全绿                                                        |
| **M2**                                                      | 11 个基础工作台内置插件 + Electron 桌面宿主机 + 6 色系×3 模式                                                                                                                                                                                                                                                                                                                                  | ✅ 已验收          | `pnpm verify` + `pnpm build` + 真机 Electron 窗口实测                                              |
| **M3**                                                      | 3 大灵活度实证插件 + 市场就绪外部插件热加载 + 可插拔右键菜单 + 两轮体检清零 + E2E                                                                                                                                                                                                                                                                                                              | ✅ 已验收          | 51 项单元测试 + 12 项 Playwright 真机 E2E 全绿                                                     |
| **M4**                                                      | 三端打包（Win 安装/绿色便携、Mac DMG、Linux AppImage/deb）、CI/Release、`PLUGIN_AI_SPEC`、双语文档截图                                                                                                                                                                                                                                                                                         | ✅ 已发布 `v1.0.0` | 本地实包校验 + CI/Release 工作流 + 9 项三端构建产物全绿                                            |
| **V1.0.1（Phase 1–3 + 验收清零）**                          | P0/P1/P2 全量安全/性能/可靠性治理、All-is-Plugin 纯化（CSS 下沉、无头命令解耦）、运行时 `capabilities` 权限代理、一次性 preload 桥、主进程 VFS 授权边界、`looma-plugin://` 多文件 ESM 协议、双语同步与代码分包                                                                                                                                                                                 | ✅ 已发布 `v1.0.1` | `typecheck` + `lint` + `format:check` + 73 项单测 + 17 项真机 E2E + 三端 Release 全绿              |
| **V1.1-M1（官方插件市场内核与 UI + Win 图标根治）**         | `official.marketplace` 默认启用内置官方插件（禁用恢复 100% 离线）、零依赖安全 ZIP 解压/防 Zip-Slip/防炸弹、SHA-256 校验、原子替换与自动回滚、CDN 镜像/离线 `.zip` 导入；修复 Windows ICO 32 位 DIB 与便携/开发态 `AppUserModelID` 隔离                                                                                                                                                         | ✅ 已验收          | 78 项单测 + 18 项真机 E2E 全绿                                                                     |
| **V1.1-M2（分屏精准同步滚动底座 + GitHub 双仓与首发插件）** | 全块级源码行号标注（标题/段落/嵌套列表/表格行/代码块/引用/Frontmatter/1-based 脚注）、公开 `ISplitScrollBridge` 与面向未来渲染侧实时编辑的 `IPreviewPaneProvider` 底座、大纲 3 态智能路由；建仓发布公开 `Jasper-Zou/looma-official-plugins`（首发插件 `official.split-scroll-sync` v1.0.1）与 `Jasper-Zou/looma-registry`（含加固 PR 安检 CI）；完成两轮独立红队评审全部 16+2 项缺陷 100% 清零 | ✅ 已发布 `v1.1.0` | 89 项主仓单测 + 5 项官方插件单测 + 19 项真机 E2E + 打包版 `Looma.exe` 真实 GitHub 联网活体验收全绿 |

---

## 7. 关键环境备忘

- 本机环境：Windows / PowerShell 5.1 / Node `v24.21.0` / Git `2.56.1` / Python `3.13.9`（含 `Pillow 13.0.0`）/ Edge（可用于无头 SVG 光栅化）。
- 启动 Electron 时若宿主机存在 `ELECTRON_RUN_AS_NODE=1`，务必在启动脚本里显式 `delete process.env.ELECTRON_RUN_AS_NODE`。
