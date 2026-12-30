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
  normalizeX11WindowId,
  parseActiveWindowId,
  parseClientListStacking,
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

  getVisibleWindows(displayID: string): ManagedWindowInfo[] {
    const displays = this.getDisplays();
    const targetDisplay = displays.find((d) => d.id === displayID);
    const currentDeskRaw = runCmd("xprop", ["-root", "_NET_CURRENT_DESKTOP"]);
    const currentDesk = currentDeskRaw ? parseXpropCardinal(currentDeskRaw) : null;
    const stackingRaw = runCmd("xprop", ["-root", "_NET_CLIENT_LIST_STACKING"]);
    const stackingOrder = stackingRaw ? parseClientListStacking(stackingRaw) : [];
    const stackingRank = new Map<string, number>();
    stackingOrder.forEach((id, idx) => stackingRank.set(id, idx));

    const listRaw = runCmd("wmctrl", ["-lxG"]);
    if (!listRaw) return [];

    const results: ManagedWindowInfo[] = [];
    for (const line of listRaw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      // wmctrl -lxG: <winID> <desktop> <x> <y> <w> <h> <wm_class> <host> <title...>
      const parts = trimmed.split(/\s+/);
      if (parts.length < 8) continue;
      const winID = normalizeX11WindowId(parts[0]!);
      const desktop = Number.parseInt(parts[1]!, 10);
      if (desktop === -1) continue;
      if (currentDesk !== null && desktop !== currentDesk) continue;
      const x = Number.parseInt(parts[2]!, 10);
      const y = Number.parseInt(parts[3]!, 10);
      const width = Number.parseInt(parts[4]!, 10);
      const height = Number.parseInt(parts[5]!, 10);
      if (!Number.isFinite(x) || !Number.isFinite(y) || width < 80 || height < 80) continue;
      const wmClass = parts[6]!;
      const title = parts.slice(8).join(" ");

      if (targetDisplay) {
        const cx = x + width / 2;
        const cy = y + height / 2;
        const f = targetDisplay.frame;
        if (cx < f.x || cx > f.x + f.width || cy < f.y || cy > f.y + f.height) continue;
      }

      results.push({
        id: winID,
        appID: wmClass.split(".").pop() ?? wmClass,
        title,
        frame: { x, y, width, height },
        isMovable: true,
        isResizable: true,
        isStandardWindow: true,
      });
    }
    if (stackingRank.size > 0) {
      results.sort((a, b) => {
        const rankA = stackingRank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
        const rankB = stackingRank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
        return rankA - rankB;
      });
    }
    return results;
  }

  focusWindow(windowID: string): boolean {
    const activated = runCmd("wmctrl", ["-i", "-a", windowID]);
    return activated !== null;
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

  switchToWorkspace(spaceID: string): boolean {
    const match = /^x11-desktop-(\d+)$/.exec(spaceID);
    if (!match) return false;
    const idx = Number.parseInt(match[1]!, 10);
    if (!Number.isInteger(idx) || idx < 0) return false;
    return runCmd("wmctrl", ["-s", String(idx)]) !== null;
  }

  moveWindowToWorkspace(windowID: string, spaceID: string, follow: boolean): boolean {
    const match = /^x11-desktop-(\d+)$/.exec(spaceID);
    if (!match) return false;
    const idx = Number.parseInt(match[1]!, 10);
    if (!Number.isInteger(idx) || idx < 0) return false;
    const moved = runCmd("wmctrl", ["-i", "-r", windowID, "-t", String(idx)]) !== null;
    if (!moved) return false;
    if (follow) {
      runCmd("wmctrl", ["-s", String(idx)]);
      runCmd("wmctrl", ["-i", "-a", windowID]);
    }
    return true;
  }

  applyWorkspaceAppVisibility(
    assignedAppIDs: ReadonlySet<string>,
    hideOtherApps: boolean,
    excludedAppIDs: ReadonlySet<string>,
  ): void {
    const listRaw = runCmd("wmctrl", ["-lx"]);
    if (!listRaw) return;
    const assignedLower = new Set(
      Array.from(assignedAppIDs, (id) => id.trim().toLowerCase()).filter(Boolean),
    );
    const excludedLower = new Set(
      Array.from(excludedAppIDs, (id) => id.trim().toLowerCase()).filter(Boolean),
    );
    if (assignedLower.size === 0) return;

    const currentDeskRaw = runCmd("xprop", ["-root", "_NET_CURRENT_DESKTOP"]);
    const currentDesktop = currentDeskRaw ? parseXpropCardinal(currentDeskRaw) : null;

    const assignedWindows: Array<{ winID: string; desktop: number }> = [];
    const toMinimize: string[] = [];

    for (const line of listRaw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      // wmctrl -lx format: <winID> <desktop> <wm_class> <host> <title...>
      const parts = trimmed.split(/\s+/);
      if (parts.length < 3) continue;
      const winID = parts[0]!;
      const desktop = Number.parseInt(parts[1]!, 10);
      if (desktop === -1) continue; // sticky panels / docks
      const wmClassRaw = parts[2]!;
      const classTokens = wmClassRaw
        .split(".")
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      const matches = (set: Set<string>) =>
        set.has(wmClassRaw.toLowerCase()) || classTokens.some((t) => set.has(t));

      if (matches(assignedLower)) {
        assignedWindows.push({ winID, desktop });
      } else if (hideOtherApps && !matches(excludedLower)) {
        toMinimize.push(winID);
      }
    }

    // Never minimize every window on screen if zero assigned windows exist
    if (assignedWindows.length === 0) return;

    // Prefer activating an assigned window on the current desktop first
    assignedWindows.sort((a, b) => {
      const aOnCur = currentDesktop !== null && a.desktop === currentDesktop ? 0 : 1;
      const bOnCur = currentDesktop !== null && b.desktop === currentDesktop ? 0 : 1;
      return aOnCur - bOnCur;
    });

    for (let i = 0; i < assignedWindows.length; i += 1) {
      const winID = assignedWindows[i]!.winID;
      runCmd("wmctrl", ["-i", "-r", winID, "-b", "remove,hidden"]);
      if (i === 0) {
        runCmd("wmctrl", ["-i", "-a", winID]);
      }
    }

    if (toMinimize.length > 0) {
      const xdotoolArgs: string[] = [];
      for (const winID of toMinimize) {
        xdotoolArgs.push("windowminimize", winID);
      }
      runCmd("xdotool", xdotoolArgs);
    }
  }

  persistState(state: WorkspaceState): void {
    this.store.save(state);
  }
}
