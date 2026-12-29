# Contributing to Looma

Thank you for your interest in contributing to **Looma**! Whether you are fixing a bug, improving documentation, or building an external plugin, this guide covers the repository structure, architectural rules, and quality gates.

---

## Core Architectural Iron Rules

Before submitting code changes, please make sure your contribution respects Looma's foundational invariants:

1. **Zero Business Logic in the Microkernel (`packages/kernel`)**
   - `packages/kernel` provides generic registries (`ServiceRegistry`, `PluginManager`, `CommandRegistry`, `EventBus`, `SlotRegistry`, `ContextMenuService`, `StyleTokenService`, `DocumentService`, `DocExtensionBridge`, `MarkdownPipeline`, `WorkspaceIndexService`, `ProfileService`, and cross-platform `VfsService`).
   - Do **not** hardcode UI panels, Markdown rendering rules, themes, or feature buttons inside `packages/kernel` or `apps/desktop`. Put them in a plugin consuming only `@looma/plugin-sdk`.
2. **Public SDK Parity (No Backdoor APIs)**
   - Built-in plugins (`plugins/builtin-*`), example plugins (`plugins/example-*`), and external third-party plugins must import only from `@looma/plugin-sdk` (and shared dumb components from `@looma/ui-kit` where appropriate).
3. **Standard Markdown First & Living Markdown Graceful Degradation**
   - Standard CommonMark / GFM documents must stay clean and lossless (preserve original `CRLF`/`LF` line endings, UTF-8 BOM stripping without corrupting content, and trailing two-space hard breaks).
   - Interactive plugins should degrade gracefully when opened in external viewers (e.g. `.draw.svg` files embedded via standard `![](...)`).
4. **RAII Resource Discipline (`ctx.subscriptions.add(...)`)**
   - Every service registration, command, event listener, slot, context menu entry, widget provider, or DOM listener registered in `activate(ctx)` **must** be tracked via `ctx.subscriptions.add(...)` so deactivating or hot-reloading the plugin leaves zero leaks.
5. **Cross-Platform VFS Safety**
   - Always release recursive `fs.watch` handles before renaming, moving, or trashing directories to prevent Windows `EBUSY` locks. Never silently delete files permanently—always route deletes through the OS trash.

---

## Repository Layout

```text
Looma/
├── packages/
│   ├── plugin-sdk/          # L1 Public contract & TypeScript definitions (@looma/plugin-sdk)
│   ├── kernel/              # L0 Pure microkernel & Node/Renderer VFS services (@looma/kernel)
│   └── ui-kit/              # Theme-tokenized presentational UI primitives (@looma/ui-kit)
├── apps/
│   └── desktop/             # Electron Main / Preload / Renderer shell & electron-builder config
├── plugins/
│   ├── builtin-*/           # 11 core built-in workbench plugins
│   └── example-*/           # 3 four-plane flexibility proof plugins
├── templates/
│   └── plugin-starter/      # Zero-build external plugin starter template
├── tests/
│   ├── unit/                # Vitest unit & regression tests
│   └── e2e/                 # Playwright real Electron end-to-end tests
├── assets/                  # Source SVGs, icon generator script, and generated icons
└── docs/                    # Architecture docs, AI plugin spec, screenshots, project memory
```

---

## Development Setup

```bash
pnpm install
pnpm dev
```

### Mandatory Pre-PR Verification Gate

All pull requests are verified by `.github/workflows/ci.yml`. Please run these checks locally before opening a PR:

```bash
pnpm typecheck      # Strict TypeScript check (strict: true, 0 errors)
pnpm lint           # ESLint (0 errors, 0 warnings)
pnpm format:check   # Prettier check (run `pnpm format` to fix)
pnpm test           # Vitest unit test suite
pnpm build          # Build @looma/plugin-sdk + @looma/desktop
pnpm test:e2e       # Playwright real Electron UI E2E suite
```

> **Windows Note**: If your host environment sets `ELECTRON_RUN_AS_NODE=1` (common inside IDE terminals), always use `pnpm dev`, `pnpm start`, or `pnpm test:e2e`—they automatically sanitize `ELECTRON_RUN_AS_NODE` and `NODE_OPTIONS` before launching Electron.

---

## Building External Plugins

Want to add a new feature without touching the core repository? Consider publishing it as an external Looma plugin!

- Read [docs/PLUGIN_AI_SPEC.md](docs/PLUGIN_AI_SPEC.md) for the complete zero-build plugin contract.
- Copy [templates/plugin-starter/](templates/plugin-starter/) into `<UserData>/plugins/<your-plugin-id>/` and test live with one-click hot reload inside Looma's Plugin Manager.
- Follow the `manifest.json` metadata schema (`id`, `name`, `version`, `apiVersion`, `engines.looma`, `main`, `styles`, `repository`, `license`, `capabilities`) so your plugin is ready out of the box for the upcoming **V1.1 `looma-registry` Marketplace**.

---

## Release Process (Maintainers)

Releases are fully automated via `.github/workflows/release.yml`:

1. Bump versions in `package.json`, `apps/desktop/package.json`, and `packages/plugin-sdk/package.json` as needed, and update `CHANGELOG.md`.
2. Commit the release preparation on `main`.
3. Create and push an annotated tag starting with `v` (e.g., `git tag -a v1.0.0 -m "Release v1.0.0" && git push origin v1.0.0`).
4. GitHub Actions automatically verifies the build, packages Windows (NSIS Installer + Green Portable ZIP), macOS (arm64/x64 DMG + ZIP), and Linux (AppImage + deb), computes `SHA256SUMS.txt`, and publishes the GitHub Release.
