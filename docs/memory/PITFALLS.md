# Looma 红队实战踩坑与回归免疫库（`PITFALLS`）

> **用途**：记录从 M0 到 V1.1.0 多轮独立深度审计与红队对抗测试中踩过的真实雷区。  
> **规则**：每修完一个非平凡 Bug 或红队漏洞，追加 `PIT-NNN` 条目并绑定其永久回归测试，避免未来的新会话或新 AI 重蹈覆辙。

---

## 1. 编辑器、Live Preview 与分屏对齐踩坑

- **`PIT-001` · `EditorStateCache` 切标签恢复导致块微件右上角「源码」按钮失效**
  - **根因**：`PluginBlockWidget.eq()` 未比较回调引用，从缓存恢复旧 `EditorState` 时 CM6 复用了绑定已卸载组件死闭包的 DOM 节点；同期单次 `page.evaluate` 内同步切标签被 React 19 批处理合并导致旧 E2E 未拦住。
  - **铁律**：`PluginBlockWidget.eq()` 必须比对 `onToggleSource` 引用；E2E 测切标签恢复必须拆成独立异步步骤等待目标文档挂载。
  - **回归测试**：[tests/e2e/audit-regressions.spec.ts](../../tests/e2e/audit-regressions.spec.ts)（`R1`）

- **`PIT-002` · CM6 `lineBlockAt(pos).top` 不含 `.cm-content` 的 `24px` 顶部内边距**
  - **根因**：`view.lineBlockAt(pos).top` 相对 `documentTop`，而 `view.scrollDOM.scrollTop` 包含 `view.documentPadding.top`（24px）。
  - **铁律**：所有分屏行坐标换算必须加上 `view.documentPadding.top`（`SplitScrollBridgeImpl.getEditorLineMetrics` / `getEditorTopPosition`）。

- **`PIT-003` · `marked` 嵌套列表递归行号偏移 1–2 行 & 脚注 0-based 差 1 行**
  - **根因**：`marked` 生成 `item.tokens` 时剥离了第 2..N 行的列表内容列宽缩进，原 `cleanItemText` 只剥了第 1 行标记导致 `indexOf` 失败回退；`extractFootnotes` 默认 0-based 而 `preview-pane.tsx` 错传 `fmLineOffset`（应为 `fmLineOffset + 1`）。
  - **铁律**：递归标注列表子 token 前按首行列表标记列宽剥离第 2..N 行空格/Tab；预览侧传 `fmLineOffset + 1`（保持 SDK 单测向后兼容）。
  - **回归测试**：[tests/unit/v11-split-scroll.test.ts](../../tests/unit/v11-split-scroll.test.ts)（`M2-B1`）

- **`PIT-004` · 文末不对称高图导致最后 1px 瞬移 +751px & 同 `editorY` 阶跃断层**
  - **根因**：超出 `editorMaxScroll` 的尾部块被钳制堆叠在 `editorY = editorMaxScroll`，导致倒数第 1px 与末尾形成垂直悬崖；重叠 CSS margin 被钳制形成水平平台。
  - **铁律**：`anchor-math.js` 仅纳入严格内域 `(0, editorMaxScroll) × (0, previewMaxScroll)` 控制点，并对同 `editorY`（优先块顶）与非递增 `previewY` 严格去重，构成全局连续双射。
  - **回归测试**：`looma-official-plugins/tests/anchor-math.test.mjs`（Case A & Case C）

- **`PIT-005` · `Live → Split` 切屏误清 `activeEditingPane` & 编辑器插件重载后同步失效**
  - **根因**：`useEffect([docId, viewMode])` 无条件清空 `activeEditingPane`；外部滚动插件未订阅 `ctx.services.onDidChange(SplitScrollBridgeToken)`。
  - **铁律**：拆开 `docId` 与 `viewMode` 两个 effect，`Live ↔ Split` 按 `viewRef.current?.hasFocus` 保留 `'editor'`；任何消费可重载服务的插件必须订阅 `services.onDidChange`。
  - **回归测试**：[tests/e2e/audit-regressions.spec.ts](../../tests/e2e/audit-regressions.spec.ts)（E2E #12 Step G & I）

