# Looma 架构决策记录索引（Architecture Decision Records · ADR）

> **维护规范**：每个重大架构决策单独成文（`ADR-NNNN-kebab-title.md`）。已定稿 ADR **只记录历史事实不原地改写**；若未来需要推翻或演进某项决策，新建更高编号 ADR，并在旧 ADR 顶部标明 `Superseded by ADR-NNNN`。

---

## 决策目录

|                              编号                               | 决策标题                                                                                        |   状态   |    日期    | 关键影响范围                                                                        |
| :-------------------------------------------------------------: | :---------------------------------------------------------------------------------------------- | :------: | :--------: | :---------------------------------------------------------------------------------- |
|         [ADR-0001](ADR-0001-four-plane-microkernel.md)          | 四平面「一切皆插件」微内核与零后门公开 SDK                                                      | Accepted | 2026-12-29 | `packages/kernel`, `packages/plugin-sdk`, `plugins/*`                               |
|     [ADR-0002](ADR-0002-three-repo-marketplace-topology.md)     | `vcpkg` 式三仓插件生态拓扑与 `looma-plugin://~g<N>` 代际热更新                                  | Accepted | 2026-12-30 | `official.marketplace`, `main/index.ts`, 伴生双仓                                   |
| [ADR-0003](ADR-0003-living-markdown-and-preview-editor-base.md) | 严格标准 Markdown 优雅降级与渲染侧实时编辑底座（`ISplitScrollBridge` / `IPreviewPaneProvider`） | Accepted | 2026-12-30 | `builtin-editor-cm6`, `plugin-sdk`, `official.split-scroll-sync`                    |
|   [ADR-0004](ADR-0004-windows-ico-dib-and-aumid-isolation.md)   | Windows 图标 32-bit DIB 编码、三态 `AppUserModelID` 与专用 `Looma.Markdown` ProgID              | Accepted | 2026-12-30 | `assets/scripts/generate-icons.mjs`, `apps/desktop`                                 |
|  [ADR-0005](ADR-0005-defense-in-depth-security-boundaries.md)   | 纵深防御安全边界：Electron 沙箱、一次性 Preload、能力代理、VFS 边界与市场零信任下载             | Accepted | 2026-12-30 | `apps/desktop`, `capability-guard.ts`, `marketplace-installer.ts`, `looma-registry` |

---

## 新增 ADR 模板

```markdown
# ADR-NNNN · <决策标题>

- **状态**：Accepted / Superseded by ADR-XXXX
- **日期**：YYYY-MM-DD
- **相关模块**：`...`

## 背景（Context）

遇到了什么架构权衡或痛点？

## 决策（Decision）

最终选定的方案及核心不变量。

## 备选方案与否决理由（Alternatives Considered）

为什么不选方案 B / C？

## 后果与演进边界（Consequences）

带来哪些收益、约束以及未来扩展点？
```
