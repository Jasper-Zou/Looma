# Changelog

All notable changes to **Looma** are documented in this file. This project adheres to [Semantic Versioning](https://semver.org/).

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
