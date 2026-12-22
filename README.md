# TesserGrid for Linux

Customizable regular (`Row × Column`) and dynamic mosaic (split-tree / bento) window tiling for Linux — ported from [TesserGrid for macOS](https://github.com/TesserGrid/tessergrid-macos) with 100% cross-platform JSON layout compatibility.

## Architecture

TesserGrid for Linux is a TypeScript monorepo sharing a single zero-dependency core engine across three desktop targets:

- **`packages/grid-core`** (`@tessergrid/grid-core`) — Pure ES2022 layout models (`GridLayout`, `SplitNode`, `CellSpan`, `SnapTarget`), geometry/frame math, divider auto-span & sweep hit-testing, linked window resize calculator, per-window undo history, `WorkspaceState` v2 persistence, and the platform-agnostic `TesserGridController`.
- **`packages/gnome-extension`** (`@tessergrid/gnome-extension`) — Native **GNOME Shell 46–49+ extension** (Wayland & X11) with translucent Clutter/St drag-to-snap overlay, real-time linked window resizing, fullscreen modal interactive Grid Editor, top-bar menu, all 19 global shortcuts, and GTK4/Libadwaita Preferences window.
- **`packages/kwin-script`** (`@tessergrid/kwin-script`) — Native **KDE Plasma 6 KWin Script** (Wayland & X11) bundling `@tessergrid/grid-core` into QML (`main.qml` + `config.qml`) with drag-to-snap overlay, linked window resizing, interactive Grid Editor, and KDE Shortcuts integration.
- **`packages/x11-daemon`** (`@tessergrid/x11-daemon`) — Standalone **X11 EWMH/XRandR CLI & adapter** (`tessergrid-x11`) for XFCE, Cinnamon, MATE, Openbox, and other X11 window managers, with `_GTK_FRAME_EXTENTS` CSD shadow compensation and XDG config storage (`~/.config/tessergrid/state.json`).

## Features

- **Regular & Dynamic Mosaic Grids**: Uniform/custom `Row × Column` grids and asymmetric split-tree presets (*2 × 4 Default*, *Focus + Stack*, *Ultrawide Bento*, *Dashboard 1 + 3*, *1 × 2 Halves*, *1 × 3 Thirds*, *2 × 3 Six-Up*).
- **Drag-to-Snap Overlay & Sweep Spanning**: Hold a configurable trigger modifier (`Shift` by default on Linux) while dragging to preview tiles, auto-span across dividers/intersections, or hold the secondary sweep key (`Alt` / `Shift`) to span arbitrary multi-tile rectangles.
- **Linked Window Resizing & Grid Lock**: Dragging an interior edge of a snapped window realigns adjacent snapped windows in real time; toggle **Lock Grid Layout** to freeze dividers outside the Grid Editor.
- **Live Interactive Grid Editor**: Drag regular or mosaic dividers with `Shift` 5% snapping, split/merge mosaic tiles, equalize tracks, and tune window gaps & margins.
- **Multi-Monitor & Per-Workspace Support**: Distinct grid presets per monitor and per virtual desktop/workspace, plus **Move Window to Next / Previous Display**.
- **macOS ↔ Linux Layout Import/Export**: Uses the exact `LayoutsExportBundle` v1 JSON schema from `tessergrid-macos`.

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
```

## Installing on Linux

### GNOME (Wayland & X11, GNOME 46–49+)
```bash
pnpm package:gnome
gnome-extensions install --force packages/gnome-extension/tessergrid@tessergrid.github.io.shell-extension.zip
gnome-extensions enable tessergrid@tessergrid.github.io
```
*(Log out and back in on Wayland after first install so GNOME Shell loads the new extension.)*

### KDE Plasma 6 (Wayland & X11)
```bash
pnpm package:kde
kpackagetool6 --type=KWin/Script -i packages/kwin-script/tessergrid-kwin6.kwinscript
```
Enable **TesserGrid** in **System Settings → Window Management → KWin Scripts**.

### X11 Desktops (XFCE, Cinnamon, MATE, Openbox)
Ensure `xrandr`, `xprop`, `wmctrl`, and `xdotool` are installed, then run or bind shortcuts to `tessergrid-x11`:
```bash
node packages/x11-daemon/dist/cli.js status
node packages/x11-daemon/dist/cli.js move right
node packages/x11-daemon/dist/cli.js expand down
node packages/x11-daemon/dist/cli.js undo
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
