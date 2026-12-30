# Looma 不可违背的系统铁律清单（`INVARIANTS`）

> **定位**：所有新功能、重构、插件开发与红队评审必须遵守的硬性不变量。任何破坏以下条款的改动一律视为回归缺陷。

---

## A. 架构与「一切皆插件」铁律（`INV-ARCH`）

- **`INV-ARCH-01`（零硬编码微内核）**：`packages/kernel` 严禁硬编码具体界面布局、业务功能或特定插件 ID；所有功能以插件形态注册。
- **`INV-ARCH-02`（跨层导入零违规）**：`plugins/*` 只能导入 `@looma/plugin-sdk` 与 `@looma/ui-kit`（外部插件只能用标准 Web/DOM + `ctx`），**严禁**导入 `@looma/kernel` 或 Electron 内部实现。
- **`INV-ARCH-03`（整壳替换状态无损）**：通过 `IWorkbenchShell` 切换整窗外壳或熔断回退默认外壳时，已打开文档、光标选区、滚动位置与 CM6 `Ctrl+Z` 撤销栈必须完好保留。
- **`INV-ARCH-04`（RAII 零泄漏）**：插件注册的一切服务、命令、插槽、监听、样式必须挂入 `ctx.subscriptions`，停用/热重载后 100% 自动逆序清理。
- **`INV-ARCH-05`（市场本身也是插件）**：禁用 `official.marketplace` 后，市场标签页/命令/设置必须瞬间消失，软件回归 100% 纯离线且「已安装」页仍支持离线卸载。
- **`INV-ARCH-06`（全视觉 Token 驱动）**：所有内置/示范/官方插件界面严禁写死黑/白硬编码色值，一律通过 `--looma-*` CSS 变量自适应 6×3 主题及第三方主题。

---

## B. 继承自 MarkPad-1.0.0 与扩展的 Markdown / VFS 实战铁律（`INV-MD`）

1. **`INV-MD-01`**：严禁清洗行尾空白，必须保留 CommonMark 硬换行（两空格 + `\n`），`marked` 强制 `breaks: false`。
2. **`INV-MD-02`**：文档脏状态比较仅忽略文末尾随空行（`\n+$`）并统一换行符，防止刚打开未编辑即误标脏。
3. **`INV-MD-03`**：读盘剥离 UTF-8 BOM 并记录原 EOL（`CRLF`/`LF`），写盘严格按原 EOL 无损写回。
4. **`INV-MD-04`**：反斜杠仅在后跟 ASCII Markdown 标点时转义，保护 `\alpha`、`C:\Users`、`snake_case`、`[1]`、`2 * 3`。
5. **`INV-MD-05`**：行内代码与代码块内容原样保真；插入代码块围栏长度 = 正文最长连续反引号数 + 1（≥ 3）。
6. **`INV-MD-06`**：YAML Frontmatter / 脚注 / 公式预处理必须严格保持 1-based 源码总行数与偏移一致（嵌套列表需按列表标记宽度对第 2..N 行去缩进，脚注渲染使用 `fmLineOffset + 1`）。
7. **`INV-MD-07`**：表格单元格换行用 `<br>`；`<details>` 等原生 HTML 块保真；文末块边界避免吞掉 `[ref]:` 链接定义。
8. **`INV-MD-08`**：插入链接时有选区高亮 URL 占位、无选区高亮链接文字占位。
9. **`INV-MD-09`**：禁用 `Insert` 覆盖打字模式。
10. **`INV-MD-10`**：40vh 底部留白加在 `.cm-content` 而非 `.cm-scroller`，杜绝 `scrollIntoView` 跳屏。
11. **`INV-MD-11`**：块编辑提交或代码复制按钮点击禁止触发编辑器反向跳行。
12. **`INV-MD-12`**：分栏拖拽使用像素 `Math.round` + 最小宽夹紧，拖拽中不逐帧重排编辑器。
13. **`INV-MD-13`**：侧栏分区比例存百分比；大纲区全局唯一、在文件夹折展时位置稳定不跳动，且大纲按钮通过 `onMouseDown(e => e.preventDefault())` 保住当前编辑侧焦点。
14. **`INV-MD-14`**：重命名/移动/移入回收站前必先递归释放子树全部 `fs.watch` 句柄（根治 Windows `EBUSY`），完成后按新前缀重建监听。
15. **`INV-MD-15`**：目录前缀替换必须带路径分隔符边界校验（防 `old-sub` 误改 `old-sub2`）。
16. **`INV-MD-16`**：自身写盘记录 `selfWriteTimestamp`（1.6s 窗口）并刷新 `mtime`，防误报外部变更。
17. **`INV-MD-17`**：拦截 >32 MB 文件及前 8 KB 含 `0x00` 的二进制文件；删除一律走系统回收站 `shell.trashItem`；新建不静默覆盖；禁止目录移入自身或子目录；扫描忽略 `.git`/`node_modules`/`UserData`。
18. **`INV-MD-18`**：安装版与绿色便携版一体双生：探测同级 `portable` 文件或 `UserData/`，不可写时自动回退系统标准目录。
19. **`INV-MD-19`**：无边框自绘标题栏保留原生缩放，交互控件显式 `no-drag`；阻断 `will-navigate`，外链走 `shell.openExternal`。
20. **`INV-MD-20`**：快捷键覆盖表以 `""` 严格表示「主动解绑」，删键才表示「恢复默认」；录制快捷键时屏蔽全局热键分发。
21. **`INV-MD-21`**：跨面板写回 `computeMinimalDiff` 必须保护 UTF-16 代理对边界（高代理 `0xD800..0xDBFF` / 低代理 `0xDC00..0xDFFF`），绝不切碎 Emoji 或增补平面汉字。
22. **`INV-MD-22`**：分屏大纲 3 态路由铁律：正在编辑左侧仅跳左侧（Sync 开则双跳）、正在编辑右侧仅跳右侧（Sync 开则双跳）、两侧均未编辑时必定双侧同跳；`Live ↔ Split` 切屏保留活跃编辑器焦点。