- **`PIT-006` · `computeMinimalDiff` 切碎 UTF-16 Emoji 代理对**
  - **根因**：`😀`（`\uD83D\uDE00`）与 `😁`（`\uD83D\uDE01`）共享高代理 `\uD83D`，按 `charCodeAt` 找公共前缀会把 `start` 停在代理对正中间。
  - **铁律**：`start` 前一码元若在 `0xD800..0xDBFF` 必须回退 1；`oldEnd/newEnd` 若落在 `0xDC00..0xDFFF` 必须前移 1。
  - **回归测试**：[tests/unit/v11-split-scroll.test.ts](../../tests/unit/v11-split-scroll.test.ts)（`M2-E2`）

- **`PIT-007` · 代码高亮与脚注替换误伤引号与代码块内部**
  - **根因**：先转义 HTML 再正则着色会把 `&#39;` 的 `#` 当 Python 注释；全局正则替换 `[^fn]` 会误改围栏或反引号行内代码内的文本。
  - **铁律**：先在原始代码做词法切分再逐片转义；脚注替换必须跳过围栏块、缩进代码块、任意长度反引号行内代码与反斜杠转义。
  - **回归测试**：[tests/e2e/audit-regressions.spec.ts](../../tests/e2e/audit-regressions.spec.ts)（`R2`, `R3`）

- **`PIT-008` · 磁盘外部重载污染 `Ctrl+Z` & 查找替换 `foo → foobar` 死循环**
  - **铁律**：`!doc.dirty` 的外部重载须通过 `historyComp.reconfigure([])` 临时重建清空撤销栈；替换后搜索起点必须前进至替换后新尾端。
  - **回归测试**：[tests/e2e/audit-regressions.spec.ts](../../tests/e2e/audit-regressions.spec.ts)（`B-06`, `B-12`）

---

## 2. 安全边界、插件市场与 ZIP 踩坑

- **`PIT-009` · `fetch(..., { redirect: 'follow' })` 允许重定向协议降级与内网 SSRF**
  - **铁律**：一律 `redirect: 'manual'` 手动逐跳（≤5 跳）并每跳复检协议与 `isPrivateOrLoopbackHost`。

- **`PIT-010` · `isPrivateOrLoopbackHost` 误杀 `fdroid.org` / 漏拦 `[::ffff:127.0.0.1]` 与 `[::]`**
  - **根因**：`h.startsWith('fc') || h.startsWith('fd')` 未先判 `h.includes(':')` 导致误杀公网域名；Node WHATWG `new URL('https://[::ffff:127.0.0.1]/').hostname` 规范化为十六进制 `"[::ffff:7f00:1]"` 绕过纯 IPv4 切片；漏拦未指定地址 `[::]`。
  - **铁律**：所有 IPv6 前缀/正则判断必须严格包在 `if (h.includes(':'))` 内，统一拦截 `/^[0:]+$/`、`/^[0:]+:0*1$/`、`::ffff:*`、`fe[89ab]x:`、`f[cd]xx:`；主进程直接复用 `@looma/kernel/node` 单一实现。
  - **回归测试**：[tests/unit/v11-marketplace.test.ts](../../tests/unit/v11-marketplace.test.ts)（`NEW-1 & NEW-2`）

- **`PIT-011` · 插件权限绕过三联坑（包内篡改 / 批量更新 / 本地 `.zip`）**
  - **铁律**：`installPluginZipBuffer` 强校 `expectedVersion` 与 `expectedCapabilities`；「一键更新全部」与本地 `.zip` 均须过权限确认卡（本地 `.zip` 走内存预检 + TOCTOU 二次校验，生产模式封禁旧直装 IPC）。

- **`PIT-012` · 插件 ID `.staging` / `.hidden` / Windows 保留名破坏目录**
  - **铁律**：统一使用 `sanitizePluginDirName` 白名单（禁止首尾点号、`.staging`、`..`、`CON/PRN/AUX/NUL/COM1-9/LPT1-9`），安装/扫描/回滚/卸载四处复用同一校验函数。

