import { describe, expect, it } from "vitest";
import {
  ALL_SHORTCUT_ACTIONS,
  type CompositorAdapter,
  type DisplayInfo,
  type GridLayout,
  type ManagedWindowInfo,
  type ModifierState,
  type OverlayState,
  type Rect,
  type SnapTarget,
  TesserGridController,
  type WorkspaceInfo,
  type WorkspaceState,
  createCellSpan,
  createMosaicLayout,
  createUniformLayout,
  createWorkspaceState,
  focusAndStack,
  getColumnCount,
  getRowCount,
  initialDefaultWorkspaceState,
  mosaicTarget,
  rectForSpan,
  regularTarget,
  resolveLayoutForWorkspace,
  resolveTiles,
  singleCellSpan,
} from "../src/index.js";

const NO_MODS: ModifierState = { super: false, shift: false, alt: false, control: false };
const SHIFT_MOD: ModifierState = { super: false, shift: true, alt: false, control: false };
const ALT_MOD: ModifierState = { super: false, shift: false, alt: true, control: false };
const SHIFT_ALT_MOD: ModifierState = { super: false, shift: true, alt: true, control: false };

function createRuntimeEnv(options?: {
  displays?: DisplayInfo[];
  state?: WorkspaceState;
  windows?: ManagedWindowInfo[];
  failSetWindowFrame?: boolean;
}) {
  const displays: DisplayInfo[] = options?.displays ?? [
    {
      id: "DP-1",
      name: "Primary",
      isPrimary: true,
      frame: { x: 0, y: 0, width: 1600, height: 800 },
      workArea: { x: 0, y: 0, width: 1600, height: 800 },
    },
    {
      id: "HDMI-1",
      name: "Secondary",
      isPrimary: false,
      frame: { x: 1600, y: 0, width: 1920, height: 1080 },
      workArea: { x: 1600, y: 0, width: 1920, height: 1080 },
    },
  ];
  const workspacesByDisplay = new Map<string, WorkspaceInfo>([
    ["DP-1", { id: "ws-1", index: 0, name: "Workspace 1", isCurrent: true }],
    ["HDMI-1", { id: "ws-1", index: 0, name: "Workspace 1", isCurrent: true }],
  ]);
  const windows = new Map<string, ManagedWindowInfo>();
  const initialWindows: ManagedWindowInfo[] = options?.windows ?? [
    {
      id: "win-1",
      appID: "org.gnome.Terminal",
      title: "Terminal",
      frame: { x: 100, y: 100, width: 500, height: 350 },
    },
    {
      id: "win-2",
      appID: "Firefox",
      title: "Browser",
      frame: { x: 800, y: 0, width: 800, height: 400 },
    },
  ];
  for (const w of initialWindows) windows.set(w.id, w);

  let focusedID: string | null = initialWindows[0]?.id ?? null;
  let lastOverlay: OverlayState | null = null;
  let hideOverlayCount = 0;
  let persistCount = 0;
  const toasts: Array<{ displayID: string; title: string; subtitle: string }> = [];
  const snapFlashes: Array<{ displayID: string; layoutID: string; target: SnapTarget }> = [];
  const editorToggles: Array<{ displayID: string; spaceID: string | null }> = [];

  const adapter: CompositorAdapter = {
    getDisplays: () => displays,
    getActiveWorkspace: (displayID) =>
      (displayID ? workspacesByDisplay.get(displayID) : workspacesByDisplay.get("DP-1")) ?? null,
    getFocusedWindow: () => (focusedID ? windows.get(focusedID) ?? null : null),
    getWindowFrame: (id) => windows.get(id)?.frame ?? null,
    setWindowFrame: (id, frame) => {
      if (options?.failSetWindowFrame) return false;
      const existing = windows.get(id);
      if (!existing) return false;
      windows.set(id, { ...existing, frame });
      return true;
    },
    persistState: () => {
      persistCount += 1;
    },
    showDragOverlay: (overlay) => {
      lastOverlay = overlay;
    },
    hideOverlay: () => {
      lastOverlay = null;
      hideOverlayCount += 1;
    },
    flashSnapFeedback: (display, layout, target) => {
      snapFlashes.push({ displayID: display.id, layoutID: layout.id, target });
    },
    flashToast: (display, title, subtitle) => {
      toasts.push({ displayID: display.id, title, subtitle });
    },
    toggleGridEditor: (display, spaceID) => {
      editorToggles.push({ displayID: display.id, spaceID });
    },
  };

  const defaultRegular = createUniformLayout({
    name: "2x4 Regular",
    rows: 2,
    columns: 4,
    outerMargin: 0,
    cellGap: 8,
    isDefault: true,
  });
  const defaultMosaic = createMosaicLayout({
    name: "Focus + Stack",
    root: focusAndStack(),
    outerMargin: 0,
    cellGap: 8,
    isDefault: true,
  });

  const state =
    options?.state ??
    createWorkspaceState({
      layouts: [defaultRegular, defaultMosaic],
      defaultLayoutID: defaultRegular.id,
    });
  const controller = new TesserGridController(state, adapter);

  return {
    controller,
    displays,
    windows,
    defaultRegular,
    defaultMosaic,
    workspacesByDisplay,
    setFocused: (id: string | null) => {
      focusedID = id;
    },
    getLastOverlay: () => lastOverlay,
    getHideOverlayCount: () => hideOverlayCount,
    getPersistCount: () => persistCount,
    toasts,
    snapFlashes,
    editorToggles,
  };
}

