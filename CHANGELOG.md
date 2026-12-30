# Changelog

All notable changes to **TesserGrid for Linux** will be documented in this file.

## [0.3.0] - 2026-12-30

### Added
- **Directional Window Focus (macOS v0.3.0 Parity)**:
  - Focus adjacent visible, resizable standard windows on the current display (`Focus Left`, `Focus Right`, `Focus Up`, `Focus Down`) without rearranging any windows via the GNOME top-bar **Snap Front Window → Focus Window** submenu, Settings → Shortcuts (new **Focus Window** category right below **Move Window**, unassigned by default), KWin shortcuts, or `tessergrid-x11 focus <left|right|up|down>`.
  - Added `neighborIndex` in `@tessergrid/grid-core` with 4 px edge-overlap tolerance (preventing 1–4 px rounding/flush overlaps from skipping adjacent windows), directional distance scoring, and front-to-back tie-breaking.
  - Added serialized focus execution with activation settle verification (`MetaWindow.activate()` on GNOME, KWin activeWindow, `wmctrl -i -a` on X11), in-flight + queued cancellation on Pause, quiet no-op at display edges, and failure toast only when activation actually fails.
- **Tile Windows with Dwindle**:
  - One-shot **Tile Windows with Dwindle** action in the GNOME top-bar menu, Settings → Shortcuts → **Quick Snap** (unassigned by default), KWin shortcuts, and `tessergrid-x11 tile-dwindle`.
  - Added `dwindleLayout` in `@tessergrid/grid-core` generating an alternating half-split mosaic starting from the display's longer axis (`column` on landscape, `row` on portrait), preserving active margins and gaps without mutating the saved grid, guarding `> 13` windows or tiles `< 80 × 80`, clearing temporary snapped state while keeping Undo history, and reporting partial placement counts (`Tiled X of Y Windows`).
- **Opt-In Automatic Window Tiling**:
  - Added persisted `automaticTiling` (default `false`) in `AppSettings`, exposed as **Automatically Tile Windows** in GNOME Preferences → General + top-bar menu, KWin config, and `tessergrid-x11 auto-tile [on|off]` / `toggle-auto-tile`.
  - Observes standard-window lifecycle events (open, close, minimize, restore) across GNOME Shell and KWin with 300 ms debounced per-display/workspace membership reflow, preserving current arrangements on enable, resume, cross-display move, display/workspace switch, and Grid Editor close; deferring during drags, Grid Editor, and Quick Snap Overlay; skipping excluded apps; and reserving per-app rule tiles with 4 px spillover tolerance.
- **Localization & Tests**: Added complete Brazilian Portuguese (`pt-BR`) translations for all new actions, settings, and toast messages, unified case-insensitive Excluded Apps matching, and expanded the Vitest suite to **97 passing tests across 17 files** (`v030Features.test.ts`).

## [0.2.2] - 2026-12-29

### Added
- **Move Windows to Specific Workspaces & Desktops (macOS v0.2.2 Parity)**:
  - Assign per-Desktop **Move Window** shortcuts and per-App Workspace **Send App** shortcuts in GNOME Preferences → **Workspaces** (12+12 additional GSettings shortcut slots), KWin Shortcuts, and X11 CLI (`move-desktop`, `send-to-workspace`).
  - Added relative **Move Window to Previous / Next Desktop** actions, a **Move to Desktop / Workspace** GNOME top-bar submenu, and configurable *Follow window to destination desktop* and *Re-snap window to destination desktop's grid* toggles.
- **Per-App Auto-Snap Rules (`WindowRule`)**: Automatically snap newly opened windows matching an app identifier (with optional case-insensitive window title filter, tile index `1–36`, layout override, and monitor override) via the new **App Rules** tab in GNOME Preferences, KWin config (`windowRulesJson`), and X11 CLI (`list-rules`, `add-rule`, `delete-rule`)—respecting Excluded Apps and Pause mode without fighting manual repositions.
- **Auto-Tile All Open Windows**: Arrange all visible, resizable standard windows on the active display across the current regular or dynamic mosaic grid (placing the focused window in Tile 1) via the GNOME top-bar menu, global shortcut, KWin shortcut, or `tessergrid-x11 tile-all`.
- **Swap Windows**: Swap the focused window's grid position with the adjacent window (`Left`, `Right`, `Up`, `Down`) via shortcuts, the GNOME **Swap Window** top-bar submenu, KWin shortcuts, or `tessergrid-x11 swap <dir>`, recording undo history for both windows.
- **Quick Snap Overlay, Halves/Quarters, Center, Pause & More**:
  - Interactive **Quick Snap Overlay** (`Super+Alt+Space` — press `1`–`9`/`0`/`A`–`Z`, Arrow keys, `Shift+Arrow`/`Shift+Key` to span, `Enter`/`Space` to commit, `Esc` to cancel, or click/`Shift+click` tiles) in both GNOME Shell and KDE Plasma 6.
  - **Halves & Quarters** quick-snap actions (left/right/top/bottom halves and all four quarters), **Center Window** (`Super+Alt+C`), **Cycle Previous Layout** (`Super+Alt+[`), and **Pause / Resume TesserGrid** master toggle (with paused indicator in the GNOME top bar).
  - **Drag-to-Edge Snapping** (`enableEdgeSnapping`: top edge opens grid overlay, left/right edges snap to halves), **Restore Original Window Size on Drag (Unsnap)** (`restoreSizeOnUnsnap`), **Overlay Activation Delay** (`0–500 ms` when drag trigger is `None`), **Overlay Opacity** (`40–100%`), **Show Visual Feedback**, **Auto-Realign on Display Change**, opt-in daily **Automatic Update Checks** (`checkForUpdatesAutomatically`), and expanded function/numpad/navigation key shortcut labels.
- **Built-in Localization (`en` + `pt-BR`)**: Added `@tessergrid/grid-core` localization catalog (`translate` / `formatMessage`) with complete Brazilian Portuguese (`pt-BR`) translations and locale detection.
- **Schema v4 Persistence & Interop**: Added `windowRules`, `spaceMoveShortcuts`, `LogicalWorkspace.moveWindowShortcut`, `clearedShortcutActions`, automatic new-default shortcut seeding on `< v4` migration, built-in preset deduplication in `mergeImportedLayouts()`, and expanded Vitest suites (`v022Features.test.ts`).

### Improved & Hardened
- **Updater URL Hardening**: Rejected dot-segment (`..` / `.`) path traversal in download and release-page URLs across `@tessergrid/grid-core` and KWin config (`config.qml`).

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
