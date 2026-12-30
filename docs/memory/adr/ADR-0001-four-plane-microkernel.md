# ADR-0001 · 四平面「一切皆插件」微内核与零后门公开 SDK

- **状态**：Accepted
- **日期**：2026-12-29
- **相关模块**：[packages/kernel](../../../packages/kernel/src/kernel.ts), [packages/plugin-sdk](../../../packages/plugin-sdk/src/index.ts), `plugins/*`

## 背景（Context）

传统桌面 Markdown 编辑器将菜单、侧栏、编辑器、主题与业务功能耦合在一个单体主程序里，后期想更换整体界面布局、在正文内嵌入交互式画板/按钮或接入多视角（思维导图/演示文稿）时几乎只能大改内核。Looma 的核心愿景是从第一行代码就拥有「极端灵活度」与「官方/第三方插件零特权平等」。

## 决策（Decision）

1. **极简微内核（L0）**：`packages/kernel` 仅包含通用抽象注册表（`ServiceRegistry`、`PluginManager`、`CommandRegistry`、`KeybindingService`、`EventBus`、`ContextKeyService`、`SlotRegistry`、`ContextMenuService`、`LayoutEngine`、`ShellHost`、`StyleTokenService`、`DocumentService`、`DocExtensionBridge`、`WorkspaceIndexService`、`ProfileService`、`DeepLinkService`、`ConfigStore`），零硬编码 UI 与业务。
2. **唯一公开契约（L1）**：所有内置、示范、外部插件只允许依赖 `@looma/plugin-sdk`（类比 C++ 纯虚接口头文件 `sdk.hpp`），通过 `ServiceToken<T>` 获取/覆盖/装饰服务，且支持 `pin` 显式置顶仲裁。
3. **四正交扩展平面**：
   - 平面 A：整窗外壳可替换（`IWorkbenchShell`）+ 声明式布局（`ILayoutEngine`）+ 崩溃自动回退；
   - 平面 B：工作台命名插槽（`ISlotRegistry`）与统一主题右键菜单；
   - 平面 C：文档正文流四原语（块微件、行内微件、上下文挂点、原子 `DocumentTransaction`）；
   - 平面 D：多视角 `IViewProvider`、跨平台 VFS 与导出/i18n/AI 预留契约。
4. **无头解耦**：在 V1.0.1 将文档基础命令抽离为 `builtin.document-commands`，确保停用默认外壳 `builtin.workbench-shell` 并切换自定义外壳（如 `example.shell-zen`）时基础文件命令依然健壮工作。

## 备选方案与否决理由（Alternatives Considered）

- **方案 B（核心内置硬编码 + 零星钩子）**：初期快，但内置功能绕过 SDK 会导致外部插件永远做不到“重构整窗”或“同级替换编辑器”，违背产品定位。

## 后果与演进边界（Consequences）

- **收益**：`official.marketplace`、`official.split-scroll-sync`、`example.shell-zen` 均实现“零内核业务硬编码 + 启停无残留”。
- **约束**：新增任意跨插件协作能力时，必须先在 `packages/plugin-sdk` 定义清晰接口与 `ServiceToken`，严禁在 `plugins/*` 偷渡 `packages/kernel` 内部类。
