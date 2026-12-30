# TesserGrid for Linux

Customizable regular (`Row × Column`) and dynamic mosaic (split-tree / bento) window tiling for Linux — ported from [TesserGrid for macOS](https://github.com/TesserGrid/tessergrid-macos) with 100% cross-platform JSON layout compatibility.

## Architecture

TesserGrid for Linux is a TypeScript monorepo sharing a single zero-dependency core engine across three desktop targets:

- **`packages/grid-core`** (`@tessergrid/grid-core`) — Pure ES2022 layout models (`GridLayout` with Default/Custom classification, `LogicalWorkspace`, `WindowRule`, `SplitNode`, `CellSpan`, `SnapTarget`), geometry/frame math (including Quick Snap keys, Halves/Quarters & Centering), divider auto-span & sweep hit-testing, linked window resize calculator, per-window undo history, `WorkspaceState` v4 persistence, built-in `en`/`pt-BR` localization, `GridEditorSession` (50-step Undo/Redo, Default→Custom forking & unsaved-edit guards), and the platform-agnostic `TesserGridController`.
- **`packages/gnome-extension`** (`@tessergrid/gnome-extension`) — Native **GNOME Shell 46–50+ extension** (Wayland & X11) with translucent Clutter/St drag-to-snap & interactive Quick Snap overlays, drag-to-edge snapping, restore-size-on-unsnap, opt-in automatic window tiling, real-time linked window resizing, fullscreen modal interactive Grid Editor (Undo/Redo, tooltips, Default/Custom presets, confirmations & Reset All Grids), top-bar menu with Pause toggle, Focus Window, Swap, Auto-Tile, Dwindle tiling, Automatically Tile Windows toggle, Move to Desktop/Workspace & optional active workspace indicator, all 43 global shortcuts + dynamic App Workspace & Desktop switch/move shortcuts, and GTK4/Libadwaita Preferences window (General, Shortcuts, Grid & Spacing, Workspaces, App Rules, Apps & About).
- **`packages/kwin-script`** (`@tessergrid/kwin-script`) — Native **KDE Plasma 6 KWin Script** (Wayland & X11) bundling `@tessergrid/grid-core` into QML (`main.qml` + `config.qml`) with drag-to-snap & Quick Snap overlays, drag-to-edge snapping, restore-size-on-unsnap, opt-in automatic window tiling, directional window focus, Dwindle tiling, per-app auto-snap rules, custom Sweep-Span Key, linked window resizing, interactive Grid Editor, Hybrid App Workspaces & custom Desktop names, and KDE Shortcuts integration.
- **`packages/x11-daemon`** (`@tessergrid/x11-daemon`) — Standalone **X11 EWMH/XRandR CLI & adapter** (`tessergrid-x11`) for XFCE, Cinnamon, MATE, Openbox, and other X11 window managers, with `_GTK_FRAME_EXTENTS` CSD shadow compensation, Default/Custom layout listing, Focus/Swap/Halves/Quarters/Center/Tile-All/Tile-Dwindle/Auto-Tile/Pause commands, App Workspace, Desktop move & App Rules management commands, and XDG config storage (`~/.config/tessergrid/state.json`).

## Features

- **Regular & Dynamic Mosaic Grids with Default/Custom Grouping**: Uniform/custom `Row × Column` grids and asymmetric split-tree presets (*2 × 4 Default*, *Focus + Stack*, *Ultrawide Bento*, *Dashboard 1 + 3*, *1 × 2 Halves*, *1 × 3 Thirds*, *2 × 3 Six-Up*) grouped into **Default** and **Custom** sections. Editing and saving a built-in Default preset automatically forks a new Custom grid so factory defaults stay intact.
- **Drag-to-Snap Overlay, Edge Snapping & Restore on Unsnap**: Hold a configurable trigger modifier (`Shift` by default on Linux) while dragging to preview tiles, auto-span across dividers/intersections, or hold a customizable **Sweep-Span Key** (`Automatic`, `Alt`, `Shift`, `Control`, or `Super`) to span arbitrary multi-tile rectangles. Supports optional **Drag-to-Edge Snapping** (top edge opens grid, sides snap to halves), **Restore Original Window Size on Drag (Unsnap)**, configurable **Overlay Opacity** (`40–100%`), and **Activation Delay** (`0–500 ms`).
- **Quick Snap Overlay, Halves/Quarters, Swap, Center, Auto-Tile & Pause**: Open the keyboard-driven **Quick Snap Overlay** (`Super+Alt+Space`, keys `1–9`/`0`/`A–Z` or Arrows with `Shift` spanning), snap to Halves & Quarters, **Center Window** (`Super+Alt+C`), **Swap Windows** with adjacent grid tiles, **Auto-Tile All Open Windows** into the active grid, or toggle **Pause / Resume TesserGrid**.
- **Directional Window Focus**: Focus adjacent visible, resizable standard windows on the current display (`Focus Left`, `Focus Right`, `Focus Up`, `Focus Down`) without rearranging any windows, via the GNOME top-bar **Focus Window** submenu, customizable shortcuts in **Settings → Shortcuts → Focus Window** (unassigned by default), or `tessergrid-x11 focus <direction>`. Serializes rapid consecutive focus commands, skips empty space and excluded apps (case-insensitively), tolerates minor 1–4 px edge overlaps, and preserves front-to-back tie-breaking.
- **Tile Windows with Dwindle**: One-shot action in the GNOME top-bar menu, **Settings → Shortcuts → Quick Snap** (unassigned by default), KDE Shortcuts, or `tessergrid-x11 tile-dwindle` that arranges eligible visible windows using alternating half-splits starting from the display's longer axis (left/right then top/bottom on landscape; top/bottom then left/right on portrait) without mutating your saved grid layout. Respects active margins and gaps, guards against `> 13` windows or tiles smaller than `80 × 80 px`, preserves Undo history, and reports partial placement counts when windows refuse a move.
- **Opt-In Automatic Window Tiling**: Disabled by default (`Automatically Tile Windows` toggle in Settings and the GNOME panel menu). Automatically reflows standard windows on each affected display into its active workspace grid whenever windows open, close, minimize, or return — preserving your current arrangement on enable, resume, cross-display moves, workspace switches, and Grid Editor close until the next window change, deferring while dragging or using the Quick Snap Overlay, skipping excluded apps and dialogs, and reserving tiles occupied by per-app rules.
- **Per-App Auto-Snap Rules**: Automatically snap newly opened windows matching an app identifier (and optional window title substring) into a chosen tile, layout, and monitor.
- **Linked Window Resizing & Grid Lock**: Dragging an interior edge of a snapped window realigns adjacent snapped windows in real time; toggle **Lock Grid Layout** (`Super+Alt+L`) to freeze dividers outside the Grid Editor.
- **Live Interactive Grid Editor**: Drag regular or mosaic dividers with `Shift` 5% snapping, split/merge mosaic tiles, equalize tracks, tune window gaps & screen margins, use 50-step **Undo (`Ctrl+Z`) / Redo (`Ctrl+Shift+Z`)**, hover tooltips, and confirmation prompts for unsaved edits, deletes, and **Reset All Grids**.
- **Hybrid Named Workspaces & Desktops**: Pair grid layouts, pinned apps (with optional *Hide other apps on switch*), and 1-keystroke switch & send-app shortcuts into instant **App Workspaces**, rename native workspaces/desktops with custom switch & move-window shortcuts (plus follow/re-snap behavior), and optionally display the active workspace or multi-monitor desktops (e.g. `Work · Docs`) in the top bar.
- **Multi-Monitor & Per-Workspace Support**: Distinct grid presets per monitor and per virtual desktop/workspace (with isolated primary-monitor defaults and duplicate monitor name disambiguation), plus **Move Window to Next / Previous Display**.
- **Settings Safety, Conflict Indicators & Backup**: Destructive confirmation prompts, **Reset Options…** (keeping custom grids) vs **Reset All Grids** (keeping preferences), GNOME shortcut conflict warnings, and 100% compatible **macOS ↔ Linux JSON Layout Import/Export** (`LayoutsExportBundle` v1).

## Development

```bash
pnpm install
pnpm typecheck
pnpm build
pnpm test
```

### Packaging

```bash
# Build installable GNOME Shell extension zip
pnpm package:gnome

# Build installable KDE Plasma 6 .kwinscript archive
pnpm package:kde

# Build standalone zero-dependency X11 CLI tarball
pnpm package:x11
```

## Installing on Linux

Pre-built release packages (`.shell-extension.zip`, `.kwinscript`, `x11-cli.tar.gz`, and `SHA256SUMS.txt`) are published on [GitHub Releases](https://github.com/TesserGrid/tessergrid-linux/releases) on every `v*` tag, or you can package directly from source below.

### GNOME (Wayland & X11, GNOME 46–50+)
```bash
# Install from a GitHub Release download:
gnome-extensions install --force TesserGrid-0.1.0-gnome-extension.shell-extension.zip
gnome-extensions enable tessergrid@tessergrid.github.io

# Or package from source:
pnpm package:gnome
gnome-extensions install --force packages/gnome-extension/tessergrid@tessergrid.github.io.shell-extension.zip
gnome-extensions enable tessergrid@tessergrid.github.io
```
*(Log out and back in on Wayland after first install so GNOME Shell loads the new extension.)*

### KDE Plasma 6 (Wayland & X11)
```bash
# Install from a GitHub Release download:
kpackagetool6 --type=KWin/Script -i TesserGrid-0.1.0-kwin6.kwinscript

# Or package from source:
pnpm package:kde
kpackagetool6 --type=KWin/Script -i packages/kwin-script/tessergrid-kwin6.kwinscript
```
Enable **TesserGrid** in **System Settings → Window Management → KWin Scripts**.

### X11 Desktops (XFCE, Cinnamon, MATE, Openbox)
Ensure `xrandr`, `xprop`, `wmctrl`, and `xdotool` are installed. Download and extract `TesserGrid-0.1.0-x11-cli.tar.gz` (zero runtime dependencies beyond Node.js 20+), or run from source:
```bash
tar -xzf TesserGrid-0.1.0-x11-cli.tar.gz
./tessergrid-x11.mjs status
./tessergrid-x11.mjs list-layouts
./tessergrid-x11.mjs select-layout "Focus + Stack"
./tessergrid-x11.mjs move right
./tessergrid-x11.mjs focus left
./tessergrid-x11.mjs tile-dwindle
./tessergrid-x11.mjs auto-tile on
./tessergrid-x11.mjs expand down
./tessergrid-x11.mjs undo
./tessergrid-x11.mjs reset-options
./tessergrid-x11.mjs reset-grids
```

## Testing on macOS with a Linux VM

If you develop on macOS (Apple Silicon or Intel), you can test GNOME, KDE, and X11 locally with:
- **[OrbStack](https://orbstack.dev/)** (fastest for headless/automated testing + VNC): `orb create fedora tessergrid-test` automatically mounts this repo and lets you run `gnome-shell --headless --virtual-monitor 1600x900`, `kwin_wayland --virtual --width 1600 --height 900`, and `Xvfb` + Openbox directly from macOS.
- **[UTM](https://mac.getutm.app/)** (interactive hardware-accelerated GUI window): install Fedora Workstation (GNOME Wayland), Fedora KDE Plasma (Plasma 6 Wayland), or Linux Mint / Xubuntu (X11) and share this workspace folder via VirtioFS.
- **Nested GNOME Shell testing inside a Linux VM:**
  ```bash
  dbus-run-session -- gnome-shell --nested --wayland
  ```

## License

TesserGrid for Linux is licensed under the [GNU General Public License v3.0](LICENSE).
