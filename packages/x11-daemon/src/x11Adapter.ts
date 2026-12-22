import { execFileSync } from "node:child_process";
import type {
  CompositorAdapter,
  DisplayInfo,
  ManagedWindowInfo,
  Rect,
  WorkspaceInfo,
  WorkspaceState,
} from "@tessergrid/grid-core";
import type { NodePresetStore } from "@tessergrid/grid-core/node";
import {
  applyX11FrameExtents,
  normalizeX11ClientFrame,
  parseActiveWindowId,
  parseFrameExtents,
  parseNetWorkarea,
  parseWmClass,
  parseXdotoolGeometry,
  parseXpropCardinal,
  parseXrandrListMonitors,
} from "./x11Parsers.js";

function runCmd(bin: string, args: string[]): string | null {
  try {
    return execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/**
 * EWMH / XRandR `CompositorAdapter` for X11 desktop environments (XFCE, Cinnamon, MATE, Openbox).
 * Requires standard X11 utilities: `xrandr`, `xprop`, `wmctrl`, and `xdotool`.
 */
export class X11CompositorAdapter implements CompositorAdapter {
  private readonly store: NodePresetStore;

  constructor(store: NodePresetStore) {
    this.store = store;
  }

  getDisplays(): DisplayInfo[] {
    const workAreaRaw = runCmd("xprop", ["-root", "_NET_WORKAREA"]);
    const workArea = workAreaRaw ? parseNetWorkarea(workAreaRaw) : null;
    const xrandrRaw = runCmd("xrandr", ["--listmonitors"]);
    if (!xrandrRaw) return [];
    return parseXrandrListMonitors(xrandrRaw, workArea);
  }

  getActiveWorkspace(): WorkspaceInfo | null {
    const raw = runCmd("xprop", ["-root", "_NET_CURRENT_DESKTOP"]);
    const idx = raw ? parseXpropCardinal(raw) : null;
    if (idx === null) return null;
    return {
      id: `x11-desktop-${idx}`,
      index: idx,
      name: `Workspace ${idx + 1}`,
      isCurrent: true,
    };
  }

  getWorkspaces(): WorkspaceInfo[] {
    const countRaw = runCmd("xprop", ["-root", "_NET_NUMBER_OF_DESKTOPS"]);
    const activeRaw = runCmd("xprop", ["-root", "_NET_CURRENT_DESKTOP"]);
    const count = (countRaw ? parseXpropCardinal(countRaw) : null) ?? 1;
    const active = (activeRaw ? parseXpropCardinal(activeRaw) : null) ?? 0;
    const list: WorkspaceInfo[] = [];
    for (let i = 0; i < count; i += 1) {
      list.push({
        id: `x11-desktop-${i}`,
        index: i,
        name: `Workspace ${i + 1}`,
        isCurrent: i === active,
      });
    }
    return list;
  }

  getFocusedWindow(): ManagedWindowInfo | null {
    const raw = runCmd("xprop", ["-root", "_NET_ACTIVE_WINDOW"]);
    const winID = raw ? parseActiveWindowId(raw) : null;
    if (!winID) return null;

    const frame = this.getWindowFrame(winID);
    if (!frame) return null;

    const wmClassRaw = runCmd("xprop", ["-id", winID, "WM_CLASS"]);
    const titleRaw = runCmd("xdotool", ["getwindowname", winID]);

    return {
      id: winID,
      appID: wmClassRaw ? parseWmClass(wmClassRaw) : "",
      title: titleRaw?.trim() ?? "",
      frame,
      isMovable: true,
      isResizable: true,
    };
  }

  getWindowFrame(windowID: string): Rect | null {
    const geomRaw = runCmd("xdotool", ["getwindowgeometry", "--shell", windowID]);
    const rawRect = geomRaw ? parseXdotoolGeometry(geomRaw) : null;
    if (!rawRect) return null;
    const gtkRaw = runCmd("xprop", ["-id", windowID, "_GTK_FRAME_EXTENTS"]);
    const netRaw = runCmd("xprop", ["-id", windowID, "_NET_FRAME_EXTENTS"]);
    const gtkExtents = gtkRaw ? parseFrameExtents(gtkRaw) : { left: 0, right: 0, top: 0, bottom: 0 };
    const netExtents = netRaw ? parseFrameExtents(netRaw) : { left: 0, right: 0, top: 0, bottom: 0 };
    return normalizeX11ClientFrame(rawRect, gtkExtents, netExtents);
  }

  setWindowFrame(windowID: string, frame: Rect): boolean {
    // Unmaximize before moving/resizing so EWMH window managers apply the exact rect.
    runCmd("wmctrl", ["-i", "-r", windowID, "-b", "remove,maximized_vert,maximized_horz"]);

    const gtkRaw = runCmd("xprop", ["-id", windowID, "_GTK_FRAME_EXTENTS"]);
    const netRaw = runCmd("xprop", ["-id", windowID, "_NET_FRAME_EXTENTS"]);
    const gtkExtents = gtkRaw ? parseFrameExtents(gtkRaw) : { left: 0, right: 0, top: 0, bottom: 0 };
    const netExtents = netRaw ? parseFrameExtents(netRaw) : { left: 0, right: 0, top: 0, bottom: 0 };
    const adjusted = applyX11FrameExtents(frame, gtkExtents, netExtents);

    const spec = `0,${Math.round(adjusted.x)},${Math.round(adjusted.y)},${Math.max(1, Math.round(adjusted.width))},${Math.max(1, Math.round(adjusted.height))}`;
    return runCmd("wmctrl", ["-i", "-r", windowID, "-e", spec]) !== null;
  }

  persistState(state: WorkspaceState): void {
    this.store.save(state);
  }
}
