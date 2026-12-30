# Looma AI 记忆库使用与维护手册（`MEMORY_MANUAL`）

> **设计目标**：为 **Looma** 的超长期演进（跨年、跨数十个版本、跨多会话、跨多个 AI 引擎）提供**低 Token 开销、永不腐烂、可自动校验**的工程记忆系统。  
> 用 C++ 类比：`AGENTS.md` 是主入口头文件，Tier 1 是常驻热缓存，Tier 2 是按需链接的模块库，`archive/` 是冷归档，`pnpm memory:check` 则是编译期一致性断言。

---

## 1. 三级分层加载原则（严禁盲目全量读入）

| 层级                      | 文件                                                                                                                                        |    体积预算    | 加载策略                                        |
| :------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------ | :------------: | :---------------------------------------------- |
| **Tier 0 · 通用入口**     | [AGENTS.md](../../AGENTS.md)、[CLAUDE.md](../../CLAUDE.md)                                                                                  |    ≤ 140 行    | 每次新会话必读（通常由 AI 工具自动载入）        |
| **Tier 1 · 热态工作记忆** | [CURRENT_STATE.md](CURRENT_STATE.md)、[MEMORY_MANUAL.md](MEMORY_MANUAL.md)                                                                  |  各 ≤ 180 行   | 每次新会话首轮必读，30 秒同步全部现场           |
| **Tier 2 · 专题参考记忆** | [ROADMAP.md](ROADMAP.md)、[SYSTEM_MAP.md](SYSTEM_MAP.md)、[INVARIANTS.md](INVARIANTS.md)、[PITFALLS.md](PITFALLS.md)、[adr/](adr/README.md) | 按专题独立演进 | **按需加载**：仅读取与当前任务相关的 1–3 个文件 |
| **Tier 3 · 冷数据归档**   | [archive/MILESTONES.md](archive/MILESTONES.md)、[CHANGELOG.md](../../CHANGELOG.md)                                                          |    只增不删    | 仅在追溯历史 Commit、版本变更或旧审计记录时查阅 |

---

## 2. 任务 → 必读文件路由表（AI 按图索骥）

接到用户请求后，**先查表决定读哪几份记忆文件**，不要全盘通读：

| 任务类型                                    | 必读记忆文件                                                                                |
| :------------------------------------------ | :------------------------------------------------------------------------------------------ |
| **开启新版本 / 新里程碑规划**               | `CURRENT_STATE.md` → `ROADMAP.md` → `adr/README.md`                                         |
| **修改微内核 / SDK / 桌面主进程**           | `SYSTEM_MAP.md` → `INVARIANTS.md` → 相关 `adr/ADR-*.md`                                     |
| **修复编辑器 / Markdown / 分屏滚动 Bug**    | `SYSTEM_MAP.md` → `INVARIANTS.md`（`INV-MD-*`）→ `PITFALLS.md`                              |
| **开发官方插件或第三方外部插件**            | [docs/PLUGIN_AI_SPEC.md](../PLUGIN_AI_SPEC.md) → `SYSTEM_MAP.md`（伴生仓节）→ `PITFALLS.md` |
| **安全加固 / 独立评审 / 红队对抗测试**      | `INVARIANTS.md`（`INV-SEC-*`）→ `PITFALLS.md` → `adr/ADR-0005-*.md`                         |
| **Windows / macOS / Linux 打包与发版**      | `CURRENT_STATE.md` → `adr/ADR-0004-*.md` → `PITFALLS.md`（打包/CI 节）                      |
| **未来开发渲染侧所见即所得（WYSIWYG）编辑** | `ROADMAP.md` → `adr/ADR-0003-*.md` → `SYSTEM_MAP.md`（编辑器与桥接节）                      |

---

## 3. 写回门禁与维护规则（何时必须更新哪份文件）

记忆库不是「只读博物馆」，**任何 AI 完成实质性任务后必须按以下触发器同步写回**：

