# Changelog

All notable changes to **TesserGrid for Linux** will be documented in this file.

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
