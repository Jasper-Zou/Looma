# Looma 架构蓝图（四平面 All is Plugin）

> 本文件作为仓库内的长期工程架构文档，详细决策历史与回归边界见 [PROJECT_MEMORY.md](./PROJECT_MEMORY.md)。

## 1. 分层设计（类比 C++ 工程）

| 层级                | 包路径                | 职责边界                                                                                                            | C++ 工程类比                       |
| :------------------ | :-------------------- | :------------------------------------------------------------------------------------------------------------------ | :--------------------------------- |
| **L1 公开插件契约** | `packages/plugin-sdk` | 纯接口、强类型 `ServiceToken`、Token 常量与公共工具函数（无运行态实现）                                             | 公开纯虚头文件库（`.h`）           |
| **L0 极简微内核**   | `packages/kernel`     | 服务注册表、插件生命周期与熔断、事件总线、命令、插槽、上下文条件、五层样式令牌、正文扩展桥接、共享索引、配置与配方  | 核心插件运行时库（`.dll` / `.so`） |
| **共享设计基础件**  | `packages/ui-kit`     | 6 大色系 × 3 模式 Token 定义与轻量基础 UI 组件（所有插件可选复用）                                                  | 共享 UI 工具库                     |
| **桌面宿主壳**      | `apps/desktop`        | Electron 主进程（便携探测、跨平台 VFS/Watcher、窗口、`looma://` 协议、外部插件扫描）、Preload 白名单、Renderer 引导 | 薄 `main()` 可执行宿主壳           |
| **内置与示范插件**  | `plugins/*`           | 11 个官方基础工作台插件 + 3 个示范插件，全部平等依赖 `@looma/plugin-sdk`                                            | 可热加载业务动态库插件             |

## 2. 四个正交扩展平面

1. **平面 A · 整窗外壳与布局重构**：`IWorkbenchShell`、`ILayoutEngine`（声明式布局蓝图）、用户显式置顶 `pin` 与崩溃回退安全网；底层文档/工作区/编辑器服务常驻微内核，切换外壳不丢失文件、光标与撤销栈。
2. **平面 B · 工作台命名插槽**：`ISlotRegistry` 托管标题栏、左侧手风琴区、主工作区、右侧栏、状态栏、命令面板、设置中心、右键菜单；支持优先级排序、隐藏、替换与 `when` 条件显隐。
3. **平面 C · 文档正文流交互原语**：`IBlockWidgetProvider`、`IInlineWidgetProvider`、斜杠 `/` 菜单、划词浮动气泡、行侧装订线按钮与 `DocumentTransaction` 统一原子事务（统一进入 `Ctrl+Z` 撤销栈、脏标记与自动保存）；严格默认 CommonMark/GFM，交互扩展遵循 Living Markdown 优雅降级。
4. **平面 D · 多视角、跨平台 VFS 与扩展契约**：泛化多文件类型 `IViewProvider`、跨平台 VFS（EOL 保真、二进制拦截、防 Windows `EBUSY` 释放子树 Watcher、安装/便携一体双生）、`IDocumentMetaStore`、`IWorkspaceIndexService`、`IProfileService`、以及预留的 `IExportProvider`、`II18nProvider`、`IAIProvider`。