describe("Pass 2: TesserGridController Stateful Runtime", () => {
  it("dispatches all 19 shortcut actions end-to-end with feedback callbacks", () => {
    const env = createRuntimeEnv();
    const { controller, windows, defaultRegular } = env;

    // Seed win-1 at (0, 1) on 2x4 so every move/expand/shrink direction produces observable behavior
    expect(controller.snapFrontWindow(regularTarget(singleCellSpan(0, 1)), true)).toBe(true);
    expect(env.snapFlashes).toHaveLength(1);

    const exercised = new Set<string>();
    const run = (action: (typeof ALL_SHORTCUT_ACTIONS)[number]) => {
      exercised.add(action);
      controller.handleShortcutAction(action);
    };

    // Move in all 4 directions
    run("moveRight");
    expect(windows.get("win-1")!.frame).toEqual(rectForSpan(singleCellSpan(0, 2), defaultRegular, env.displays[0]!.workArea));
    run("moveDown");
    expect(windows.get("win-1")!.frame).toEqual(rectForSpan(singleCellSpan(1, 2), defaultRegular, env.displays[0]!.workArea));
    run("moveLeft");
    expect(windows.get("win-1")!.frame).toEqual(rectForSpan(singleCellSpan(1, 1), defaultRegular, env.displays[0]!.workArea));
    run("moveUp");
    expect(windows.get("win-1")!.frame).toEqual(rectForSpan(singleCellSpan(0, 1), defaultRegular, env.displays[0]!.workArea));

    // Expand in all 4 directions
    run("expandRight");
    run("expandDown");
    run("expandLeft");
    run("expandUp"); // already at row 0, stays clamped at row 0
    expect(windows.get("win-1")!.frame).toEqual(
      rectForSpan(createCellSpan(0, 1, 0, 2), defaultRegular, env.displays[0]!.workArea),
    );

    // Shrink in all 4 directions
    run("shrinkLeft"); // cols 0..1
    run("shrinkRight"); // col 1
    run("shrinkUp"); // row 0
    run("expandDown"); // rows 0..1 so shrinkDown has room
    run("shrinkDown"); // row 1
    expect(windows.get("win-1")!.frame).toEqual(
      rectForSpan(singleCellSpan(1, 1), defaultRegular, env.displays[0]!.workArea),
    );

    // Cross-display next & previous
    run("moveToNextDisplay");
    expect(windows.get("win-1")!.frame.x).toBeGreaterThanOrEqual(1600);
    run("moveToPreviousDisplay");
    expect(windows.get("win-1")!.frame.x).toBeLessThan(1600);

    // Full grid & Undo
    run("snapFullGrid");
    expect(windows.get("win-1")!.frame).toEqual(env.displays[0]!.workArea);
    run("undoLastSnap");
    expect(env.toasts.at(-1)?.title).toBe("Restored Window");

    // Workspace actions: toggleGridEditor, cycleNextLayout, toggleLockGridLayout
    run("toggleGridEditor");
    expect(env.editorToggles).toEqual([{ displayID: "DP-1", spaceID: "ws-1" }]);

    run("cycleNextLayout");
    expect(controller.activeLayoutForDisplay("DP-1").id).toBe(env.defaultMosaic.id);
    expect(env.toasts.at(-1)?.subtitle).toContain("Workspace 1 • Dynamic Mosaic");

    run("toggleLockGridLayout");
    expect(controller.state.settings.lockGridLayout).toBe(true);
    expect(env.toasts.at(-1)?.title).toBe("Grid Layout Locked");
    run("toggleLockGridLayout");
    expect(controller.state.settings.lockGridLayout).toBe(false);
    expect(env.toasts.at(-1)?.title).toBe("Grid Layout Unlocked");

    // New v0.2.2 actions: Desktop moves, Swaps, Halves, Quarters, Center, Quick Snap, Tile All, Cycle Prev, Pause
    run("moveToNextDesktop");
    run("moveToPreviousDesktop");
    run("swapLeft");
    run("swapRight");
    run("swapUp");
    run("swapDown");
    run("snapLeftHalf");
    run("snapRightHalf");
    run("snapTopHalf");
    run("snapBottomHalf");
    run("snapTopLeftQuarter");
    run("snapTopRightQuarter");
    run("snapBottomLeftQuarter");
    run("snapBottomRightQuarter");
    run("centerWindow");
    run("quickSnapOverlay");
    run("tileAllWindows");
    run("cyclePreviousLayout");
    run("togglePause");
    run("togglePause"); // Resume

    // v0.3.0 actions: Directional focus & Dwindle tiling
    run("focusLeft");
    run("focusRight");
    run("focusUp");
    run("focusDown");
    run("tileDwindle");

    // Verify all 43 shortcut actions were exercised
    expect(exercised.size).toBe(ALL_SHORTCUT_ACTIONS.length);
    for (const action of ALL_SHORTCUT_ACTIONS) {
      expect(exercised.has(action)).toBe(true);
    }
  });

  it("projects windows spatially across Regular <-> Mosaic displays", () => {
    const env = createRuntimeEnv();
    const { controller, displays, defaultRegular, defaultMosaic, windows } = env;

    // Assign Regular to DP-1 and Mosaic (Focus + Stack) to HDMI-1
    controller.selectLayout(defaultRegular.id, "DP-1", null);
    controller.selectLayout(defaultMosaic.id, "HDMI-1", null);

    // Snap win-1 to rightmost column, bottom row (row 1, col 3) on Regular DP-1
    controller.snapWindow(
      windows.get("win-1")!,
      regularTarget(singleCellSpan(1, 3)),
      defaultRegular,
      displays[0]!,
      "ws-1",
    );

    // Move to next display (Mosaic HDMI-1) -> should project to bottom-right tile of Focus + Stack
    expect(controller.moveFrontWindowToAdjacentDisplay(1, true)).toBe(true);
    const mosaicTiles = resolveTiles(defaultMosaic, displays[1]!.workArea);
    expect(windows.get("win-1")!.frame).toEqual(mosaicTiles[2]!.rect);

    // Snap to left hero (62% width, full height) on Mosaic HDMI-1, then move back to Regular DP-1
    controller.snapWindow(
      windows.get("win-1")!,
      mosaicTarget([mosaicTiles[0]!.leafID!]),
      defaultMosaic,
      displays[1]!,
      "ws-1",
    );
    expect(controller.moveFrontWindowToAdjacentDisplay(-1, true)).toBe(true);
    // 62% of 4 columns = cols 0..1 (plus 48% of col 2 >= 35% coverage threshold -> cols 0..2), full height rows 0..1
    const projectedFrame = windows.get("win-1")!.frame;
    expect(projectedFrame.x).toBe(0);
    expect(projectedFrame.y).toBe(0);
    expect(projectedFrame.height).toBe(800);
    expect(projectedFrame.width).toBeGreaterThanOrEqual(796);
  });

  it("enforces case-insensitive & whitespace-trimmed excluded app filtering everywhere", () => {
    const env = createRuntimeEnv();
    const { controller, windows, displays, defaultRegular } = env;
    controller.replaceState(
      {
        ...controller.state,
        settings: {
          ...controller.state.settings,
          excludedAppIdentifiers: ["  ORG.GNOME.TERMINAL  ", "  firefox "],
        },
      },
      false,
    );

    expect(controller.isAppExcluded("org.gnome.terminal")).toBe(true);
    expect(controller.isAppExcluded("  Org.Gnome.Terminal")).toBe(true);
    expect(controller.isAppExcluded("FIREFOX")).toBe(true);
    expect(controller.isAppExcluded("code")).toBe(false);
    expect(controller.isAppExcluded(null)).toBe(false);

    const original = windows.get("win-1")!.frame;
    expect(controller.snapFrontWindow(regularTarget(singleCellSpan(0, 0)))).toBe(false);
    expect(
      controller.snapWindow(windows.get("win-1")!, regularTarget(singleCellSpan(0, 0)), defaultRegular, displays[0]!, "ws-1"),
    ).toBe(false);
    expect(controller.beginMoveDrag(windows.get("win-1")!)).toBe(false);
    expect(controller.beginResizeDrag(windows.get("win-1")!, NO_MODS)).toBe(false);
    expect(controller.moveFrontWindow("right")).toBe(false);
    expect(controller.moveFrontWindowToAdjacentDisplay(1)).toBe(false);
    expect(windows.get("win-1")!.frame).toEqual(original);
  });

  it("enforces 20-step undo eviction and 200-window history cap through TesserGridController", () => {
    const manyWindows: ManagedWindowInfo[] = [];
    for (let i = 0; i < 205; i += 1) {
      manyWindows.push({
        id: `w-${i}`,
        appID: "app.test",
        title: `Window ${i}`,
        frame: { x: 10 + i, y: 20, width: 300, height: 200 },
      });
    }
    const env = createRuntimeEnv({ windows: manyWindows });
    const { controller, displays, defaultRegular, windows } = env;

    // 25 distinct snaps on w-0 -> only last 20 undo steps kept
    for (let step = 0; step < 25; step += 1) {
      const prior: Rect = { x: step * 15, y: 10, width: 200, height: 200 };
      controller.snapWindow(
        windows.get("w-0")!,
        regularTarget(singleCellSpan(step % 2, step % 4)),
        defaultRegular,
        displays[0]!,
        "ws-1",
        prior,
      );
    }
    env.setFocused("w-0");
    let undoCount = 0;
    let oldestRestoredX = -1;
    while (controller.undoLastSnap()) {
      oldestRestoredX = windows.get("w-0")!.frame.x;
      undoCount += 1;
    }
    expect(undoCount).toBe(20);
    expect(oldestRestoredX).toBe(5 * 15);

    // Snap 205 distinct windows -> oldest 5 evicted from 200-window LRU cap
    for (let i = 0; i < 205; i += 1) {
      controller.snapWindow(
        windows.get(`w-${i}`)!,
        regularTarget(singleCellSpan(0, 0)),
        defaultRegular,
        displays[0]!,
        "ws-1",
        { x: 50 + i, y: 50, width: 300, height: 200 },
      );
    }
    for (let i = 0; i < 5; i += 1) {
      env.setFocused(`w-${i}`);
      expect(controller.undoLastSnap()).toBe(false);
    }
    env.setFocused("w-5");
    expect(controller.undoLastSnap()).toBe(true);
    env.setFocused("w-204");
    expect(controller.undoLastSnap()).toBe(true);
  });

  it("cleans up onWindowClosed mid-drag, mid-resize, and removes history/neighbor tracking", () => {
    const env = createRuntimeEnv();
    const { controller, windows, displays, defaultRegular } = env;

    // Snap win-1 and win-2
    controller.snapWindow(windows.get("win-1")!, regularTarget(createCellSpan(0, 0, 0, 1)), defaultRegular, displays[0]!, "ws-1");
    controller.snapWindow(windows.get("win-2")!, regularTarget(createCellSpan(0, 0, 2, 3)), defaultRegular, displays[0]!, "ws-1");

    // Mid-move-drag closure cancels drag and hides overlay
    expect(controller.beginMoveDrag(windows.get("win-1")!)).toBe(true);
    controller.updateMoveDrag({ x: 200, y: 200 }, SHIFT_MOD);
    expect(env.getLastOverlay()).not.toBeNull();
    controller.onWindowClosed("win-1");
    expect(env.getLastOverlay()).toBeNull();
    expect(controller.endMoveDrag(SHIFT_MOD)).toBe(false);
    // History also cleared for win-1
    expect(controller.undoLastSnap()).toBe(false);

    // Mid-resize-drag closure clears resize session cleanly
    expect(controller.beginResizeDrag(windows.get("win-2")!, NO_MODS)).toBe(true);
    controller.onWindowClosed("win-2");
    expect(controller.updateResizeDrag({ x: 700, y: 0, width: 900, height: 400 }, NO_MODS)).toBe(false);
    expect(controller.endResizeDrag({ x: 700, y: 0, width: 900, height: 400 }, NO_MODS)).toBe(false);
  });

  it("resets drag-to-snap sweep anchor when moving pointer to another display and handles trigger release/cancel", () => {
    const env = createRuntimeEnv();
    const { controller, windows } = env;

    expect(controller.beginMoveDrag(windows.get("win-1")!)).toBe(true);
    // Establish sweep anchor at (0,0) on Display 1 (DP-1)
    controller.updateMoveDrag({ x: 200, y: 200 }, SHIFT_ALT_MOD);
    expect(env.getLastOverlay()?.display.id).toBe("DP-1");
    expect(env.getLastOverlay()?.highlightedTarget).toEqual(regularTarget(singleCellSpan(0, 0)));

    // Sweep to (1,1) on Display 1 -> 2x2 span
    controller.updateMoveDrag({ x: 600, y: 600 }, SHIFT_ALT_MOD);
    expect(env.getLastOverlay()?.highlightedTarget).toEqual(regularTarget(createCellSpan(0, 1, 0, 1)));

    // Cross onto Display 2 (HDMI-1, x >= 1600) while still holding Shift+Alt -> anchor resets to Display 2 cell!
    controller.updateMoveDrag({ x: 1600 + 1800, y: 900 }, SHIFT_ALT_MOD);
    expect(env.getLastOverlay()?.display.id).toBe("HDMI-1");
    expect(env.getLastOverlay()?.highlightedTarget).toEqual(regularTarget(singleCellSpan(1, 3)));

    // Releasing trigger hides overlay; endMoveDrag without trigger does not snap
    controller.updateMoveDrag({ x: 1600 + 1800, y: 900 }, NO_MODS);
    expect(env.getLastOverlay()).toBeNull();
    expect(controller.endMoveDrag(NO_MODS)).toBe(false);

    // enableDragToSnap = false blocks beginMoveDrag
    controller.replaceState(
      { ...controller.state, settings: { ...controller.state.settings, enableDragToSnap: false } },
      false,
    );
    expect(controller.beginMoveDrag(windows.get("win-1")!)).toBe(false);
  });

  it("suppresses linked resize under Lock, Sweep modifier, Trigger modifier, and disabled setting", () => {
    const env = createRuntimeEnv();
    const { controller, windows, displays, defaultRegular } = env;

    controller.snapWindow(windows.get("win-1")!, regularTarget(createCellSpan(0, 0, 0, 1)), defaultRegular, displays[0]!, "ws-1");
    controller.snapWindow(windows.get("win-2")!, regularTarget(createCellSpan(0, 0, 2, 3)), defaultRegular, displays[0]!, "ws-1");

    // Suppressed when holding Trigger (Shift) or Sweep (Alt)
    expect(controller.beginResizeDrag(windows.get("win-1")!, SHIFT_MOD)).toBe(false);
    expect(controller.beginResizeDrag(windows.get("win-1")!, ALT_MOD)).toBe(false);

    // Begin normally with NO_MODS, then hold Sweep or Trigger mid-resize -> suppressed!
    expect(controller.beginResizeDrag(windows.get("win-1")!, NO_MODS)).toBe(true);
    const live: Rect = { ...windows.get("win-1")!.frame, width: windows.get("win-1")!.frame.width + 100 };
    expect(controller.updateResizeDrag(live, ALT_MOD)).toBe(false);
    expect(controller.updateResizeDrag(live, SHIFT_MOD)).toBe(false);

    // Locking mid-resize suppresses update & end
    controller.toggleLockGridLayout(false);
    expect(controller.updateResizeDrag(live, NO_MODS)).toBe(false);
    expect(controller.endResizeDrag(live, NO_MODS)).toBe(false);
    controller.toggleLockGridLayout(false);

    // Disabling enableLinkedWindowResizing blocks beginResizeDrag
    controller.replaceState(
      { ...controller.state, settings: { ...controller.state.settings, enableLinkedWindowResizing: false } },
      false,
    );
    expect(controller.beginResizeDrag(windows.get("win-1")!, NO_MODS)).toBe(false);

    // Re-enable with dragTrigger: "none" -> NO_MODS still allows linked resize
    controller.replaceState(
      {
        ...controller.state,
        settings: { ...controller.state.settings, enableLinkedWindowResizing: true, dragTrigger: "none" },
      },
      false,
    );
    expect(controller.beginResizeDrag(windows.get("win-1")!, NO_MODS)).toBe(true);
    controller.cancelDrag();
  });

  it("supports workspace overrides, layout mutations, NaN guards, and independent settings/layouts resets", () => {
    const env = createRuntimeEnv();
    const { controller, windows, displays, defaultRegular, defaultMosaic } = env;

    // Snap win-1 on DP-1 ws-1
    controller.snapWindow(windows.get("win-1")!, regularTarget(singleCellSpan(0, 0)), defaultRegular, displays[0]!, "ws-1");

    // Assign mosaic override on DP-1::ws-1 -> realigns win-1 to mosaic tile
    expect(controller.selectLayout(defaultMosaic.id, "DP-1", "ws-1")).toBe(true);
    expect(controller.activeLayoutForDisplay("DP-1").id).toBe(defaultMosaic.id);
    const mosaicTiles = resolveTiles(defaultMosaic, displays[0]!.workArea);
    expect(windows.get("win-1")!.frame).toEqual(mosaicTiles[0]!.rect);

    // Clear workspace override falls back to display default and realigns
    controller.clearWorkspaceOverride("DP-1", "ws-1");
    expect(controller.activeLayoutForDisplay("DP-1").id).toBe(defaultRegular.id);

    // Active layout mutation helpers & NaN guards
    expect(controller.addTrackToActiveLayout("column")).toBe(true);
    expect(getColumnCount(controller.activeLayoutForDisplay("DP-1"))).toBe(5);
    expect(controller.removeTrackFromActiveLayout("row")).toBe(true);
    expect(getRowCount(controller.activeLayoutForDisplay("DP-1"))).toBe(1);
    expect(controller.setActiveWindowGap(16)).toBe(true);
    expect(controller.activeLayoutForDisplay("DP-1").cellGap).toBe(16);
    expect(controller.setActiveWindowGap(Number.NaN)).toBe(false);
    expect(controller.setActiveOuterMargin(100)).toBe(true);
    expect(controller.activeLayoutForDisplay("DP-1").outerMargin).toBe(48);
    expect(controller.setActiveOuterMargin(Number.NaN)).toBe(false);
    expect(controller.equalizeActiveLayout()).toBe(false); // already uniform

    // saveLayoutOnly updates in place without altering assignments
    const edited: GridLayout = { ...defaultMosaic, name: "Renamed Focus" };
    controller.saveLayoutOnly(edited, "DP-1", "ws-1");
    expect(controller.state.layouts.find((l) => l.id === defaultMosaic.id)?.name).toBe("Renamed Focus");
    expect(controller.activeLayoutForDisplay("DP-1").id).toBe(defaultRegular.id);

    // removeLayout
    expect(controller.removeLayout(defaultMosaic.id)).toBe(true);
    expect(controller.removeLayout(defaultRegular.id)).toBe(false); // last remaining

    // Reset settings vs reset layouts
    controller.replaceState(initialDefaultWorkspaceState(), false);
    controller.toggleLockGridLayout(false);
    controller.resetAllSettingsToDefaults();
    expect(controller.state.settings.lockGridLayout).toBe(false);

    controller.toggleLockGridLayout(false);
    const fresh = controller.resetAllLayoutsToDefaults();
    expect(fresh.length).toBeGreaterThan(0);
    expect(controller.state.settings.lockGridLayout).toBe(true);
    expect(controller.defaultLayouts.length).toBe(fresh.length);
    expect(controller.customLayouts).toHaveLength(0);
    expect(resolveLayoutForWorkspace(controller.state, "HDMI-1", null).id).toBe(fresh[0]!.id);
  });
});