---

## C. 安全与供应链信任边界铁律（`INV-SEC`）

- **`INV-SEC-01`（Electron 强隔离）**：主窗口必须开启 `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`；生产态严禁 `'unsafe-inline'` 脚本 CSP，严禁暴露 `window.__loomaKernel`。
- **`INV-SEC-02`（一次性 Preload 认领）**：`__loomaClaimDesktopBridge()` 仅在启动瞬间允许认领一次，二次调用永远返回 `null`，`window.loomaDesktop` 不暴露任何原始 IPC。
- **`INV-SEC-03`（运行时能力代理）**：外部插件访问 VFS/整壳/插槽/微件/管线/视角/样式/深链全部受 `manifest.capabilities` 运行时代理校验，且永久禁止外部插件访问 `PluginManagerToken` 与 `DesktopBridgeToken`。
- **`INV-SEC-04`（主进程 VFS 授权与防逃逸）**：生产态所有 VFS 读写必须落在已授权根内，经 `fs.realpathSync` 阻断符号链接逃逸，单文档同目录图片仅授只读权限。
- **`INV-SEC-05`（逐跳 HTTPS 与抗 SSRF）**：插件市场所有下载与 `looma-registry` 校验器必须使用 `redirect: 'manual'`（上限 5 跳）逐跳复核协议与主机；屏蔽 `0.0.0.0`、私网 IPv4（RFC 1918 / CGNAT / `169.254.0.0/16`）、IPv6 未指定 `[::]`、`[::1]`、`fe80::/10`、`fc00::/7` 与全部 `::ffff:*`（含 WHATWG 规范化后的 `[::ffff:7f00:1]`），同时严格以 `h.includes(':')` 保护 `fdroid.org` / `fcdn.*` 等合法公网域名不被误杀。
- **`INV-SEC-06`（全链路权限确认与落盘核验）**：单插件安装/更新、批量「一键更新全部」、两段式本地 `.zip` 导入（内存预检 → 确认 → TOCTOU 复核）必须全部经过透明权限确认；`installPluginZipBuffer` 强制校验 SHA-256（置于镜像回退循环内）、`expectedVersion` 与 `manifest.capabilities ⊆ expectedCapabilities`。
- **`INV-SEC-07`（严格插件 ID 与 ZIP 安检）**：插件 ID 严格匹配白名单（拦截 `.staging`、首尾点号、`..`、Windows 保留设备名 `CON/NUL/COM1..`）；ZIP 解析严格拦截 Zip-Slip、POSIX 符号链接、NUL 字节、累计 20 MB 解压炸弹、CRC-32 损坏，校验 EOCD 注释长度并忽略 macOS `__MACOSX/` 与 `._*`。
- **`INV-SEC-08`（官方蓝标防伪造）**：`looma-registry` 强制 `official: true` 与 `official.*` 命名空间互锁，且仓库与下载地址必须归属 `https://github.com/Jasper-Zou/looma-official-plugins`。
- **`INV-SEC-09`（外部命令白名单与防 ReDoS）**：正文活文档按钮与 `looma://` 深链仅允许调用声明 `allowExternalDeepLink: true` 的命令；查找替换正则须带长度与复杂度保护。
- **`INV-SEC-10`（诚实安全声明）**：外部零构建 ESM 插件运行于主窗口渲染上下文，定位为「本地可信插件 + 协作式最小权限 + 市场溯源/哈希校验」，文档中始终如实声明而非夸大为进程级沙箱。

---

## D. 性能与防抖动铁律（`INV-PERF`）

- **`INV-PERF-01`（敲字热路径零 DOM 抖动）**：打字输入时，工作台外壳与状态栏插件（含 `official.split-scroll-sync` 状态栏胶囊）必须通过签名缓存/隔离订阅做到 **0 次无关 DOM 变异**。
- **`INV-PERF-02`（预览与锚点缓存）**：分屏预览输入采用 140ms 防抖；`preview-pane.tsx` 按渲染周期缓存叶子 `[data-looma-line]` 节点列表；分屏同步滚动采用 `requestAnimationFrame` 合帧。
- **`INV-PERF-03`（异步非阻塞 I/O 与增量索引）**：VFS 全面使用 `fs.promises`；工作区索引基于 `mtime` 跳过未变更文件；原子 JSON 写入走同目录临时文件 + `rename`。
- **`INV-PERF-04`（外部重载干净破缓存）**：多文件外部插件必须通过 `looma-plugin://local/<id>/~g<N>/...` 代际 URL 加载，避免 V8 ESM 子模块内存幽灵缓存。
- **`INV-PERF-05`（启动环境清洗）**：开发与测试启动 Electron 时必须删除 `ELECTRON_RUN_AS_NODE` 与 `NODE_OPTIONS` 环境变量。
