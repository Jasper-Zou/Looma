<div align="center">
  <img src="assets/logo.svg" alt="Looma Logo" width="88" height="88" />
  <h1>Looma</h1>
  <p><strong>A minimalist, strictly plugin-first cross-platform Markdown editor &amp; Living Document workspace.</strong></p>
  <p>
    <a href="README.zh-CN.md">简体中文</a> ·
    <a href="docs/ARCHITECTURE.md">Architecture</a> ·
    <a href="docs/PLUGIN_AI_SPEC.md">AI-Native Plugin Spec</a> ·
    <a href="CONTRIBUTING.md">Contributing</a> ·
    <a href="CHANGELOG.md">Changelog</a>
  </p>
  <p>
    <a href="https://github.com/Jasper-Zou/Looma/actions/workflows/ci.yml"><img src="https://github.com/Jasper-Zou/Looma/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <img src="https://img.shields.io/badge/license-MIT-5E6AD2.svg" alt="License: MIT" />
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-10B981.svg" alt="Platforms" />
    <img src="https://img.shields.io/badge/architecture-All%20is%20Plugin-7C86F7.svg" alt="All is Plugin" />
    <img src="https://img.shields.io/badge/markdown-CommonMark%20%2F%20GFM-0F172A.svg" alt="CommonMark / GFM" />
  </p>
</div>

---

**Looma** (from _Loom_) is an open-source desktop Markdown editor built on a radical **"All is Plugin"** microkernel architecture. By default, your files remain **100% standard CommonMark / GFM** with zero proprietary lock-in. At the same time, every layer of the application—from status bar items and inline buttons to embedded vector canvases and the **entire window shell itself**—is a replaceable plugin consuming the exact same public `@looma/plugin-sdk`.

<div align="center">
  <img src="docs/screenshots/en/hero-light-live.png" alt="Looma Live Preview with Living Markdown actions and inline vector sketch" width="100%" />
  <p><em>Obsidian Indigo Light · Single-pane Live Preview, silent three-section accordion sidebar, inline status pills, interactive action blocks, and editable <code>.draw.svg</code> vector diagrams.</em></p>
</div>

---

## Highlights

- **Strict "All is Plugin" Four-Plane Architecture** — `packages/kernel` contains zero hardcoded UI or Markdown features. All 12 built-in workbench plugins (including headless `builtin.document-commands`), 3 reference example plugins, and third-party external plugins run strictly on the public `@looma/plugin-sdk` (no private backdoor APIs), with runtime `manifest.capabilities` enforcement and multi-file `looma-plugin://` ESM loading.
- **Standard Markdown First, Living Markdown Opt-In** — Your `.md` files stay pure CommonMark / GFM with lossless EOL (`CRLF`/`LF`) and trailing-space preservation. Interactive extensions degrade gracefully: embedded sketches are standard `.draw.svg` vector files referenced via `![](...)`, so they render cleanly on GitHub and any other Markdown viewer.
- **Four-Mode Seamless Editor** — Powered by CodeMirror 6 + Lezer AST: switch effortlessly between **Live Preview**, **Split View**, **Source**, and **Reading** modes without losing cursor position, scroll state, or `Ctrl+Z` undo history.
- **18 Built-in Themes + Five-Layer CSS Token Engine** — 6 curated color palettes (_Obsidian Indigo_, _Nordic Teal_, _Atelier Copper_, _Cobalt Precision_, _Rose Quartz_, _Monochrome Ink_) × 3 modes (_Light_, _Dark_, _Eye-Care_), plus live visual sliders for typography (`11px–36px`), UI zoom (`11px–24px`), spacing, custom CSS export, and shareable **Loom Profiles** (`IProfileService`).
- **Installed & Green Portable Dual Mode** — One binary, two run modes: place a `portable` marker file (or `UserData/` folder) beside the executable to enter zero-registry Portable Mode automatically; otherwise Looma uses the OS standard user data directory.
- **100% Local-First & Offline** — Zero telemetry, zero cloud accounts, zero mandatory AI. An optional `IAIProvider` contract is reserved purely for third-party opt-in plugins.

---

## Visual Tour

