# Changelog

All notable changes to **TesserGrid for Linux** will be documented in this file.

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