- **`PIT-013` · macOS Finder `__MACOSX/` 破坏单层顶目录拆包 + 0 字节 DEFLATE `maxOutputLength: 0` + EOCD 注释含伪签名**
  - **铁律**：解析前跳过 `__MACOSX/`、`.DS_Store`、`._*`；DEFLATE 传入 `maxOutputLength: Math.max(1, remaining)` 后再判 `data.length > remaining`；EOCD 倒序扫描强验 `zipBuf.readUInt16LE(i + 20) === zipBuf.length - (i + 22)`。
  - **回归测试**：[tests/unit/v11-marketplace.test.ts](../../tests/unit/v11-marketplace.test.ts)（`M1-B2`, `M1-E1`）

- **`PIT-014` · 本地开发目录与市场安装同 ID 冲突**
  - **根因**：`builtin-plugin-manager` 见 `existing` 直接 `reloadExternalPlugin` 复用了旧 `sourceDir`。
  - **铁律**：规范化 `sourceDir` 不一致时先 `unregisterPlugin` 再以新目录与新 `loader` 注册激活；市场卸载前核对 `sourceDir` 是否在 `<UserData>/plugins/` 下。

- **`PIT-015` · 镜像返回 HTTP 200 HTML 劫持页导致不回退源站 & `registry.json` 伪造 `official: true`**
  - **铁律**：SHA-256 校验必须放在镜像候选循环**内部**，校验失败自动回退下一候选源；`validate-registry.mjs` 强锁 `official: true ↔ official.* ↔ looma-official-plugins`。

- **`PIT-016` · 离线缓存兜底掩盖重定向拦截单测**
  - **教训**：`fetchMarketplaceIndex` 在所有源失败后会优雅降级读取磁盘缓存；编写安全阻断 E2E 时应使用无缓存兜底的 `installMarketplacePlugin` 或清空缓存后断言显式 `Blocked` 报错。

---

## 3. Windows 桌面、性能、测试与 CI 踩坑

- **`PIT-017` · Windows 任务栏图标空白（`@resvg/resvg-js` 预乘 RGBA + PNG 帧兼容 + `AppUserModelID` 缓存）**
  - **根因**：`@resvg/resvg-js` 输出预乘 Alpha；Windows Shell 对 <256px 帧偏好 32-bit BGRA DIB + 1bpp AND 掩码；便携/开发态与已安装版共用同一个 `AppUserModelID` 会读到失效快捷方式图标缓存。
  - **铁律**：[generate-icons.mjs](../../assets/scripts/generate-icons.mjs) 必须去预乘并编码 16–128px 为 32-bit DIB（仅 256px 用 PNG）；主进程显式传 `nativeImage` 图标并按安装/便携/开发态隔离 3 个 `AppUserModelID`；文件关联使用专用 ProgID `Looma.Markdown`。

- **`PIT-018` · 状态栏插件敲字每键 `innerHTML = ''` 引发 50 次 DOM 变异**
  - **铁律**：所有挂在 `statusbar` 的原生 DOM 插件一律使用 `{ key, __loomaMount }` + `lastUiSig` 字符串缓存 + 固定子节点 `textContent` 更新，确保敲字 0 变异。

- **`PIT-019` · Playwright 测试脏文档未关闭阻塞 `app.close()` 触发 60s 超时**
  - **根因**：`builtin.session-guard` 会拦截带未保存修改的窗口关闭并弹出确认对话框。
  - **铁律**：任何打字改脏文档的独立 Electron E2E 在结束前必须关闭/标净测试文档，否则 `app.close()` 会被关闭守卫合法拦住。

- **`PIT-020` · 生产打包版 `Looma.exe` 隐藏 `window.__loomaKernel` 且环境变量为 `LOOMA_USER_DATA_DIR`**
  - **教训**：针对真实打包版 `Looma.exe` 做活体测试时，应纯通过真实键鼠快捷键驱动（`Ctrl+Shift+M` 等），并通过 `LOOMA_USER_DATA_DIR` 隔离临时用户目录，避免污染本机真实 `%APPDATA%\Looma`。