### Dark Mode Split Preview (Frontmatter · Aligned GFM Tables · Syntax Highlighting · Footnotes)

<img src="docs/screenshots/en/dark-split-preview.png" alt="Looma Obsidian Indigo Dark Split Preview" width="100%" />

### Plane A · Full-Shell Replacement (`example.shell-zen` in Atelier Copper Eye-Care)

Any plugin can register a higher-priority `IWorkbenchShell` to replace the entire window chrome—while keeping every open file, editor state, and undo stack intact, with automatic crash-isolation fallback to the default shell.

<img src="docs/screenshots/en/zen-shell-plane-a.png" alt="Looma Plane A Full Shell Replacement in Zen Mode" width="100%" />

### Visual Appearance Customizer & 6 × 3 Theme Engine

<img src="docs/screenshots/en/appearance-customizer.png" alt="Looma Settings Center and Appearance Customizer" width="100%" />

---

## Four-Plane Plugin Architecture

| Plane                             | Core Contract                                                          | What Plugins Can Do                                                                                                                                                                     | Included Proof Plugin                                            |
| :-------------------------------- | :--------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------- |
| **Plane A · Shell & Layout**      | `IWorkbenchShell`, `ILayoutEngine`                                     | Replace the entire window shell or declarative layout blueprint with crash-safe fallback and state preservation                                                                         | `builtin.workbench-shell`, `example.shell-zen`                   |
| **Plane B · Workbench Slots**     | `ISlotRegistry`, `IContextMenuService`                                 | Inject, order, hide, or replace items in titlebar, sidebar, statusbar, command palette, settings, and right-click menus                                                                 | 11 core `builtin.*` plugins                                      |
| **Plane C · Document Flow**       | `IBlockWidgetProvider`, `IInlineWidgetProvider`, `DocumentTransaction` | Render interactive UI blocks (`:::actions`), inline pills (`[status:DONE]`), vector canvases, slash `/` menus, selection bubbles, and gutter controls—all integrated with `Ctrl+Z` undo | `example.inline-actions`, `example.inline-sketch`                |
| **Plane D · Multi-View & System** | `IViewProvider`, `IVfsService`, `IWorkspaceIndexService`               | Attach custom views to `.md` or other file types (`.draw.svg`, mind maps, slides), read/watch workspace files safely without Windows `EBUSY`, and add incremental workspace indexes     | `builtin.editor-cm6`, `example.inline-sketch` (`.draw.svg` view) |

> Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the complete microkernel design and [docs/PLUGIN_AI_SPEC.md](docs/PLUGIN_AI_SPEC.md) to build zero-build external plugins (or hand the spec directly to an AI coding assistant to generate hot-reloadable plugins in seconds).

---

## Built-in & Demonstration Plugins (V1.0)

**12 Core Workbench Plugins** (all implemented via `@looma/plugin-sdk`):

1. `builtin.workbench-shell` — Pure UI default shell: frameless custom titlebar, floating-canvas layout, and crash-safe shell fallback (can be disabled when another `IWorkbenchShell` is active).
2. `builtin.document-commands` — Headless file & document command lifecycle (`file.new/open/save/close/reload`, unsaved confirmation dialog, `looma://` deep links, and universal input context menu) decoupled from any UI shell.
3. `builtin.editor-cm6` — CodeMirror 6 four-mode Markdown editor (Live Preview / Split / Source / Reading) with AST hiding, optional collapsed markers, Frontmatter cards, footnotes, syntax highlighting, and self-contained scoped CSS.
4. `builtin.sidebar-explorer` — Silent three-section accordion (_Open / Folder / Outline_) with hover-revealed actions, `F2` rename, `Del` OS trash, drag-and-drop move, filter, dynamic custom view extensions, and full-text workspace search.
5. `builtin.command-palette` — Command palette (`Ctrl+Shift+P`) and Quick Open file switcher (`Ctrl+P`).
6. `builtin.find-replace` — Unified Find & Replace overlay across Edit, Split, and Reading modes (live match counter, case, CJK-safe whole-word, regex `$1` capture groups).
7. `builtin.theme-system` — 6 palettes × 3 modes (18 themes), five-layer CSS Token customizer, plugin theme registration, and custom CSS export.
8. `builtin.keybindings` — Visual shortcut editor distinguishing explicit _Unbind_ from _Reset to Default_, with live conflict detection.
9. `builtin.settings-center` — Dynamic settings center + **Loom Profiles** snapshot import/export.
10. `builtin.plugin-manager` — Enable/disable built-in & external plugins, inspect load timings & crash isolation logs, load/remove local plugin folders, and one-click hot reload.
11. `builtin.i18n` — Simplified Chinese (`zh-CN`) and English (`en-US`) runtime language switching across shells, dialogs, and right-click menus.
12. `builtin.session-guard` — Session restore, optional auto-save, crash draft recovery, external file change detection banner, and safe dirty-close guard.

