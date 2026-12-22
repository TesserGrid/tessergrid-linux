import { describe, expect, it } from "vitest";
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
} from "../src/x11Parsers.js";

describe("X11 EWMH & XRandR parsers", () => {
  it("parses multi-monitor xrandr --listmonitors with _NET_WORKAREA intersection", () => {
    const xrandrOut = [
      "Monitors: 2",
      " 0: +*DP-1 2560/597x1440/336+0+0  DP-1",
      " 1: +HDMI-1 1920/527x1080/296+2560+180  HDMI-1",
    ].join("\n");
    const workArea = parseNetWorkarea(
      "_NET_WORKAREA(CARDINAL) = 0, 32, 4480, 1408, 0, 32, 4480, 1408",
    );
    expect(workArea).toEqual({ x: 0, y: 32, width: 4480, height: 1408 });

    const displays = parseXrandrListMonitors(xrandrOut, workArea);
    expect(displays).toHaveLength(2);
    expect(displays[0]).toEqual({
      id: "DP-1",
      name: "DP-1",
      isPrimary: true,
      frame: { x: 0, y: 0, width: 2560, height: 1440 },
      workArea: { x: 0, y: 32, width: 2560, height: 1408 },
    });
    expect(displays[1]).toEqual({
      id: "HDMI-1",
      name: "HDMI-1",
      isPrimary: false,
      frame: { x: 2560, y: 180, width: 1920, height: 1080 },
      workArea: { x: 2560, y: 180, width: 1920, height: 1080 },
    });
  });

  it("parses active window, WM_CLASS, desktop index, geometry, and GTK CSD extents", () => {
    expect(parseActiveWindowId("_NET_ACTIVE_WINDOW(WINDOW): window id # 0x3a00007")).toBe(
      "0x3a00007",
    );
    expect(parseActiveWindowId("_NET_ACTIVE_WINDOW(WINDOW): window id # 0x0")).toBeNull();
    expect(parseWmClass('WM_CLASS(STRING) = "Navigator", "firefox"')).toBe("firefox");
    expect(parseXpropCardinal("_NET_CURRENT_DESKTOP(CARDINAL) = 2")).toBe(2);

    const geom = parseXdotoolGeometry("WINDOW=123\nX=100\nY=50\nWIDTH=800\nHEIGHT=600\nSCREEN=0\n");
    expect(geom).toEqual({ x: 100, y: 50, width: 800, height: 600 });

    const zero = { left: 0, right: 0, top: 0, bottom: 0 };
    const gtkExtents = parseFrameExtents("_GTK_FRAME_EXTENTS(CARDINAL) = 26, 26, 23, 29");
    expect(gtkExtents).toEqual({ left: 26, right: 26, top: 23, bottom: 29 });

    const visual = { x: 0, y: 32, width: 960, height: 1048 };
    const csdCompensated = applyX11FrameExtents(visual, gtkExtents, zero);
    expect(csdCompensated).toEqual({ x: -26, y: 9, width: 1012, height: 1100 });
    expect(normalizeX11ClientFrame(csdCompensated, gtkExtents, zero)).toEqual(visual);

    const ssdExtents = parseFrameExtents("_NET_FRAME_EXTENTS(CARDINAL) = 1, 1, 22, 1");
    const ssdCompensated = applyX11FrameExtents(visual, zero, ssdExtents);
    expect(ssdCompensated).toEqual({ x: 0, y: 32, width: 958, height: 1025 });
    expect(
      normalizeX11ClientFrame(
        { x: 1, y: 54, width: 958, height: 1025 },
        zero,
        ssdExtents,
      ),
    ).toEqual(visual);
  });
});