| 触发事件                                         | 必须更新的文件                                                               | 操作规范                                                                                                                               |
| :----------------------------------------------- | :--------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| **做出新的重大架构/技术选型决策**                | `docs/memory/adr/ADR-NNNN-*.md` + `adr/README.md`                            | **不可修改已定稿旧 ADR 的结论**；若日后推翻旧方案，新建新编号 ADR 并将旧 ADR 状态标为 `Superseded by ADR-NNNN`。                       |
| **发现并修复真实 Bug / 红队安全漏洞 / 隐蔽坑点** | `docs/memory/PITFALLS.md`                                                    | 分配递增编号 `PIT-NNN`，写清「症状 → 精确根因 → 修复铁律 → 永久回归测试路径」。                                                        |
| **新增不可违背的系统约束或边界规则**             | `docs/memory/INVARIANTS.md`                                                  | 归入对应分类（`INV-ARCH` / `INV-MD` / `INV-SEC` / `INV-PERF`）并绑定测试位置。                                                         |
| **新增/重命名核心模块、插件或伴生仓库**          | `docs/memory/SYSTEM_MAP.md`                                                  | 更新文件路径映射，删除失效路径，确保 `pnpm memory:check` 无死链。                                                                      |
| **新增公开插件 SDK 接口或市场规范变更**          | `docs/PLUGIN_AI_SPEC.md`                                                     | 保持外部插件开发者与 AI 写插件时看到 100% 精确的一手 API。                                                                             |
| **完成里程碑或正式发版（`vX.Y.Z`）**             | `CURRENT_STATE.md` + `ROADMAP.md` + `archive/MILESTONES.md` + `CHANGELOG.md` | 覆写 `CURRENT_STATE.md` 为最新快照（严守 ≤ 180 行）；将已完成里程碑追加 1 行至 `archive/MILESTONES.md`；从 `ROADMAP.md` 移出已完成项。 |

---

## 4. 防腐烂与冲突裁决铁律

1. **代码高于记忆（`Code > Memory`）**：记忆文件用于加速理解与防止回归；若你读到的真实源码与某条记忆冲突，**一律以当前源码和运行结果为准**，并顺手修正过期记忆。
2. **严控热文件体积**：`AGENTS.md` 严守 ≤ 140 行，`CURRENT_STATE.md` 严守 ≤ 180 行。超出预算时必须把已完结的历史细节下沉到 `archive/MILESTONES.md` 或独立 `ADR`，绝不允许热文件滚雪球膨胀。
3. **单一真源（Single Source of Truth）**：同一条规则只在一处权威定义，其他文件一律用 Markdown 相对路径链接引用，严禁复制粘贴形成多份漂移副本。
4. **自动一致性守卫**：每次改动记忆库或目录重构后必须执行 `pnpm memory:check`（亦已纳入 GitHub Actions CI），自动校验：
   - 所有核心记忆文件存在且热文件未超行数预算；
   - `AGENTS.md`、`CLAUDE.md`、`docs/PROJECT_MEMORY.md`、`docs/memory/**/*.md` 内所有相对路径链接 100% 指向真实存在的磁盘文件（零死链）；
   - `CURRENT_STATE.md` 记录的主仓版本与 `package.json` / `apps/desktop/package.json` 严格一致。

---

## 5. 多 AI 分工协作协议（主研发 AI · 独立评审 AI · 插件开发 AI）

本项目的成熟工程实践采用 **「主研发 AI + 独立红队评审 AI」双轨制**：

- **主研发 AI（Builder）**：
  - 新阶段开工前必须先读 `AGENTS.md` + `CURRENT_STATE.md` + 相关专题文件，向产品负责人汇报方案与边界，获批后再编码；
  - 交付前必须跑通全套自动化门禁，并将新决策/新踩坑写回记忆库。
- **独立评审 / 红队 AI（Reviewer / Auditor）**：
  - 优先对照 `INVARIANTS.md`（全部红线）与 `PITFALLS.md`（历史易错点）设计对抗探针，重点攻防新改动代码；
  - 评审只读代码与产出评审报告，不越权修改记忆库；确认闭环后由主研发 AI 沉淀进 `PITFALLS.md`。
- **外部插件开发 AI（Plugin Author）**：
  - 只需读取 [docs/PLUGIN_AI_SPEC.md](../PLUGIN_AI_SPEC.md) + `templates/plugin-starter/` 即可独立产出符合 `looma-registry` 审核标准的零构建插件，无需加载微内核源码。

---

## 6. 新开会话标准交接模板（复制即用）

> 每次新开会话窗口准备进入新阶段时，用户只需粘贴下面这段 4 行话即可让任意 AI 秒速满血接手：
>
> ```text
> 请先阅读 AGENTS.md、docs/memory/MEMORY_MANUAL.md 和 docs/memory/CURRENT_STATE.md 同步项目当前状态。
> 记住我们的协作规则：先讨论方案和边界，等我确认后再写代码。
> 本次我想推进的目标是：<在这里写你的新需求 / 下一个官方插件 / V1.2 目标>
> ```
