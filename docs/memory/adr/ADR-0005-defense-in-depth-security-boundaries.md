# ADR-0005 · 纵深防御安全边界架构（沙箱 · 一次性桥 · 能力代理 · 抗 SSRF 市场）

- **状态**：Accepted
- **日期**：2026-12-30
- **相关模块**：[apps/desktop/src/main/index.ts](../../../apps/desktop/src/main/index.ts), [apps/desktop/src/preload/index.ts](../../../apps/desktop/src/preload/index.ts), [packages/kernel/src/capability-guard.ts](../../../packages/kernel/src/capability-guard.ts), [packages/kernel/src/vfs-auth.ts](../../../packages/kernel/src/vfs-auth.ts), [packages/kernel/src/marketplace-installer.ts](../../../packages/kernel/src/marketplace-installer.ts)

## 背景（Context）

Looma 允许用户直接加载本地零构建 `.js` 外部插件、从 GitHub 插件市场一键下载安装第三方 `.zip`、渲染用户提供的 Markdown/SVG 文档并响应 `looma://` 外部深链。如果在架构层不做纵深防线，任意 XSS、恶意 Markdown、劫持镜像或越权插件都可能导致任意文件读写或本机 SSRF。

## 决策（Decision）

构建五道相互独立、层层兜底的纵深防线：

1. **Electron 进程与页面防线**：`sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`；生产态严格 CSP（禁止 `'unsafe-inline'` 脚本），隐藏 `window.__loomaKernel`；DOMPurify 清洗所有预览 HTML；外链强制 `shell.openExternal` 并阻断 `will-navigate`。
2. **一次性 Preload 桥回收**：Preload 仅暴露 `__loomaClaimDesktopBridge()` 一次性认领函数，渲染进程启动器在加载任何插件之前即认领并置空，使 `window.loomaDesktop` 不暴露任何原始 IPC。
3. **运行时 `manifest.capabilities` 代理**：`capability-guard.ts` 为每个外部插件包装隔离的 `PluginContext`，按声明权限门控 11 类能力，永久封禁外部插件访问 `PluginManagerToken` 与 `DesktopBridgeToken`，并对仅具 `vfs.read` 的插件提供只读 VFS 包装。
4. **主进程权威 VFS 边界**：`vfs-auth.ts` 在主进程侧独立维护已授权根目录与单文件同级图片只读集合，每次 I/O 均经 `fs.realpathSync` 校验真实路径，阻断渲染层越权读写与符号链接逃逸。
5. **插件市场零信任下载与安装防线**：
   - 下载器与 `looma-registry` 校验器统一采用 `redirect: 'manual'`（≤5 跳）逐跳强校 HTTPS 与 `isPrivateOrLoopbackHost`（严格以 `h.includes(':')` 隔离 IPv6 规则，封禁 `[::]`、`[::1]`、`::ffff:*`、`fe80::/10`、`fc00::/7` 与私网 IPv4，同时放行 `fdroid.org` / `fcdn.*` 等合法公网域名）；
   - SHA-256 校验置于镜像候选循环内部（坏镜像自动回退源站）；
   - 严格插件 ID 白名单（拒 `.staging`、点前缀、`..`、Windows 保留设备名）与防 Zip-Slip/符号链接/20 MB 炸弹/EOCD 伪签名/macOS `__MACOSX/` 解析器；
   - 全链路强制权限确认（单装、批量更新、两段式本地 `.zip` 预检→确认→TOCTOU 复核）与落盘强校 `expectedVersion` + `expectedCapabilities`；
   - `looma-registry` 强锁 `official: true` 白名单防伪造蓝标。

## 备选方案与否决理由（Alternatives Considered）

- **方案 B（把每个外部插件塞进独立 Node Worker / iframe 进程沙箱）**：会使插件无法同步操作 CodeMirror 6 DOM 微件或接管整窗外壳（平面 A/C 失效）。因此在维持零延迟原生 DOM 体验的前提下，采用上述五层纵深防御并在 `PLUGIN_AI_SPEC.md` 诚实声明信任边界。

## 后果与演进边界（Consequences）

- **收益**：历经两轮高强度独立红队对抗审计，所有 P0/P1/P2 及二次复验边界漏洞均已闭环并固化为自动化回归测试。
- **约束**：任何新增主进程 IPC 通道都必须先评估「未授权外部插件能否通过 `ctx` 间接滥用」并加入对应权限/路径校验。
