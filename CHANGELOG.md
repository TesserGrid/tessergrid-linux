# Changelog

All notable changes to **TesserGrid for Linux** will be documented in this file.

## [0.2.0] - 2026-12-28

### Added
- **Hybrid Named Workspaces & Desktops (macOS v0.2.0 Parity)**:
  - **App Workspaces (`LogicalWorkspace`)**: Create named contexts (with starter templates like *Work* `Alt+W` and *Comms* `Alt+C`) pairing an icon, optional grid layout, optional pinned apps (with optional *Hide other apps on switch* focus mode), and a 1-keystroke global shortcut with zero workspace switch animation delay.
  - **Desktops (Custom Names & Shortcuts)**: Rename native workspaces/desktops across GNOME, KDE Plasma 6, and X11 (replacing generic `Workspace 1 / Desktop 1` labels in the Top Bar, Drag-to-Snap HUD, Grid Editor, and Settings) and assign optional custom global shortcuts to jump directly to them.
- **Multi-Monitor Top Bar Workspace Indicator & Switcher**: Added a **Show Active Workspace Name in Top Bar** option in GNOME Preferences (and KWin HUD/indicator config) displaying the active App Workspace or every monitor's active Desktop side by side (e.g., `Work · Docs`) in left-to-right display order, plus a **Workspaces** switcher menu in the GNOME top bar.
- **GNOME, KDE & X11 Target Support**:
  - **GNOME Shell**: New **Workspaces** Preferences tab, 12+12 dynamic GSettings global shortcut slots for App Workspaces and Desktops, cross-category shortcut conflict indicators, live workspace switching & window visibility management, and top-bar label indicator.
  - **KDE Plasma 6**: KWin `ShortcutHandler` slots for App Workspaces (1–8), Clear Active Workspace, and Desktops (1–8), KConfig workspace overrides, custom desktop names in overlay/editor HUDs, and window focus/minimize switching.
  - **X11 CLI (`tessergrid-x11`)**: Added `list-workspaces`, `create-workspace`, `switch-workspace`, `clear-workspace`, `delete-workspace`, `rename-desktop`, and `switch-desktop` commands.
- **In-App Updates with Progress Popup**: Added on-demand GitHub Releases update checking and **Install & Relaunch** with a dedicated download progress popup (live progress bar, byte/percentage status, SHA-256 verification, and a **Relaunching TesserGrid…** stage) across GNOME Shell Preferences, KDE Plasma 6 config, and the `tessergrid-x11` CLI (`check-update` / `update`).
- **Schema v3 Persistence & Test Coverage**: Persisted custom Desktop names, Desktop shortcuts, App Workspaces, and indicator preferences with backwards-compatible v1/v2 JSON migration, verbatim macOS v0.2.0 JSON interop, safe layout deletion, stale workspace pruning, cross-shortcut conflict deduplication, and expanded Vitest suites (82 passing tests).

### Improved & Hardened
- **GNOME Performance, Memory & Accessibility**: Fixed `MetaWindow` reference leaks on `unmanaged`, deduplicated `runtime-context` dconf writes, diffed dynamic keybinding slots, deferred menu rebuilds until opened, pinned `gi://Soup?version=3.0`, escaped dynamic Pango markup, switched shortcut rows to `apply`-only commits with full GSettings sync, streamed update downloads to a private cache file with cancel support and mandatory SHA-256 verification (`SHA256SUMS.txt` fallback), and added accessible labels/descriptions.
- **KDE Plasma 6 & X11 CLI Hardening**: Added real semver release checking and verified package handoff in `config.qml`, gated HUD workspace names on `showWorkspaceNameInMenuBar`, matched both `resourceClass`/`desktopFileName` and `gtk_application_id`/`wm_class`, streamed X11 CLI updates with timeouts/size caps/atomic rename and mandatory SHA-256 checks, and stamped KDE/X11 versions during release builds.

## [0.1.1] - 2026-12-26

