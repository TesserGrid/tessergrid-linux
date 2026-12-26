import { describe, expect, it } from "vitest";
import {
  type CompositorAdapter,
  type DisplayInfo,
  type ManagedWindowInfo,
  type ModifierState,
  type OverlayState,
  type Rect,
  TesserGridController,
  type WorkspaceInfo,
  type WorkspaceState,
  createCellSpan,
  createUniformLayout,
  createWorkspaceState,
  disambiguatedDisplayName,
  initialDefaultWorkspaceState,
  rectForSpan,
  rectMaxX,
  rectMinX,
  regularTarget,
  resolveLayoutForWorkspace,
  singleCellSpan,
} from "../src/index.js";

const NO_MODS: ModifierState = { super: false, shift: false, alt: false, control: false };
const SHIFT_MOD: ModifierState = { super: false, shift: true, alt: false, control: false };
const SHIFT_ALT_MOD: ModifierState = { super: false, shift: true, alt: true, control: false };

function createMockEnv() {
  const displays: DisplayInfo[] = [
    {
      id: "DP-1",
      name: "Primary 1600x800",
      isPrimary: true,
      frame: { x: 0, y: 0, width: 1600, height: 800 },
      workArea: { x: 0, y: 0, width: 1600, height: 800 },
    },
    {
      id: "HDMI-1",
      name: "Right 1600x800",
      isPrimary: false,
      frame: { x: 1600, y: 0, width: 1600, height: 800 },
      workArea: { x: 1600, y: 0, width: 1600, height: 800 },
    },
  ];
  let activeWorkspace: WorkspaceInfo = { id: "ws-0", index: 0, name: "Workspace 1", isCurrent: true };
  const windows = new Map<string, ManagedWindowInfo>([
    [
      "win-1",
      {
        id: "win-1",
        appID: "org.gnome.Terminal",
        title: "Terminal",
        frame: { x: 100, y: 100, width: 600, height: 400 },
      },
    ],
    [
      "win-2",
      {
        id: "win-2",
        appID: "firefox",
        title: "Firefox",
        frame: { x: 800, y: 0, width: 800, height: 400 },
      },
    ],
  ]);
  let focusedID = "win-1";
  let lastOverlay: OverlayState | null = null;
  let persistCount = 0;
  let lastToast: { title: string; subtitle: string } | null = null;

  const adapter: CompositorAdapter = {
    getDisplays: () => displays,
    getActiveWorkspace: () => activeWorkspace,
    getFocusedWindow: () => windows.get(focusedID) ?? null,
    getWindowFrame: (id) => windows.get(id)?.frame ?? null,
    setWindowFrame: (id, frame) => {
      const existing = windows.get(id);
      if (!existing) return false;
      windows.set(id, { ...existing, frame });
      return true;
    },
    persistState: (_state: WorkspaceState) => {
      persistCount += 1;
    },
    showDragOverlay: (overlay) => {
      lastOverlay = overlay;
    },
    hideOverlay: () => {
      lastOverlay = null;
    },
    flashToast: (_display, title, subtitle) => {
      lastToast = { title, subtitle };
    },
  };

  const layout = createUniformLayout({
    name: "2x4",
    rows: 2,
    columns: 4,
    outerMargin: 0,
    cellGap: 8,
  });
  const state = createWorkspaceState({ layouts: [layout], defaultLayoutID: layout.id });
  const controller = new TesserGridController(state, adapter);

  return {
    controller,
    windows,
    displays,
    setFocused: (id: string) => {
      focusedID = id;
    },
    setWorkspace: (ws: WorkspaceInfo) => {
      activeWorkspace = ws;
    },
    getLastOverlay: () => lastOverlay,
    getPersistCount: () => persistCount,
    getLastToast: () => lastToast,
  };
}

