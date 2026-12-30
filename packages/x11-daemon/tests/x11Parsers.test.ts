import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runCli } from "../src/cli.js";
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
    expect(parseActiveWindowId("_NET_ACTIVE_WINDOW(WINDOW): window id # 0x03a00007")).toBe(
      "0x3a00007",
    );
    expect(normalizeX11WindowId("0x0040000A")).toBe("0x40000a");
    expect(
      parseClientListStacking(
        "_NET_CLIENT_LIST_STACKING(WINDOW): window id # 0x01000001, 0x02000002, 0x03000003",
      ),
    ).toEqual(["0x3000003", "0x2000002", "0x1000001"]);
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

  it("handles negative xrandr coordinates, malformed xprop/xdotool outputs, and 1px minimum frame clamping", () => {
    const negXrandr = [
      "Monitors: 2",
      " 0: +DP-2 1920/527x1080/296-1920-120  DP-2",
      " 1: +*DP-1 2560x1440+0+0  DP-1",
      "garbage line",
    ].join("\n");
    const displays = parseXrandrListMonitors(negXrandr, null);
    expect(displays).toHaveLength(2);
    expect(displays[0]!.frame).toEqual({ x: -1920, y: -120, width: 1920, height: 1080 });
    expect(displays[0]!.isPrimary).toBe(false);
    expect(displays[1]!.isPrimary).toBe(true);

    expect(parseNetWorkarea("no equals sign")).toBeNull();
    expect(parseNetWorkarea("_NET_WORKAREA = 0, 10, 20")).toBeNull();
    expect(parseXpropCardinal("missing")).toBeNull();
    expect(parseXpropCardinal("_NET_CURRENT_DESKTOP = not-a-number")).toBeNull();
    expect(parseActiveWindowId("no hex id")).toBeNull();
    expect(parseFrameExtents("no equals")).toEqual({ left: 0, right: 0, top: 0, bottom: 0 });
    expect(parseFrameExtents("_NET_FRAME_EXTENTS = 1, 2")).toEqual({ left: 0, right: 0, top: 0, bottom: 0 });
    expect(parseWmClass("WM_CLASS(STRING) = not found")).toBe("");
    expect(parseXdotoolGeometry("X=10\nY=20\nWIDTH=100\n")).toBeNull();

    // Extreme SSD extents clamp width/height to >= 1
    expect(
      applyX11FrameExtents(
        { x: 0, y: 0, width: 10, height: 10 },
        { left: 0, right: 0, top: 0, bottom: 0 },
        { left: 20, right: 20, top: 30, bottom: 30 },
      ),
    ).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it("executes X11 CLI config commands (list-layouts, toggle-lock, export/import, reset-options/grids, usage) without X server", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tessergrid-x11-cli-"));
    const prevXdg = process.env.XDG_CONFIG_HOME;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      process.env.XDG_CONFIG_HOME = tmpDir;

      expect(await runCli([])).toBe(1);
      expect(await runCli(["move", "diagonal"])).toBe(1);
      expect(await runCli(["snap", "0", "1"])).toBe(1);

      expect(await runCli(["list-layouts"])).toBe(0);
      expect(logSpy).toHaveBeenCalledWith("Default Grids:");

      expect(await runCli(["toggle-lock"])).toBe(0);
      expect(logSpy).toHaveBeenCalledWith("Grid Layout Locked");
      expect(await runCli(["toggle-lock"])).toBe(0);
      expect(logSpy).toHaveBeenCalledWith("Grid Layout Unlocked");

      expect(await runCli(["auto-tile", "on"])).toBe(0);
      expect(logSpy).toHaveBeenCalledWith("Automatically Tile Windows: enabled");
      expect(await runCli(["auto-tile", "off"])).toBe(0);
      expect(logSpy).toHaveBeenCalledWith("Automatically Tile Windows: disabled");
      expect(await runCli(["auto-tile", "invalid"])).toBe(1);
      expect(await runCli(["focus", "diagonal"])).toBe(1);

      const exportPath = path.join(tmpDir, "exported.json");
      expect(await runCli(["export", exportPath])).toBe(0);
      expect(fs.existsSync(exportPath)).toBe(true);
      expect(await runCli(["import", exportPath])).toBe(0);

      expect(await runCli(["select-layout", "Does Not Exist"])).toBe(1);
      expect(errSpy).toHaveBeenCalled();

      expect(await runCli(["reset-options"])).toBe(0);
      expect(await runCli(["reset-grids"])).toBe(0);
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
      if (prevXdg === undefined) {
        delete process.env.XDG_CONFIG_HOME;
      } else {
        process.env.XDG_CONFIG_HOME = prevXdg;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
