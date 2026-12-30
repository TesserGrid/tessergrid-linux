import { type DisplayInfo, type Rect, rectIntersection } from "@tessergrid/grid-core";

export interface GtkFrameExtents {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * Parses `xrandr --listmonitors` output into `DisplayInfo[]`.
 * Example line:
 * ` 0: +*DP-1 2560/597x1440/336+0+0  DP-1`
 */
export function parseXrandrListMonitors(
  output: string,
  workAreaRect?: Rect | null,
): DisplayInfo[] {
  const displays: DisplayInfo[] = [];
  const lineRegex =
    /^\s*\d+:\s+(\S+)\s+(\d+)(?:\/\d+)?x(\d+)(?:\/\d+)?([+-]\d+)([+-]\d+)\s+(\S+)\s*$/;

  for (const line of output.split(/\r?\n/)) {
    const match = lineRegex.exec(line);
    if (!match) continue;
    const flagsAndName = match[1]!;
    const width = Number.parseInt(match[2]!, 10);
    const height = Number.parseInt(match[3]!, 10);
    const x = Number.parseInt(match[4]!, 10);
    const y = Number.parseInt(match[5]!, 10);
    const name = match[6]!;
    const isPrimary = flagsAndName.includes("*");
    const frame: Rect = { x, y, width, height };
    const intersected = workAreaRect ? rectIntersection(frame, workAreaRect) : null;

    displays.push({
      id: name,
      name,
      isPrimary,
      frame,
      workArea: intersected ?? frame,
    });
  }
  return displays;
}

/**
 * Parses `xprop -root _NET_WORKAREA` output.
 * Example: `_NET_WORKAREA(CARDINAL) = 0, 28, 1920, 1052, 0, 28, 1920, 1052`
 */
export function parseNetWorkarea(output: string): Rect | null {
  const eqIdx = output.indexOf("=");
  if (eqIdx === -1) return null;
  const nums = output
    .slice(eqIdx + 1)
    .split(",")
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n));
  if (nums.length < 4) return null;
  return { x: nums[0]!, y: nums[1]!, width: nums[2]!, height: nums[3]! };
}

/**
 * Parses `xprop -root _NET_CURRENT_DESKTOP` or `_NET_NUMBER_OF_DESKTOPS`.
 * Example: `_NET_CURRENT_DESKTOP(CARDINAL) = 2`
 */
export function parseXpropCardinal(output: string): number | null {
  const eqIdx = output.indexOf("=");
  if (eqIdx === -1) return null;
  const num = Number.parseInt(output.slice(eqIdx + 1).trim(), 10);
  return Number.isFinite(num) ? num : null;
}

/**
 * Normalizes an X11 hexadecimal window ID (e.g. `"0x03a00007"` -> `"0x3a00007"`) so IDs from
 * `xprop` and `wmctrl` compare equal.
 */
export function normalizeX11WindowId(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const parsed = Number.parseInt(trimmed, 16);
  if (!Number.isFinite(parsed) || parsed < 0) return trimmed;
  return `0x${parsed.toString(16)}`;
}

/**
 * Parses `xprop -root _NET_ACTIVE_WINDOW`.
 * Example: `_NET_ACTIVE_WINDOW(WINDOW): window id # 0x3a00007`
 */
export function parseActiveWindowId(output: string): string | null {
  const match = /0x[0-9a-fA-F]+/.exec(output);
  if (!match) return null;
  const normalized = normalizeX11WindowId(match[0]!);
  return normalized === "0x0" ? null : normalized;
}

/**
 * Parses `xprop -root _NET_CLIENT_LIST_STACKING` into normalized window IDs ordered front-to-back.
 * EWMH reports `_NET_CLIENT_LIST_STACKING` bottom-to-top, so we reverse the list.
 */
export function parseClientListStacking(output: string): string[] {
  const eqIdx = output.indexOf("#");
  const slice = eqIdx !== -1 ? output.slice(eqIdx + 1) : output;
  const ids = Array.from(slice.matchAll(/0x[0-9a-fA-F]+/g))
    .map((m) => normalizeX11WindowId(m[0]!))
    .filter((id) => id !== "0x0");
  return ids.reverse();
}

/**
 * Parses `xprop -id <win> _GTK_FRAME_EXTENTS` or `_NET_FRAME_EXTENTS` (left, right, top, bottom).
 */
export function parseFrameExtents(output: string): GtkFrameExtents {
  const eqIdx = output.indexOf("=");
  if (eqIdx === -1) return { left: 0, right: 0, top: 0, bottom: 0 };
  const nums = output
    .slice(eqIdx + 1)
    .split(",")
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n));
  if (nums.length < 4) return { left: 0, right: 0, top: 0, bottom: 0 };
  return { left: nums[0]!, right: nums[1]!, top: nums[2]!, bottom: nums[3]! };
}

export const parseGtkFrameExtents = parseFrameExtents;

/**
 * Parses `xprop -id <win> WM_CLASS`.
 * Example: `WM_CLASS(STRING) = "Navigator", "firefox"` -> `"firefox"`
 */
export function parseWmClass(output: string): string {
  const matches = Array.from(output.matchAll(/"([^"]+)"/g)).map((m) => m[1]!);
  if (matches.length === 0) return "";
  return matches[matches.length - 1]!;
}

/**
 * Parses `xdotool getwindowgeometry --shell <win>` output.
 */
export function parseXdotoolGeometry(output: string): Rect | null {
  const values = new Map<string, number>();
  for (const line of output.split(/\r?\n/)) {
    const [k, v] = line.split("=");
    if (!k || !v) continue;
    const n = Number.parseInt(v.trim(), 10);
    if (Number.isFinite(n)) values.set(k.trim().toUpperCase(), n);
  }
  const x = values.get("X");
  const y = values.get("Y");
  const width = values.get("WIDTH");
  const height = values.get("HEIGHT");
  if (x === undefined || y === undefined || width === undefined || height === undefined) {
    return null;
  }
  return { x, y, width, height };
}

/**
 * Computes the `wmctrl -e` client geometry from a desired visual outer frame,
 * accounting for both CSD shadows (`_GTK_FRAME_EXTENTS`) and SSD titlebar/borders (`_NET_FRAME_EXTENTS`).
 */
export function applyX11FrameExtents(
  targetVisual: Rect,
  gtkExtents: GtkFrameExtents,
  netExtents: GtkFrameExtents,
): Rect {
  return {
    x: targetVisual.x - gtkExtents.left,
    y: targetVisual.y - gtkExtents.top,
    width: Math.max(
      1,
      targetVisual.width + gtkExtents.left + gtkExtents.right - netExtents.left - netExtents.right,
    ),
    height: Math.max(
      1,
      targetVisual.height + gtkExtents.top + gtkExtents.bottom - netExtents.top - netExtents.bottom,
    ),
  };
}

/**
 * Converts a raw `xdotool getwindowgeometry` client rect back to the visible outer frame.
 */
export function normalizeX11ClientFrame(
  rawClientFrame: Rect,
  gtkExtents: GtkFrameExtents,
  netExtents: GtkFrameExtents,
): Rect {
  return {
    x: rawClientFrame.x + gtkExtents.left - netExtents.left,
    y: rawClientFrame.y + gtkExtents.top - netExtents.top,
    width: Math.max(
      1,
      rawClientFrame.width - gtkExtents.left - gtkExtents.right + netExtents.left + netExtents.right,
    ),
    height: Math.max(
      1,
      rawClientFrame.height - gtkExtents.top - gtkExtents.bottom + netExtents.top + netExtents.bottom,
    ),
  };
}