- **`PIT-021` · Linux GitHub Runner 沙箱 & `gh` CLI 禁用链路**
  - **铁律**：Ubuntu 24.04 CI 跑 Playwright Electron 须附 `--no-sandbox` 并配合 `xvfb-run`；Windows 下 `gh.cmd` 严禁与 `git` 串联在同一条命令里；官方插件仓多插件 Tag 发布必须按 `<slug>-v*` 前缀仅打包上传目标插件目录。

- **`PIT-022` · `pnpm-lock.yaml` 同步与 Node 24 Actions**
  - **铁律**：增删 workspace 包或依赖后必须在提交前运行 `pnpm install --frozen-lockfile` 验证锁定文件；GitHub Actions 统一使用 Node 24 原生版本（`checkout@v7`、`setup-node@v7`、`pnpm/action-setup@v6`、`upload-artifact@v7`、`download-artifact@v8`）。

- **`PIT-023` · 安全模式退出未回滚挂起插件 & 脏文档 `F5` 无确认覆盖**
  - **根因**：`PluginManager.setSafeMode(false)` 仅翻回布尔位未恢复停用插件，关窗持久化或安全模式内误点开关会永久丢失 6 个非核心插件；`file.reload` 未检查 `doc.dirty` 直接重置内容与撤销栈。
  - **铁律**：`PluginManager` 必须以 `suspendedBySafeMode` 实现 RAII 对称恢复，安全模式内禁写 `enabledMap`；`file.reload` 与侧栏移入回收站遇到 `dirty === true` 文档必须先弹二次确认框。
  - **回归测试**：[tests/unit/v11-review-fixes.test.ts](../../tests/unit/v11-review-fixes.test.ts)、[tests/e2e/audit-regressions.spec.ts](../../tests/e2e/audit-regressions.spec.ts)

- **`PIT-024` · `<input type="number">` 右键 `setSelectionRange` 异常 & 逐字钳制打断多位数输入**
  - **根因**：浏览器规范禁止对 `type="number"` 调用 `setSelectionRange`；设置中心数字框在每次 `onChange` 立即强钳 `[min, max]` 导致输入 `2`→`20` 时第一步被改写成 `11`。
  - **铁律**：`setNativeInputValue` 必须对不支持选区的输入类型跳过 `setSelectionRange`；数值输入框必须使用局部文本草稿态（`DraftNumberInput`），输入过程不改写草稿，在 `onBlur`/`Enter` 统一钳制提交。

- **`PIT-025` · 弹窗打开时全局热键穿透 & 能力代理漏挡 `pin` / `shellHost` / `setActiveTheme`**
  - **根因**：`KernelRoot` 全局捕获热键仅在弹窗态处理 `Escape` 后继续向下路由，导致 `Ctrl+F` / `Ctrl+P` 穿透弹窗；`capability-guard.ts` 未把 `services.pin`、`styles.setActiveTheme` 与 `shellHost` 纳入能力校验。
  - **铁律**：`kernel.modals.getActiveModal()` 非空时屏蔽除 `Escape` 与开发者工具外的全局热键路由；`capability-guard.ts` 统一用 `guardServiceRegistration` 拦截 `pin` 并包装 `shellHost` 禁止外部插件熔断其他插件外壳。
  - **回归测试**：[tests/unit/v11-review-fixes.test.ts](../../tests/unit/v11-review-fixes.test.ts)、[tests/e2e/audit-regressions.spec.ts](../../tests/e2e/audit-regressions.spec.ts)

- **`PIT-026` · 外部非 Looma `.draw.svg` 被误判为空画板 & `SlotRegistry` 选区广播风暴**
  - **根因**：`parseSketchFromSvg` 对无 `<metadata id="looma-sketch-data">` 的普通 `.draw.svg` 回退空画板，保存会覆盖用户原图；`SlotRegistry` 订阅 `contextKeys.onDidChange` 时无条件全槽广播。
  - **铁律**：无元数据外部 `.draw.svg` 必须走安全只读 `<img>` 预览；`SlotRegistry` 仅对含 `when` 子句且可见签名实际变化的槽位发定向通知。
