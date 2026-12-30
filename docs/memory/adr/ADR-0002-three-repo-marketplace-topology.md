# ADR-0002 · `vcpkg` 式三仓插件生态拓扑与 `looma-plugin://~g<N>` 代际热更新

- **状态**：Accepted
- **日期**：2026-12-30
- **相关模块**：[plugins/official-marketplace](../../../plugins/official-marketplace/src/index.tsx), [packages/kernel/src/marketplace-installer.ts](../../../packages/kernel/src/marketplace-installer.ts), [apps/desktop/src/main/index.ts](../../../apps/desktop/src/main/index.ts)

## 背景（Context）

Looma 需要支持在软件内浏览、一键安装、免重启热更新与卸载 GitHub 上的官方和社区插件，同时坚持两项原则：(1) 不装/停用市场插件时软件必须 100% 本地离线纯净；(2) 官方与第三方插件必须能独立迭代发版，不捆绑主程序发版节奏。

## 决策（Decision）

1. **`vcpkg` 式三仓库解耦拓扑**：
   - `Jasper-Zou/Looma`：主程序与微内核/SDK，内置默认启用的 `official.marketplace`（通过 `plugin-manager.tab` 槽位挂载，停用即 100% 离线）。
   - `Jasper-Zou/looma-official-plugins`：官方第一方插件源码仓，采用 `<slug>-v*` 标签精准按目标插件目录打包并发布至 GitHub Release。
   - `Jasper-Zou/looma-registry`：轻量静态索引仓（`registry.json`，国内优先 jsDelivr CDN 并自动回退 GitHub Raw），靠零依赖 CI 脚本完成 PR 自动化安全审核。
2. **零依赖本地安装器与原子替换**：在 `@looma/kernel/node` 内自研纯 Node ZIP 解析器（STORE/DEFLATE + IEEE CRC-32），解压至 `<UserData>/plugins/.staging/` 验证全部安全规则后原子重命名替换旧目录，激活失败自动从备份回滚。
3. **代际协议路由 `looma-plugin://local/<id>/~g<N>/...`**：Electron 渲染进程通过自定义特权安全协议加载零构建多文件 ESM 插件；每次热重载/热更新递增代际号 `~g<N>`，确保 V8 彻底绕开对 `./helper.js` / `./anchor-math.js` 等相对子模块的内存 ESM 缓存，做到真正免重启热更新。

## 备选方案与否决理由（Alternatives Considered）

- **方案 B（所有官方插件打包进主程序）**：主包不断膨胀，修复一个小插件 Bug 也必须发版整个 100 MB 的桌面端。
- **方案 C（用 `blob:` URL 拼接单文件代码）**：无法原生支持 `import './anchor-math.js'` 多文件模块，且热更新难以隔离兄弟文件。

## 后果与演进边界（Consequences）

- **收益**：官方与社区插件独立小步快跑；支持企业内网自定义 `registry.json` 与镜像前缀；零第三方后端服务器成本。
- **约束**：外部插件采用浏览器/Electron 原生 ESM，不可直接依赖未打包的裸 npm 包名（复杂第三方依赖需由插件作者预先 bundle 为单/多 `.js` ESM 文件再打包 `.zip`）。
