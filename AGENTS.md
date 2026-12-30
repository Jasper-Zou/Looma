# Looma · Cross-AI Collaboration Contract & Entrypoint (`AGENTS.md`)

> **READ THIS FIRST** — Universal entrypoint for every AI coding agent, architect, or red-team reviewer (Antigravity, Claude Code, Codex, Cursor, etc.) working on **Looma**.
> Before making non-trivial changes, read [docs/memory/MEMORY_MANUAL.md](docs/memory/MEMORY_MANUAL.md) and [docs/memory/CURRENT_STATE.md](docs/memory/CURRENT_STATE.md).

---

## 1. Product Owner & Collaboration Rules (STRICT)

- **Owner background**: Proficient in **C++ and basic Python**; does **not** hand-write TypeScript / React / frontend code.
- **Role split**: You own architecture, code, visual assets, automated tests, cross-platform packaging, and CI/CD. The owner acts as Product Owner for scope decisions and milestone sign-off.
- **Communication style**: Explain architectural tradeoffs in plain Chinese using **C++ analogies** (pure virtual interface, DI service registry, shared-library plugin, RAII scope, compile-time type safety, CMake build). Avoid frontend jargon dumps.
- **Phase gate (NON-NEGOTIABLE)**: Before writing code for any **new stage / milestone / major feature**, present **what** you will build and **how**, and wait for explicit owner approval. Before reporting completion of any stage, pass the **full local QA gate** (`pnpm verify`, `pnpm format:check`, `pnpm build`, `pnpm test:e2e`).
- **Read-only legacy reference**: `D:\Tool\self-using_Tools\MarkPad-1.0.0` (if present) is **strictly read-only** — NEVER modify any file there.

---

## 2. Three-Repository Ecosystem Topology

Looma uses a `vcpkg`-style three-repo architecture:

1. **`Looma`** (`https://github.com/Jasper-Zou/Looma`, local `D:\Tool\self-using_Tools\Looma`): Microkernel (`@looma/kernel`), public SDK (`@looma/plugin-sdk`), UI primitives (`@looma/ui-kit`), Electron desktop shell (`apps/desktop`), core built-in plugins, 3 flexibility proof plugins, and `official.marketplace`.
2. **`looma-official-plugins`** (`https://github.com/Jasper-Zou/looma-official-plugins`, sibling `..\looma-official-plugins`): First-party downloadable plugins (zero-build ESM), packaged via `node scripts/pack-plugin.mjs` and published via `<slug>-v*` tags.
3. **`looma-registry`** (`https://github.com/Jasper-Zou/looma-registry`, sibling `..\looma-registry`): Static `registry.json` index + zero-dependency PR security validator (`scripts/validate-registry.mjs`).

---

## 3. Non-Negotiable Red Lines

1. **Four-Plane "All is Plugin"**: `packages/kernel` MUST NOT hardcode UI layouts, Markdown features, or specific plugins. All built-in, example, and external plugins MUST use only `@looma/plugin-sdk` (zero backdoor imports from `@looma/kernel` inside `plugins/*`).
2. **Strict Standard Markdown**: Default output is pure CommonMark/GFM with zero private syntax pollution; living-doc extensions must degrade gracefully (e.g., `.draw.svg` via standard `![](...)`).
3. **Zero Security Regression**: Never weaken Electron `sandbox: true`, production CSP, one-shot preload bridge claim, runtime `manifest.capabilities` proxy, main-process VFS `realpathSync` authorization, per-hop manual HTTPS/anti-SSRF redirects, or 2-step plugin permission consent.
4. **Windows PowerShell 5.1 Hygiene**: On Windows dev shells, use `;` + `$LASTEXITCODE` (never `&&`/`||`). Always strip `ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS` before launching Electron. Never chain `gh` CLI and `git` in one command.
5. **Code > Memory**: If memory docs ever contradict verified source code, source code is authoritative and you MUST update the memory file in the same change.

---

## 4. Standard Verification Commands

```powershell
pnpm memory:check    # Verify memory bank links, hot-file budgets & version sync
pnpm format:check    # Prettier check
pnpm typecheck       # tsc --noEmit (strict: true)
pnpm lint            # ESLint
pnpm test            # Vitest unit tests
pnpm build           # SDK + Electron main/preload/renderer build
pnpm test:e2e        # Playwright for Electron real-window E2E
pnpm package:win-dir # Local Windows unpacked app + portable zip
```

---

## 5. Tiered Memory Bank Index (Load On Demand — Never Dump Everything)

| File                                                                   | Purpose                                                                 | When to Read                             |
| :--------------------------------------------------------------------- | :---------------------------------------------------------------------- | :--------------------------------------- |
| [docs/memory/MEMORY_MANUAL.md](docs/memory/MEMORY_MANUAL.md)           | Operating manual (routing, write triggers, anti-rot & multi-AI rules)   | First turn of any new session            |
| [docs/memory/CURRENT_STATE.md](docs/memory/CURRENT_STATE.md)           | Live 3-repo snapshot, active plugins, test counts, immediate priorities | First turn of any new session            |
| [docs/memory/ROADMAP.md](docs/memory/ROADMAP.md)                       | V1.2+ backlog, WYSIWYG preview-editor plan & non-goals                  | Planning new milestones/features         |
| [docs/memory/SYSTEM_MAP.md](docs/memory/SYSTEM_MAP.md)                 | Exact subsystem → filepath & symbol map across all 3 repos              | Navigating or modifying code             |
| [docs/memory/INVARIANTS.md](docs/memory/INVARIANTS.md)                 | All 38+ numbered architectural, Markdown, VFS, security & perf laws     | Designing changes or code review         |
| [docs/memory/PITFALLS.md](docs/memory/PITFALLS.md)                     | Red-team bug catalog (`PIT-001..`) so solved bugs never return          | Debugging, testing, or auditing          |
| [docs/memory/adr/README.md](docs/memory/adr/README.md)                 | Architecture Decision Records (`ADR-0001..`) explaining _why_           | Before refactoring core architecture     |
| [docs/memory/archive/MILESTONES.md](docs/memory/archive/MILESTONES.md) | Cold historical ledger of M0–V1.1.0 releases & commits                  | Only when checking historical provenance |
| [docs/PLUGIN_AI_SPEC.md](docs/PLUGIN_AI_SPEC.md)                       | Public zero-build ESM plugin authoring & registry submission spec       | Writing or reviewing external plugins    |