**3 Flexibility Proof Plugins**:

- `example.shell-zen` — Full Plane A window shell takeover into distraction-free writing mode.
- `example.inline-actions` — Plane C interactive `:::actions` command/transform blocks & `[status:...]` / `[btn:...]` inline widgets with full `Ctrl+Z` undo.
- `example.inline-sketch` — Plane C + D Living Markdown `.draw.svg` inline vector drawing board & standalone `.draw.svg` file editor.

---

## Installation & Portable Mode

Download pre-built binaries from [GitHub Releases](https://github.com/Jasper-Zou/Looma/releases) (published automatically on every `v*` tag):

- **Windows**: `Looma-Setup-<version>-win-x64.exe` (NSIS installer) or `Looma-<version>-win-x64-portable.zip` (**Green Portable Edition** — unzip anywhere and run `Looma.exe`, zero registry writes, all data saved in `./UserData/`).
- **macOS**: `Looma-<version>-mac-arm64.dmg` (Apple Silicon) / `Looma-<version>-mac-x64.dmg` (Intel).
- **Linux**: `Looma-<version>-linux-x64.AppImage` or `.deb`.

> **First-Launch Note (Unsigned Open-Source Builds)**: Pre-built GitHub Release binaries are not yet commercially code-signed.
>
> - **Windows**: If Windows SmartScreen displays _"Windows protected your PC"_, click **More info** → **Run anyway**.
> - **macOS**: If macOS Gatekeeper says the app is damaged or from an unidentified developer, run `xattr -cr /Applications/Looma.app` in Terminal (or right-click → **Open**).

### Loading External Plugins

Drop any plugin folder containing `manifest.json` + `index.js` (including multi-file relative `import './helper.js'` modules) into `<UserData>/plugins/<plugin-id>/` (or click **Load Local Plugin Directory** inside the Plugin Manager). A ready-to-copy zero-build template lives in [templates/plugin-starter/](templates/plugin-starter/).

---

## Development Quick Start

### Prerequisites

- **Node.js** `>= 20` (tested on Node 22 & 24)
- **pnpm** `>= 10` (`corepack enable` or `npm i -g pnpm`)

### Commands

```bash
# 1. Install dependencies
pnpm install

# 2. Launch Looma in development mode (hot reload)
pnpm dev

# 3. Run full quality gate (typecheck + lint + unit tests)
pnpm verify

# 4. Build SDK & Desktop production bundle
pnpm build

# 5. Launch production build locally
pnpm start

# 6. Run Playwright real Electron E2E test suite
pnpm test:e2e

# 7. Package installers locally
pnpm package:win    # Windows NSIS installer + Green Portable ZIP
pnpm package:mac    # macOS DMG + ZIP (on macOS)
pnpm package:linux  # Linux AppImage + deb (on Linux)
```

---

## Roadmap

- **V1.0 (Current)** — Microkernel, public `@looma/plugin-sdk`, 11 core workbench plugins, 3 flexibility-proof plugins, zero-build external plugin hot-reload, cross-platform CI/CD & Green Portable edition.
- **V1.1 (Next)** — Official **GitHub Plugin Marketplace** plugin (`official.marketplace`) backed by a lightweight `looma-registry` index, plus official opt-in extensions (KaTeX math, Mermaid diagrams, multi-format export, mind-map & slide views).

---

## License

Released under the [MIT License](LICENSE).
