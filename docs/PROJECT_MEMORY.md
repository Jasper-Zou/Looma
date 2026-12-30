# Looma · 项目持久化架构记忆总索引（Project Memory Hub）

> **注意**：自 `v1.1.0` 起，Looma 的超长期、跨会话、跨 AI 记忆库已升级为**分层模块化架构**，并通过 `pnpm memory:check` 纳入 CI 自动防死链与防版本漂移校验。  
> **新会话或任何 AI 请直接从根目录 [AGENTS.md](../AGENTS.md) 启动！**

---

## 分层记忆库快速导航

| 模块                   | 文件路径                                                          | 说明                                                                     |
| :--------------------- | :---------------------------------------------------------------- | :----------------------------------------------------------------------- |
| **跨 AI 总入口**       | [AGENTS.md](../AGENTS.md) / [CLAUDE.md](../CLAUDE.md)             | 协作契约、三仓拓扑、核心红线与标准门禁命令                               |
| **AI 记忆使用手册**    | [docs/memory/MEMORY_MANUAL.md](memory/MEMORY_MANUAL.md)           | 按需加载路由表、写回触发器、防腐烂预算、多 AI 分工协议与新会话开场模板   |
| **热态交接快照**       | [docs/memory/CURRENT_STATE.md](memory/CURRENT_STATE.md)           | 三仓当前版本/Commit/CI 状态、全部现役插件清单与下一步切入点              |
| **演进路线图**         | [docs/memory/ROADMAP.md](memory/ROADMAP.md)                       | V1.2 高频官方插件、V1.3 渲染侧 WYSIWYG 编辑计划与架构非目标              |
| **代码导航地图**       | [docs/memory/SYSTEM_MAP.md](memory/SYSTEM_MAP.md)                 | L0/L1/桌面宿主机/插件/测试/伴生双仓的精准文件路径与符号索引              |
| **不可违背铁律**       | [docs/memory/INVARIANTS.md](memory/INVARIANTS.md)                 | `INV-ARCH` / `INV-MD`（22 条 MarkPad 铁律）/ `INV-SEC` / `INV-PERF` 全集 |
| **红队踩坑免疫库**     | [docs/memory/PITFALLS.md](memory/PITFALLS.md)                     | `PIT-001..022` 真实历史 Bug 与对抗审计教训及回归测试定位                 |
| **架构决策记录 (ADR)** | [docs/memory/adr/README.md](memory/adr/README.md)                 | `ADR-0001..0005`（记录关键架构取舍的“为什么”）                           |
| **历史里程碑冷归档**   | [docs/memory/archive/MILESTONES.md](memory/archive/MILESTONES.md) | M0 → `v1.1.0` 完整历史版本账本                                           |
| **AI 插件研发规范**    | [docs/PLUGIN_AI_SPEC.md](PLUGIN_AI_SPEC.md)                       | 零构建外部插件开发、分屏桥接、双语叠加与上架 `looma-registry` 指南       |