### Fixed
- **Cross-Monitor Sweep-Drag Target Reset**: Cleared `activeTarget` alongside `sweepAnchorTarget` in `TesserGridController.updateMoveDrag` when crossing to a different display during sweep-spanning.
- **Max-Depth Split Tree Truncation**: Prevented empty leaf IDs from surviving `sanitizeSplitNode` when truncating deeply nested mosaic trees.
- **UTF-8 Payload Size Guard**: Fixed 3-byte UTF-8 size check in `workspaceState.ts` so multibyte payloads exceeding 2 MB are reliably rejected.
- **Zero-Sized Grid Clamping & Non-Finite Guards**: Fixed `expandCellSpan` on zero-sized grids and added `NaN`/`±Infinity` guards across `gridLayout.ts`, `splitNode.ts`, `appSettings.ts`, `controller.ts`, and `gridEditorSession.ts`.

### Improved
- **Expanded Automated Test Suite**: Grew Vitest coverage from 34 to **76 passing tests across 13 files** (covering edge cases, full 19-shortcut controller runtime, 50-step editor undo/redo/forking, cross-platform macOS/Windows JSON interop, X11 CLI, KWin engine, and seeded property invariants).
- **CI & Release Tooling**: Upgraded GitHub Actions workflows to Node 24-compatible versions (`actions/checkout@v7`, `actions/setup-node@v7`, `actions/upload-artifact@v7`, `pnpm/action-setup@v6`).

## [0.1.0] - 2026-12-25

### Added
- **Shared `@tessergrid/grid-core` Engine**: Zero-dependency TypeScript core implementing regular `Row × Column` and Dynamic Mosaic (split-tree / bento) grids, divider auto-span & sweep-span hit-testing, real-time linked window resizing, per-window undo history, `WorkspaceState` v2 persistence, and `LayoutsExportBundle` v1 JSON import/export 100% compatible with `tessergrid-macos`.
- **Full Feature Parity with TesserGrid for macOS v0.1.6**:
  - **Default & Custom Grid Grouping**: Grouped built-in starter presets and user custom grids across GNOME, KDE Plasma 6, and X11, with automatic legacy JSON migration and automatic Default → Custom forking when editing a built-in preset.
  - **Interactive Grid Editor (`GridEditorSession`)**: 50-step Undo (`Ctrl+Z`) and Redo (`Ctrl+Shift+Z`) with coalesced divider drags and inline layout renames, `Tab` + Arrow keyboard divider editing (`Alt` for 1% precision, `Delete` to remove), live divider percentage readouts & `Shift` 5% snap ruler guides, tile percentages & adjacent-tile highlighting, right-click divider actions, Top/Bottom toolbar toggle, hover tooltips, and confirmation prompts for unsaved edits, deletes, and **Reset All Grids**.
  - **Multi-Monitor & Per-Workspace Support**: Isolated primary-monitor defaults, duplicate monitor name disambiguation, per-workspace layout assignments & unused override cleanup, and Move Window to Next / Previous Display.
  - **Options, Safety & Conflicts**: Configurable Drag Activation Key and Sweep-Span Key across GNOME and KDE, Lock Grid Layout toggle (`Super+Alt+L`), independent **Reset Options** and **Reset All Grids** confirmations, and live GNOME shortcut conflict detection.
- **Native Desktop Targets**:
  - **GNOME Shell 46–50+ Extension** (Wayland & X11): Clutter/St overlay, fullscreen modal Grid Editor, top-bar menu, all 19 non-conflicting shortcuts, and GTK4/Libadwaita Preferences with live Cairo mini preview.
  - **KDE Plasma 6 KWin Script** (Wayland & X11): Declarative QtQuick QML overlay & HUD pill, Interactive Grid Editor, KConfig settings UI, and System Settings → Shortcuts → KWin integration.
  - **Standalone X11 CLI (`tessergrid-x11`)**: EWMH/XRandR adapter for XFCE, Cinnamon, MATE, and Openbox with `_GTK_FRAME_EXTENTS` CSD shadow compensation and zero-dependency bundled tarball release.
- **Automated GitHub Releases (`release.yml`)**: Tag-triggered (`v*`) workflow running typecheck, build, unit tests, packaging `.shell-extension.zip`, `.kwinscript`, `x11-cli.tar.gz`, and `SHA256SUMS.txt`, publishing GitHub Releases, and syncing static fallbacks to `TesserGrid/tessergrid-website`.