describe("TesserGridController end-to-end", () => {
  it("snaps, moves, expands, shrinks, moves across displays, and undoes cleanly", () => {
    const env = createMockEnv();
    const { controller, windows } = env;
    const originalFrame = windows.get("win-1")!.frame;

    expect(controller.snapFrontWindow(regularTarget(singleCellSpan(0, 0)))).toBe(true);
    expect(windows.get("win-1")!.frame).toEqual({ x: 0, y: 0, width: 396, height: 396 });

    controller.handleShortcutAction("moveRight");
    expect(windows.get("win-1")!.frame).toEqual({ x: 404, y: 0, width: 392, height: 396 });

    controller.handleShortcutAction("expandRight");
    expect(windows.get("win-1")!.frame).toEqual({ x: 404, y: 0, width: 792, height: 396 });

    controller.handleShortcutAction("shrinkLeft");
    expect(windows.get("win-1")!.frame).toEqual({ x: 404, y: 0, width: 392, height: 396 });

    controller.handleShortcutAction("moveToNextDisplay");
    expect(windows.get("win-1")!.frame.x).toBeGreaterThanOrEqual(1600);

    // Undo all steps back to original
    for (let i = 0; i < 5; i += 1) {
      expect(controller.undoLastSnap()).toBe(true);
    }
    expect(windows.get("win-1")!.frame).toEqual(originalFrame);
  });

  it("handles interactive drag-to-snap with sweep spanning and cancel", () => {
    const env = createMockEnv();
    const { controller, windows } = env;

    expect(controller.beginMoveDrag(windows.get("win-1")!)).toBe(true);
    // Without trigger modifier, overlay stays hidden
    controller.updateMoveDrag({ x: 200, y: 200 }, NO_MODS);
    expect(env.getLastOverlay()).toBeNull();

    // Hold Shift (default Linux trigger) -> overlay shows cell (0,0)
    controller.updateMoveDrag({ x: 200, y: 200 }, SHIFT_MOD);
    expect(env.getLastOverlay()?.highlightedTarget).toEqual(
      regularTarget(singleCellSpan(0, 0)),
    );

    // Hold Shift+Alt (sweep) and drag into cell (1,1) -> 2x2 sweep span!
    controller.updateMoveDrag({ x: 600, y: 600 }, SHIFT_ALT_MOD);
    expect(env.getLastOverlay()?.isSweepSpanning).toBe(true);
    expect(env.getLastOverlay()?.highlightedTarget).toEqual(
      regularTarget(createCellSpan(0, 1, 0, 1)),
    );

    // Drop while holding Shift snaps to 2x2 span
    expect(controller.endMoveDrag(SHIFT_MOD)).toBe(true);
    expect(env.getLastOverlay()).toBeNull();
    expect(windows.get("win-1")!.frame).toEqual({ x: 0, y: 0, width: 796, height: 800 });
  });

  it("realigns adjacent snapped windows during linked window resizing and respects Grid Lock", () => {
    const env = createMockEnv();
    const { controller, windows, displays } = env;
    const layout = controller.activeLayoutForDisplay("DP-1");

    // Snap win-1 to left half (cols 0..1, row 0) and win-2 to right half (cols 2..3, row 0)
    controller.snapWindow(
      windows.get("win-1")!,
      regularTarget(createCellSpan(0, 0, 0, 1)),
      layout,
      displays[0]!,
      "ws-0",
    );
    controller.snapWindow(
      windows.get("win-2")!,
      regularTarget(createCellSpan(0, 0, 2, 3)),
      layout,
      displays[0]!,
      "ws-0",
    );

    const initialWin1 = windows.get("win-1")!.frame;
    expect(controller.beginResizeDrag(windows.get("win-1")!, NO_MODS)).toBe(true);

    const liveWin1: Rect = { ...initialWin1, width: initialWin1.width + 160 };
    expect(controller.updateResizeDrag(liveWin1, NO_MODS)).toBe(true);
    expect(controller.endResizeDrag(liveWin1, NO_MODS)).toBe(true);

    // win-2 must have shifted rightward to maintain exact 8px gap
    const updatedWin2 = windows.get("win-2")!.frame;
    expect(rectMinX(updatedWin2) - rectMaxX(liveWin1)).toBe(8);
    expect(env.getPersistCount()).toBeGreaterThan(0);

    // Lock grid layout blocks linked resize
    controller.toggleLockGridLayout(true);
    expect(env.getLastToast()?.title).toBe("Grid Layout Locked");
    expect(controller.beginResizeDrag(windows.get("win-1")!, NO_MODS)).toBe(false);

    // Verify helper frame matches updated layout
    const expectedWin2 = rectForSpan(
      createCellSpan(0, 0, 2, 3),
      controller.activeLayoutForDisplay("DP-1"),
      displays[0]!.workArea,
    );
    expect(updatedWin2).toEqual(expectedWin2);
  });

  it("isolates primary monitor default selection from unassigned secondary monitors", () => {
    const env = createMockEnv();
    const fresh = initialDefaultWorkspaceState();
    env.controller.replaceState(fresh, false);

    const defaultLayout = fresh.layouts[0]!;
    const alternateLayout = fresh.layouts[1]!;

    env.controller.selectLayout(alternateLayout.id, "DP-1", null);

    expect(resolveLayoutForWorkspace(env.controller.state, "DP-1", null).id).toBe(
      alternateLayout.id,
    );
    expect(resolveLayoutForWorkspace(env.controller.state, "HDMI-1", null).id).toBe(
      defaultLayout.id,
    );
  });

  it("disambiguates duplicate display names and guards cycleNextLayout when editor is open", () => {
    const displays: DisplayInfo[] = [
      {
        id: "DP-1",
        name: "Dell U2723QE",
        isPrimary: true,
        frame: { x: 0, y: 0, width: 2560, height: 1440 },
        workArea: { x: 0, y: 0, width: 2560, height: 1440 },
      },
      {
        id: "DP-2",
        name: "Dell U2723QE",
        isPrimary: false,
        frame: { x: 2560, y: 0, width: 2560, height: 1440 },
        workArea: { x: 2560, y: 0, width: 2560, height: 1440 },
      },
      {
        id: "eDP-1",
        name: "Built-in Display",
        isPrimary: false,
        frame: { x: 0, y: 1440, width: 1920, height: 1080 },
        workArea: { x: 0, y: 1440, width: 1920, height: 1080 },
      },
    ];
    expect(disambiguatedDisplayName(displays[0]!, displays)).toBe("Dell U2723QE (1)");
    expect(disambiguatedDisplayName(displays[1]!, displays)).toBe("Dell U2723QE (2)");
    expect(disambiguatedDisplayName(displays[2]!, displays)).toBe("Built-in Display");

    const env = createMockEnv();
    env.controller.replaceState(initialDefaultWorkspaceState(), false);
    const before = env.controller.activeLayoutForDisplay("DP-1").id;
    env.controller.setGridEditorOpen(true);
    env.controller.cycleNextLayout(false);
    expect(env.controller.activeLayoutForDisplay("DP-1").id).toBe(before);
    env.controller.setGridEditorOpen(false);
    env.controller.cycleNextLayout(false);
    expect(env.controller.activeLayoutForDisplay("DP-1").id).not.toBe(before);
  });
});
