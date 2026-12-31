# Changelog

All notable changes to **Looma** are documented in this file. This project adheres to [Semantic Versioning](https://semver.org/).

---

## [1.1.1] - 2026-12-31

Comprehensive quality, state-safety, security hardening, and UX polish release closing every P0/P1/P2 finding from the two-pass independent system & real-window UX audit (95 unit tests + 5 official plugin tests + 20 real Electron E2E tests).

### Data Safety & Security Hardening (P0 + Capability Proxy)

- **Safe Mode RAII Restoration (`P0-1`)**: `PluginManager` now tracks all plugins suspended by Safe Mode (`suspendedBySafeMode`) and automatically restores them in topological dependency order when exiting Safe Mode; Plugin Manager locks non-essential plugin toggles and suppresses `enabledMap` writes while Safe Mode is active.
- **Dirty Reload Guard (`P0-2`)**: `file.reload` (`F5`) now prompts for explicit confirmation before discarding unsaved edits and clearing undo history on dirty documents (clean documents continue reloading silently).
- **Destructive Action Guards (`P2-8`)**: Moving files/folders with unsaved open documents to Trash from the Sidebar now prompts for confirmation; uninstalling plugins or removing external directories in Plugin Manager / Marketplace now displays an in-modal confirmation banner.
- **Capability Proxy Hardening (`P2-1`)**: Extended runtime `manifest.capabilities` enforcement to `services.pin()`, `styles.setActiveTheme()`, and `ctx.shellHost` (preventing external plugins from pinning restricted/view services or faulting other shells).

### Core UX Flow, Bilingual i18n & Visual Polish (P1 + P2)

- **Settings & Input Reliability (`P1-1`, `P1-2`, `P2-4`)**: Replaced live-clamping numeric boxes with transactional `DraftNumberInput` (smooth multi-digit entry, `Enter`/blur clamp commit, and working `Esc` rollback that preserves the Settings modal); fixed right-click Paste/Cut on `<input type="number">` without `setSelectionRange` errors; moved Appearance & Typography to the default Settings landing tab with quick Light / Dark / Eye-Care pills and tightened labels.
- **Focus, Hotkey & Popup Layering (`P1-3`, `P1-5`, `P1-7`, `P1-8`, `P1-9`, `P1-10`)**: Shielded background global shortcuts while any modal is open; disabled Find/Replace mutations in Pure Reading mode; added `hiddenInPalette` to hide 6 internal/parameter-only commands from Command Palette and added an interactive `Ctrl+G` Go-to-Line modal; expanded Keybindings Manager to all user-facing commands while rejecting bare single-letter bindings and fixing macOS `Alt` keycode normalization; gated editor selection bubble on editor focus/modal/mode; prefilled Find bar from single-line selection, returned focus on close, and layered `Esc` so Slash menu closes before Find bar.
- **Markdown, Preview & Living Docs (`P1-4`, `P2-2`, `P2-3`, `P2-5`, `P2-6`, `P2-9`, `P2-11`)**: Aligned preview relative link resolution with `workspaceRoot` for cross-subdirectory navigation; fixed bold YAML Frontmatter in Live, Split Left, and Source modes; introduced WCAG AA `--looma-tok-*` syntax tokens across all 18 themes plus Live Preview fenced code card styling; added read-only `markdownPipeline` preview rendering for `example.inline-actions`; adapted `.draw.svg` sketch boards to dark themes with disabled button states and safe read-only preview for external non-Looma SVGs; eliminated dark-mode cold-start white flash via persisted `window-state.json` background color; improved narrow-window split padding.
- **Zero-Churn Hot Paths, Complete `en-US` i18n & Ecosystem Polish (`P1-11`, `P2-7`, `P2-10`, `P2-12`)**: Filtered `SlotRegistry` notifications by per-slot visibility signature; isolated `FindReplaceBar`, `ExternalChangeBanner`, `SidebarExplorerView`, and `example.shell-zen` from keystroke re-renders; unified Title-Case shortcut formatting (`Ctrl+Shift+P`), closable/hover-pausable Toasts, core-plugin lock hints, and Profile JSON copy; completed full `en-US` localization across tooltips, select options, banners, placeholders, and Toasts; upgraded `templates/plugin-starter` to `{ key, __loomaMount }` + `lastUiSig`; released **`official.split-scroll-sync` v1.0.2** with `mousedown.preventDefault()` on statusbar buttons and updated `looma-registry`.

---

## [1.1.0] - 2026-12-30

Official GitHub Plugin Marketplace, strict source-line split-screen scroll & preview-editor foundation, Windows taskbar icon & file-association fixes, and full two-round security/adversarial audit closure (89 unit tests + 5 official plugin tests + 19 real Electron E2E tests).

### Official GitHub Plugin Marketplace (`official.marketplace`)

- **All-is-Plugin Marketplace Architecture**: Built as a default-enabled official plugin contributing the Marketplace tab (`plugin-manager.tab`), `Ctrl+Shift+M` command, and Mirror/Source settings; disabling `official.marketplace` immediately returns Looma to 100% pure offline local mode.
- **Zero-Dependency Secure ZIP Installer & Atomic Swap**: Pure Node ZIP parser with IEEE CRC-32, SHA-256 verification inside the mirror fallback loop (auto-falling back to GitHub origin if a mirror returns bad/hijacked payloads), Zip-Slip / POSIX symlink / 20 MB ZIP-bomb protection, macOS Finder `__MACOSX/` & `._*` metadata skipping, SemVer 2.0.0 prerelease comparison, atomic backup swap, automatic rollback on activation failure, and `looma-plugin://local/<id>/~g<N>/...` generational cache busting for zero-restart multi-file ESM hot updates.
- **Defense-in-Depth Security Hardening**:
  - Manual per-hop HTTPS redirect validation (max 5 hops) blocking HTTPS→HTTP downgrades and SSRF to loopback, unspecified (`0.0.0.0` / `[::]`), RFC 1918/CGNAT/link-local IPv4, and IPv6 ULA/link-local/`::ffff:*` addresses while allowing all public hostnames (including `fc*`/`fd*` domains).
  - Strict `expectedVersion` and `expectedCapabilities` enforcement on install/update, unified permission consent with `+ New` permission highlights across single install, batch **Update All**, and 2-step **Local `.zip` Import** (in-memory inspect → user consent → TOCTOU SHA-256 & capability re-check).
  - Strict plugin ID allowlist blocking `.staging`, dot-prefixed/suffixed IDs, `..`, and Windows reserved device names (`CON`, `NUL`, `COM1`, etc.); cross-`sourceDir` same-ID conflict resolution; offline uninstall directly from the **Installed** tab.
- **Decoupled Companion Ecosystem Repositories**:
  - `Jasper-Zou/looma-registry`: Static `registry.json` index with zero-dependency CI PR validator enforcing official-namespace whitelisting, cumulative 20 MB ZIP bomb protection, `manifest.main`/`styles`/`apiVersion` checks, and manual per-hop HTTPS/anti-SSRF validation.
  - `Jasper-Zou/looma-official-plugins`: Hosts Looma's first high-frequency official plugin **`official.split-scroll-sync` v1.0.1**, installable in one click from the in-app Marketplace.

### Split-Screen Strict Source-Line Alignment & Future Preview Editor Base

- **Full Block-Level Source Line Map**: Annotated every rendered Markdown block (`h1`–`h6`, `p`, `li` including multi-level nested lists & code blocks inside lists, `tr` table header/rows, `pre`, `blockquote`, `hr`, block HTML, YAML Frontmatter, and 1-based GFM footnotes) with exact `[data-looma-line, data-looma-line-end]` attributes and cached leaf node lookup.
- **Public `ISplitScrollBridge` & `IPreviewPaneProvider` SDK Contracts**: Exposed strict line-metric queries, bidirectional scroll/click/navigate hooks with per-`docId` isolation, `activeEditingPane` tracking (preserving editor focus across `Live ↔ Split` switches), smart 3-state Outline routing (always jumps active editing pane, or both panes when idle), and a capability-guarded `PreviewPaneProviderToken` slot ready for future WYSIWYG preview-side live editing with UTF-16 surrogate-safe `computeMinimalDiff`.
- **Full Plugin Bilingual Support**: Extended Command Palette, Keybindings Manager, and Settings Center (including select dropdown options) to resolve plugin-registered `ctx.i18n` locale overlays seamlessly in `zh-CN` and `en-US`.

### Windows Desktop Polish

- **Taskbar Icon Spec Fix**: Encoded `16px–128px` ICO frames as de-premultiplied 32-bit BGRA DIB + 1bpp AND masks (keeping 256px PNG) per Microsoft ICO spec, and added explicit `nativeImage` window icon + isolated `AppUserModelID` (`com.looma.editor` / `.portable` / `.dev`) and dedicated `Looma.Markdown` ProgID to eliminate blank taskbar icons and duplicate "Open With" entries.

---

## [1.0.1] - 2026-12-30

Comprehensive security, performance, reliability, and V1.1 Plugin Marketplace readiness release following full architecture audit and verification (73 unit tests + 17 real Electron E2E tests).

### Security & Plugin Trust Boundaries

- **Electron Hardening**: Enabled Electron `sandbox: true`, enforced strict production CSP (zero `'unsafe-inline'` scripts), gated `window.__loomaKernel` to dev/E2E only, and replaced global `window.loomaDesktop` IPC exposure with a one-shot preload bridge claim consumed exclusively at bootstrap.
- **Runtime `manifest.capabilities` Guard**: External plugins now run through capability-enforcing proxies covering `VfsServiceToken` (read-only wrapper when only `vfs.read`), `WorkbenchShellToken`, slots, widgets, pipelines, views, styles, deep links, and scoped settings, while blocking access to `PluginManagerToken` and `DesktopBridgeToken`.
- **Main-Process VFS & Plugin Path Boundaries**: Enforced authorized path boundaries with `fs.realpathSync` symlink protection (including read-only sibling image roots for standalone documents and automatic re-authorization after rename/move) plus `allowExternalDeepLink` command allowlisting in `example.inline-actions` and ReDoS guards on regex search.

### Performance & Reliability

- **Typing Hot-Path Overhaul**: Eliminated closed Find bar dispatch spam, unified Live Preview block scan caching, added 140ms split-preview debouncing with `mtime`-validated image caching, isolated default shell & statusbar metrics from per-keystroke re-renders, and split renderer bundles via Vite `manualChunks` (`index.js` reduced by 75% to 601 kB).
- **Async VFS & Durability**: Migrated `NodeVfsService` to non-blocking `fs.promises`, added `mtime` zero-read incremental workspace indexing with orphan pruning, `EXDEV` cross-device move fallback, reference-counted watchers, and atomic temp+rename JSON writes.
- **Core Bug Fixes (B-01 – B-16)**: Fixed external DOM shell re-renders, Command Palette `fmt.*` focus visibility, dynamic `IMarkdownPipeline` refresh, external theme/pinned-shell startup persistence, circular plugin activation protection, disk-reload `Ctrl+Z` pollution, per-doc session timers, multi-fault shell recovery, `SlotItemBoundary` hot-reload recovery, Find/Replace self-matching loop (`foo → foobar`), POSIX case-sensitive path keys, and multi-monitor off-screen window clamping.

### Architecture Purification, V1.1 Foundations & UX

- **All-is-Plugin Decoupling**: Extracted headless `builtin.document-commands` from `builtin.workbench-shell`, moved all CodeMirror 6 & Preview CSS into scoped plugin stylesheets, removed 4 unused slot IDs, refactored CM6 into per-`docId` compartments/controllers, and added `.looma-*` utility classes + stateful `{ key, __loomaMount }` DOM handles.
- **Multi-File External ESM & F11 Extensions**: Added privileged `looma-plugin://` protocol supporting relative `import './helper.js'` in zero-build external plugins, dynamic `extraExtensions` in `scanDirectory`, and one-click external directory removal in Plugin Manager.
- **UI & Full Bilingual i18n**: Fixed Zen Mode right-edge scrollbar and custom theme toggle, added optional collapsed Live Preview syntax markers, and completed full `zh-CN` / `en-US` translations across commands, context menus, dialogs, keybindings, profiles, and native OS file dialogs.
- **CI/CD**: Upgraded GitHub Actions workflows to Node 24 native actions (`checkout@v7`, `setup-node@v7`, `pnpm/action-setup@v6`, `upload-artifact@v7`, `download-artifact@v8`, `action-gh-release@v3`).

---

## [1.0.0] - 2026-12-29

Initial open-source V1.0 release of **Looma** — a minimalist, strictly plugin-first cross-platform Markdown editor and Living Document workspace.

### Architecture & SDK (`@looma/kernel`, `@looma/plugin-sdk`)

- **Four-Plane "All is Plugin" Microkernel**: Zero hardcoded UI or Markdown features in the kernel; all built-in, example, and external plugins consume the same public `@looma/plugin-sdk`.
- **Core Registries & Isolation**: `ServiceRegistry` (`register` / `override` / `decorate` + user `pin`), `PluginManager` (topological dependency sorting, lifecycle, load-time telemetry, crash-isolation circuit breaker, Safe Mode), `CommandRegistry` (context `when` evaluator), `EventBus` (`before` cancellation / `after`), `SlotRegistry`, and unified theme-aware `ContextMenuService`.
- **Visual & Workspace Engines (F1–F11)**: Five-layer `--looma-*` CSS Token engine (`IStyleTokenService`), strict CommonMark/GFM pipeline (`IMarkdownPipeline`), sidecar metadata store (`IDocumentMetaStore`), capability declarations & zero-build external plugin hot reload, Loom Profiles (`IProfileService`), incremental workspace index (`IWorkspaceIndexService`), multi-file `IViewProvider`, and `looma://cmd/...` Deep Link support.
- **Cross-Platform VFS & Dual Mode**: Lossless `CRLF`/`LF` preservation, UTF-8 BOM handling, binary/oversize guard (>32 MB), OS trash deletes, recursive `fs.watch` handle teardown preventing Windows `EBUSY`, and automatic Installed / Green Portable dual mode (`portable` marker or `UserData/` folder).

### Built-in Workbench Plugins (11)

- `builtin.workbench-shell`: Modern floating-canvas frameless window shell with crash-safe shell fallback and unified context menu portal.
- `builtin.editor-cm6`: CodeMirror 6 four-mode Markdown editor (Live Preview / Split / Source / Reading) with Lezer AST hiding, YAML Frontmatter cards, aligned GFM tables, code-safe footnotes, entity-safe syntax highlighting, hover copy-code buttons, image paste/drop, and cached `EditorState` preserving `Ctrl+Z` undo across tab/mode/shell switches.
- `builtin.sidebar-explorer`: Silent three-section accordion (_Open / Folder / Outline_) with hover-revealed actions, `F2` rename, `Del` OS trash, drag-and-drop move, filter, and full-text workspace search.
- `builtin.command-palette`: Command Palette (`Ctrl+Shift+P`) and Quick Open (`Ctrl+P`).
- `builtin.find-replace`: Unified Find & Replace overlay across Edit, Split, and Reading modes with CJK-safe whole-word and regex `$1` replacement.
- `builtin.theme-system`: 6 palettes × 3 modes (18 built-in themes), visual Appearance Customizer (`11px–36px` editor font, `11px–24px` UI scale), plugin theme support, and CSS export.
- `builtin.keybindings`: Visual keybinding editor distinguishing explicit Unbind from Reset to Default, with conflict detection.
- `builtin.settings-center`: Dynamic plugin settings center + Loom Profile import/export.
- `builtin.plugin-manager`: Plugin management UI with local directory loading, `<UserData>/plugins/` auto-discovery, timing telemetry, error inspection, and one-click hot reload.
- `builtin.i18n`: Runtime Simplified Chinese (`zh-CN`) and English (`en-US`) language switching.
- `builtin.session-guard`: Session restore, auto-save, crash draft recovery, external file change notification banner, and dirty-close confirmation guard.

### Four-Plane Flexibility Proof Plugins (3)

- `example.shell-zen`: Plane A full-window shell takeover into distraction-free Zen Mode with zero document/cursor/undo loss.
- `example.inline-actions`: Plane C interactive `:::actions` blocks and `[status:...]` / `[btn:...]` inline pills integrated with `DocumentTransaction` and `Ctrl+Z` undo.
- `example.inline-sketch`: Plane C + D Living Markdown `.draw.svg` inline vector drawing board and standalone `.draw.svg` file view.

### Packaging, CI/CD & Documentation

- Cross-platform `electron-builder` packaging for Windows (NSIS Installer + zero-extraction Green Portable ZIP), macOS (arm64/x64 DMG + ZIP), and Linux (AppImage + deb).
- GitHub Actions CI (`ci.yml`: typecheck, lint, format, unit tests, Windows + Linux E2E) and tag-triggered Release pipeline (`release.yml` with `SHA256SUMS.txt`).
- Bilingual `README.md` / `README.zh-CN.md`, `CONTRIBUTING.md`, `docs/ARCHITECTURE.md`, `docs/PLUGIN_AI_SPEC.md`, and `templates/plugin-starter/`.
