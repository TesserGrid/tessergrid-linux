import { describe, expect, it } from "vitest";
import {
  ALL_SHORTCUT_CATEGORIES,
  type AutomaticMembership,
  type CompositorAdapter,
  type DisplayInfo,
  MAX_SPLIT_TREE_DEPTH,
  type ManagedWindowInfo,
  type Rect,
  SHORTCUT_ACTION_METADATA,
  SHORTCUT_CATEGORY_LABELS,
  TesserGridController,
  type WorkspaceInfo,
  type WorkspaceState,
  availableTilesReservingFrames,
  createDefaultAppSettings,
  createUniformLayout,
  decodeAppSettings,
  defaultLinuxShortcuts,
  defaultTwoByFourLayout,
  dwindleLayout,
  initialDefaultWorkspaceState,
  neighborIndex,
  parseWorkspaceStateJson,
  rectMaxX,
  rectMaxY,
  rectMinX,
  rectMinY,
  resolveTiles,
  serializeWorkspaceStateJson,
  shouldAutomaticallyTile,
  t,
} from "../src/index.js";

function makeRect(x: number, y: number, width: number, height: number): Rect {
  return { x, y, width, height };
}

function makeTestEnv(options?: {
  displays?: DisplayInfo[];
  initialState?: WorkspaceState;
  focusWindow?: (windowID: string) => boolean | Promise<boolean>;
  setWindowFrame?: (windowID: string, frame: Rect) => boolean;
}) {
  const displays: DisplayInfo[] = options?.displays ?? [
    {
      id: "DP-1",
      name: "DP-1",
      isPrimary: true,
      frame: makeRect(0, 0, 1600, 900),
      workArea: makeRect(0, 0, 1600, 900),
    },
    {
      id: "HDMI-1",
      name: "HDMI-1",
      isPrimary: false,
      frame: makeRect(1600, 0, 1600, 900),
      workArea: makeRect(1600, 0, 1600, 900),
    },
  ];

  const workspaces: WorkspaceInfo[] = [
    { id: "ws-1", index: 0, name: "Workspace 1", isCurrent: true },
    { id: "ws-2", index: 1, name: "Workspace 2", isCurrent: false },
  ];
  let activeWorkspaceIndex = 0;

  const windows = new Map<string, ManagedWindowInfo>();
  let focusedWindowID: string | null = null;
  let visibleOrderByDisplay = new Map<string, string[]>();
  const toasts: Array<{ displayID: string; title: string; subtitle: string }> = [];
  const snapFrames: Array<{ windowID: string; frame: Rect }> = [];
  const focusCalls: string[] = [];
  let persistedCount = 0;

  let nextTimerId = 1;
  const scheduledTimers = new Map<number, { delayMs: number; callback: () => void }>();

  const adapter: CompositorAdapter = {
    getDisplays: () => displays,
    getActiveWorkspace: () => workspaces[activeWorkspaceIndex]!,
    getWorkspaces: () => workspaces,
    getFocusedWindow: () => (focusedWindowID ? (windows.get(focusedWindowID) ?? null) : null),
    getVisibleWindows: (displayID) => {
      const explicit = visibleOrderByDisplay.get(displayID);
      if (explicit) {
        return explicit
          .map((id) => windows.get(id))
          .filter((w): w is ManagedWindowInfo => w !== undefined);
      }
      const display = displays.find((d) => d.id === displayID);
      if (!display) return [];
      return Array.from(windows.values()).filter((w) => {
        const cx = w.frame.x + w.frame.width / 2;
        const cy = w.frame.y + w.frame.height / 2;
        return (
          cx >= display.frame.x &&
          cx <= display.frame.x + display.frame.width &&
          cy >= display.frame.y &&
          cy <= display.frame.y + display.frame.height
        );
      });
    },
    focusWindow: (windowID) => {
      focusCalls.push(windowID);
      if (options?.focusWindow) {
        return options.focusWindow(windowID);
      }
      if (!windows.has(windowID)) return false;
      focusedWindowID = windowID;
      return true;
    },
    getWindowFrame: (windowID) => windows.get(windowID)?.frame ?? null,
    setWindowFrame: (windowID, frame) => {
      snapFrames.push({ windowID, frame });
      if (options?.setWindowFrame) {
        const ok = options.setWindowFrame(windowID, frame);
        if (ok) {
          const existing = windows.get(windowID);
          if (existing) windows.set(windowID, { ...existing, frame });
        }
        return ok;
      }
      const existing = windows.get(windowID);
      if (!existing) return false;
      windows.set(windowID, { ...existing, frame });
      return true;
    },
    scheduleTimer: (delayMs, callback) => {
      const id = nextTimerId++;
      scheduledTimers.set(id, { delayMs, callback });
      return id;
    },
    cancelTimer: (handle) => {
      if (typeof handle === "number") {
        scheduledTimers.delete(handle);
      }
    },
    persistState: () => {
      persistedCount += 1;
    },
    flashToast: (display, title, subtitle) => {
      toasts.push({ displayID: display.id, title, subtitle });
    },
    switchToWorkspace: (spaceID) => {
      const idx = workspaces.findIndex((w) => w.id === spaceID);
      if (idx < 0) return false;
      activeWorkspaceIndex = idx;
      return true;
    },
  };

  const state = options?.initialState ?? initialDefaultWorkspaceState();
  const controller = new TesserGridController(state, adapter);

  return {
    controller,
    displays,
    windows,
    toasts,
    snapFrames,
    focusCalls,
    scheduledTimers,
    get persistedCount() {
      return persistedCount;
    },
    setFocusedWindow(id: string | null) {
      focusedWindowID = id;
    },
    setActiveWorkspaceIndex(index: number) {
      activeWorkspaceIndex = index;
    },
    setVisibleOrder(displayID: string, ids: string[]) {
      visibleOrderByDisplay.set(displayID, ids);
    },
    flushTimers() {
      const pending = Array.from(scheduledTimers.entries());
      scheduledTimers.clear();
      for (const [, entry] of pending) {
        entry.callback();
      }
    },
  };
}

describe("macOS v0.3.0 Parity Features", () => {
  describe("Directional Window Focus geometry & shortcut catalog", () => {
    it("skips empty space, tolerates minor edge overlap, preserves frontmost ties, and leaves shortcuts unbound", () => {
      const origin = makeRect(0, 0, 100, 100);
      const frames = [
        makeRect(-110, 0, 100, 100), // left
        makeRect(110, 0, 100, 100), // right
        makeRect(0, -110, 100, 100), // up
        makeRect(0, 110, 100, 100), // down
      ];

      const directions = ["left", "right", "up", "down"] as const;
      directions.forEach((direction, idx) => {
        // Duplicate frames later in z-order must lose to the frontmost tie
        expect(neighborIndex(origin, direction, [...frames, ...frames])).toBe(idx);
        expect(neighborIndex(origin, direction, [origin])).toBeNull();
      });

      // Substantially overlapping background window is deprioritized behind a separate adjacent window
      const overlapping = makeRect(10, 0, 200, 100);
      expect(neighborIndex(origin, "right", [overlapping, frames[1]!])).toBe(1);

      // Touching edge (cellGap == 0) and minor 2px / 4px rounding overlap still beat a distant window
      const touching = makeRect(100, 0, 100, 100);
      const minorOverlap2px = makeRect(98, 0, 100, 100);
      const minorOverlap4px = makeRect(96, 0, 100, 100);
      const majorOverlap6px = makeRect(94, 0, 100, 100);
      const distant = makeRect(220, 0, 100, 100);
      expect(neighborIndex(origin, "right", [distant, touching])).toBe(1);
      expect(neighborIndex(origin, "right", [distant, minorOverlap2px])).toBe(1);
      expect(neighborIndex(origin, "right", [distant, minorOverlap4px])).toBe(1);
      // > 4px overlap is treated as overlapping and loses to separate distant window
      expect(neighborIndex(origin, "right", [majorOverlap6px, distant])).toBe(1);

      // Gaps are bridged cleanly when only a distant window exists
      expect(neighborIndex(origin, "right", [frames[0]!, distant])).toBe(1);

      // Negative-dimension rects are standardized cleanly
      expect(
        neighborIndex(makeRect(100, 100, -100, -100), "right", [makeRect(210, 100, -100, -100)]),
      ).toBe(0);

      // Focus category follows Move Window so Settings -> Shortcuts leads with default shortcuts
      expect(ALL_SHORTCUT_CATEGORIES[0]).toBe("move");
      expect(ALL_SHORTCUT_CATEGORIES[1]).toBe("focus");
      expect(SHORTCUT_CATEGORY_LABELS.focus).toBe("Focus Window");

      const defaults = defaultLinuxShortcuts();
      for (const action of ["focusLeft", "focusRight", "focusUp", "focusDown"] as const) {
        expect(SHORTCUT_ACTION_METADATA[action].category).toBe("focus");
        expect(defaults[action]).toBeUndefined();
      }
      expect(SHORTCUT_ACTION_METADATA.tileDwindle.category).toBe("quickSnap");
      expect(defaults.tileDwindle).toBeUndefined();
    });

    it("serializes rapid focus commands, cancels in-flight & queued commands on pause, and distinguishes no-neighbor from failure", async () => {
      const env = makeTestEnv();
      const { controller } = env;

      // Serialized queue order
      let position = 0;
      const first = controller.enqueueFocus(async () => {
        await Promise.resolve();
        position = 1;
      });
      const second = controller.enqueueFocus(() => {
        position += 1;
      });
      await Promise.all([first, second]);
      expect(position).toBe(2);

      // Pause cancels both an already-running in-flight focus task AND queued followers
      let inFlightStarted = false;
      let inFlightSawCancellation = false;
      let resolveInFlightStarted!: () => void;
      const inFlightStartedPromise = new Promise<void>((resolve) => {
        resolveInFlightStarted = resolve;
      });
      let releaseInFlight!: () => void;
      const inFlight = controller.enqueueFocus(async (token) => {
        inFlightStarted = true;
        resolveInFlightStarted();
        await new Promise<void>((resolve) => {
          releaseInFlight = resolve;
          token.onCancel(resolve);
        });
        inFlightSawCancellation = token.cancelled;
        if (!token.cancelled) {
          position += 10;
        }
      });
      const queued = controller.enqueueFocus(() => {
        position += 1;
      });

      // Wait until the first task has actually started and suspended
      await inFlightStartedPromise;
      expect(inFlightStarted).toBe(true);

      controller.togglePause(false); // pause -> cancels in-flight & queued
      controller.togglePause(false); // resume
      releaseInFlight();
      await Promise.all([inFlight, queued]);

      expect(inFlightSawCancellation).toBe(true);
      expect(position).toBe(2);

      // Subsequent focus commands after resuming execute normally
      await controller.enqueueFocus(() => {
        position += 1;
      });
      expect(position).toBe(3);

      // Quiet no-op when no neighbor exists (no toast)
      env.windows.set("w1", {
        id: "w1",
        appID: "Firefox",
        title: "Firefox",
        frame: makeRect(0, 0, 780, 880),
        isResizable: true,
      });
      env.windows.set("w-excl", {
        id: "w-excl",
        appID: "ExcludedApp",
        title: "Excluded",
        frame: makeRect(800, 0, 780, 880),
        isResizable: true,
      });
      env.setFocusedWindow("w1");
      controller.replaceState(
        {
          ...controller.state,
          settings: { ...controller.state.settings, excludedAppIdentifiers: ["excludedapp"] },
        },
        false,
      );

      // Excluded app (case-insensitive) is skipped -> quiet no-op, no toast
      expect(await controller.focusNeighbor("right", true)).toBe("noNeighbor");
      expect(env.toasts).toHaveLength(0);

      // Add an eligible neighbor and simulate focus failure -> toast shown
      const failingEnv = makeTestEnv({
        focusWindow: () => false,
      });
      failingEnv.windows.set("w1", {
        id: "w1",
        appID: "code",
        title: "Code",
        frame: makeRect(0, 0, 780, 880),
        isResizable: true,
      });
      failingEnv.windows.set("w2", {
        id: "w2",
        appID: "konsole",
        title: "Konsole",
        frame: makeRect(800, 0, 780, 880),
        isResizable: true,
      });
      failingEnv.setFocusedWindow("w1");
      expect(await failingEnv.controller.focusNeighbor("right", true)).toBe("failed");
      expect(failingEnv.toasts.at(-1)?.title).toBe("Unable to Focus Window");
    });
  });

  describe("Tile Windows with Dwindle", () => {
    it("preserves spacing, adapts to landscape and portrait orientation, and rejects unusable layouts", () => {
      const grid = defaultTwoByFourLayout();
      const bounds = makeRect(-1200, 40, 1200, 800);

      const single = dwindleLayout(grid, 1, bounds);
      expect(single).not.toBeNull();
      const singleTile = resolveTiles(single!, bounds)[0]!.rect;
      expect(singleTile).toEqual(
        makeRect(
          bounds.x + grid.outerMargin,
          bounds.y + grid.outerMargin,
          bounds.width - grid.outerMargin * 2,
          bounds.height - grid.outerMargin * 2,
        ),
      );

      // Landscape display starts with a vertical (column) split and alternates
      const landscape = dwindleLayout(grid, 5, bounds);
      expect(landscape).not.toBeNull();
      const frames = resolveTiles(landscape!, bounds).map((tile) => tile.rect);
      expect(frames).toHaveLength(5);
      const gap = grid.cellGap;
      expect(rectMaxX(frames[0]!) + gap).toBe(rectMinX(frames[1]!));
      expect(rectMaxY(frames[1]!) + gap).toBe(rectMinY(frames[2]!));
      expect(rectMaxX(frames[2]!) + gap).toBe(rectMinX(frames[3]!));
      expect(rectMaxY(frames[3]!) + gap).toBe(rectMinY(frames[4]!));
      // Original grid is never mutated
      expect(grid.mosaicRoot).toBeUndefined();

      // Portrait display starts with a horizontal (row) split and alternates
      const portraitBounds = makeRect(0, 0, 1080, 1920);
      const portrait = dwindleLayout(grid, 4, portraitBounds);
      expect(portrait).not.toBeNull();
      const portraitFrames = resolveTiles(portrait!, portraitBounds).map((tile) => tile.rect);
      expect(portraitFrames).toHaveLength(4);
      expect(rectMaxY(portraitFrames[0]!) + gap).toBe(rectMinY(portraitFrames[1]!));
      expect(rectMaxX(portraitFrames[1]!) + gap).toBe(rectMinX(portraitFrames[2]!));
      expect(rectMaxY(portraitFrames[2]!) + gap).toBe(rectMinY(portraitFrames[3]!));

      // Exact max window count (13) succeeds on large display while +1 (14) is rejected
      const largeBounds = makeRect(0, 0, 16000, 16000);
      const maxLayout = dwindleLayout(grid, MAX_SPLIT_TREE_DEPTH + 1, largeBounds);
      expect(maxLayout).not.toBeNull();
      expect(resolveTiles(maxLayout!, largeBounds)).toHaveLength(MAX_SPLIT_TREE_DEPTH + 1);

      // Unusable counts and tiny/empty bounds return null
      expect(dwindleLayout(grid, 0, bounds)).toBeNull();
      expect(dwindleLayout(grid, -1, bounds)).toBeNull();
      expect(dwindleLayout(grid, 1.5, bounds)).toBeNull();
      expect(dwindleLayout(grid, 1, makeRect(0, 0, 0, 0))).toBeNull();
      expect(dwindleLayout(grid, 2, makeRect(0, 0, 160, 160))).toBeNull();
      expect(dwindleLayout(grid, MAX_SPLIT_TREE_DEPTH + 2, largeBounds)).toBeNull();
    });

    it("tiles without polluting snapped window tracking, keeps Undo history, and reports partial/limit/empty toasts", () => {
      // Partial placement failure reports "Tiled X of Y Windows"
      const env = makeTestEnv({
        setWindowFrame: (windowID) => windowID !== "w3",
      });
      const initialW1 = makeRect(100, 100, 500, 400);
      env.windows.set("w1", { id: "w1", appID: "app1", title: "1", frame: initialW1, isResizable: true });
      env.windows.set("w2", { id: "w2", appID: "app2", title: "2", frame: makeRect(200, 100, 500, 400), isResizable: true });
      env.windows.set("w3", { id: "w3", appID: "app3", title: "3", frame: makeRect(300, 100, 500, 400), isResizable: true });
      env.setFocusedWindow("w2");

      const tiled = env.controller.tileAllOpenWindows(true, true);
      expect(tiled).toBe(2);
      expect(env.toasts.at(-1)).toEqual({
        displayID: "DP-1",
        title: "Tiled 2 of 3 Windows",
        subtitle: "Dwindle",
      });

      // Focused window w2 was placed first (left half) and can be undone back to pre-Dwindle frame
      expect(env.windows.get("w2")!.frame.x).toBe(8);
      expect(env.controller.undoLastSnap(false)).toBe(true);
      expect(env.windows.get("w2")!.frame).toEqual(makeRect(200, 100, 500, 400));

      // Too many windows for Dwindle (> 13) reports toast and moves no windows
      const tooManyEnv = makeTestEnv();
      for (let i = 1; i <= 14; i += 1) {
        tooManyEnv.windows.set(`w${i}`, {
          id: `w${i}`,
          appID: `app${i}`,
          title: `Win ${i}`,
          frame: makeRect(100, 100, 400, 400),
          isResizable: true,
        });
      }
      expect(tooManyEnv.controller.tileWindowsWithDwindle(true)).toBe(0);
      expect(tooManyEnv.snapFrames).toHaveLength(0);
      expect(tooManyEnv.toasts.at(-1)).toEqual({
        displayID: "DP-1",
        title: "Too Many Windows for Dwindle",
        subtitle: "",
      });

      // No eligible windows reports "No Windows to Tile"
      const emptyEnv = makeTestEnv();
      expect(emptyEnv.controller.tileWindowsWithDwindle(true)).toBe(0);
      expect(emptyEnv.toasts.at(-1)).toEqual({
        displayID: "DP-1",
        title: "No Windows to Tile",
        subtitle: "Dwindle",
      });
    });
  });

  describe("Opt-In Automatic Window Tiling", () => {
    it("defaults automaticTiling to false, decodes legacy JSON safely, round-trips, and resets with settings reset", () => {
      expect(createDefaultAppSettings().automaticTiling).toBe(false);
      expect(decodeAppSettings({}).automaticTiling).toBe(false);
      expect(decodeAppSettings({ automaticTiling: true }).automaticTiling).toBe(true);

      const env = makeTestEnv();
      expect(env.controller.automaticTiling).toBe(false);
      env.controller.setAutomaticTiling(true);
      expect(env.controller.automaticTiling).toBe(true);

      const serialized = serializeWorkspaceStateJson(env.controller.state);
      const reloaded = parseWorkspaceStateJson(serialized);
      expect(reloaded.settings.automaticTiling).toBe(true);

      env.controller.resetAllSettingsToDefaults();
      expect(env.controller.automaticTiling).toBe(false);
    });

    it("tracks per-workspace membership accurately", () => {
      const one: AutomaticMembership = { spaceID: "1", windowIDs: new Set(["a"]) };
      const both: AutomaticMembership = { spaceID: "1", windowIDs: new Set(["a", "b"]) };
      const reordered: AutomaticMembership = { spaceID: "1", windowIDs: new Set(["b", "a"]) };
      const other: AutomaticMembership = { spaceID: "2", windowIDs: new Set(["b"]) };
      const empty: AutomaticMembership = { spaceID: "1", windowIDs: new Set() };

      expect(shouldAutomaticallyTile(empty, undefined)).toBe(false);
      expect(shouldAutomaticallyTile(one, empty)).toBe(true);
      expect(shouldAutomaticallyTile(one, undefined)).toBe(false);
      expect(shouldAutomaticallyTile(both, one)).toBe(true);
      expect(shouldAutomaticallyTile(one, both)).toBe(true);
      expect(shouldAutomaticallyTile(reordered, both)).toBe(false);
      expect(shouldAutomaticallyTile(other, both)).toBe(false);
    });

    it("reserves only substantially overlapping tiles for per-app rules with 4px spillover tolerance", () => {
      const bounds = makeRect(0, 0, 1600, 900);
      const tiles = resolveTiles(defaultTwoByFourLayout(), bounds);
      expect(availableTilesReservingFrames(tiles, [tiles[0]!.rect])).toEqual(tiles.slice(1));
      expect(availableTilesReservingFrames(tiles, [bounds])).toEqual([]);
      expect(availableTilesReservingFrames(tiles, [])).toEqual(tiles);

      // Flush layout (cellGap == 0): touching edge and 2px spillover must not reserve adjacent tile
      const flushLayout = createUniformLayout({
        name: "Flush",
        rows: 1,
        columns: 2,
        outerMargin: 0,
        cellGap: 0,
      });
      const flushTiles = resolveTiles(flushLayout, bounds);
      const slightSpillover = makeRect(
        flushTiles[0]!.rect.x,
        flushTiles[0]!.rect.y,
        flushTiles[0]!.rect.width + 2,
        flushTiles[0]!.rect.height,
      );
      const bigSpillover = makeRect(
        flushTiles[0]!.rect.x,
        flushTiles[0]!.rect.y,
        flushTiles[0]!.rect.width + 10,
        flushTiles[0]!.rect.height,
      );
      expect(availableTilesReservingFrames(flushTiles, [flushTiles[0]!.rect])).toEqual([
        flushTiles[1]!,
      ]);
      expect(availableTilesReservingFrames(flushTiles, [slightSpillover])).toEqual([
        flushTiles[1]!,
      ]);
      expect(availableTilesReservingFrames(flushTiles, [bigSpillover])).toEqual([]);
    });

    it("preserves current arrangement on enable/resume/workspace switch, debounces bursts, defers on drag/overlay, skips excluded & dialogs, and reserves rule tiles", () => {
      const env = makeTestEnv();
      const { controller } = env;

      // Put one window already open before enabling automatic tiling
      env.windows.set("w1", {
        id: "w1",
        appID: "Code",
        title: "Editor",
        frame: makeRect(50, 50, 600, 500),
        isResizable: true,
        isStandardWindow: true,
      });
      // Add an excluded app (mixed case) and a dialog window
      controller.replaceState(
        {
          ...controller.state,
          settings: { ...controller.state.settings, excludedAppIdentifiers: ["slack"] },
        },
        false,
      );
      // Add a per-app rule for Terminal in Tile 1
      controller.createWindowRule({ appIdentifier: "Terminal", tileIndex: 1, isEnabled: true });

      // Enabling captures baseline without moving existing window w1
      controller.setAutomaticTiling(true);
      expect(env.snapFrames).toHaveLength(0);

      // Excluded app opening does not trigger reflow
      env.windows.set("w-excl", {
        id: "w-excl",
        appID: "SLACK",
        title: "Slack",
        frame: makeRect(100, 100, 400, 400),
        isResizable: true,
        isStandardWindow: true,
      });
      controller.notifyWindowMembershipChanged();
      env.flushTimers();
      expect(env.snapFrames).toHaveLength(0);

      // Non-standard dialog opening does not trigger reflow
      env.windows.set("w-dialog", {
        id: "w-dialog",
        appID: "Code",
        title: "Find",
        frame: makeRect(200, 200, 300, 200),
        isResizable: true,
        isStandardWindow: false,
      });
      controller.notifyWindowMembershipChanged();
      env.flushTimers();
      expect(env.snapFrames).toHaveLength(0);

      // Open a rule-managed window in Tile 1 + another standard window in a burst
      const tiles = resolveTiles(
        controller.activeLayoutForDisplay("DP-1"),
        env.displays[0]!.workArea,
      );
      env.windows.set("w-term", {
        id: "w-term",
        appID: "Terminal",
        title: "bash",
        frame: tiles[0]!.rect, // already placed in Tile 1 by rule
        isResizable: true,
        isStandardWindow: true,
      });
      env.windows.set("w2", {
        id: "w2",
        appID: "Firefox",
        title: "Browser",
        frame: makeRect(300, 200, 700, 500),
        isResizable: true,
        isStandardWindow: true,
      });

      // Defer while Quick Snap Overlay is open
      env.setFocusedWindow("w1");
      expect(controller.toggleQuickSnapOverlay()).toBe(true);
      controller.notifyWindowMembershipChanged();
      expect(env.scheduledTimers.size).toBe(1);
      env.flushTimers();
      // Still deferred and rescheduled because Quick Snap Overlay is open
      expect(env.snapFrames).toHaveLength(0);
      expect(env.scheduledTimers.size).toBe(1);

      // Dismiss Quick Snap Overlay -> next timer tick reflows w1 & w2 into Tiles 2 & 3 (reserving Tile 1 for Terminal!)
      controller.dismissQuickSnapOverlay();
      env.flushTimers();
      expect(env.windows.get("w-term")!.frame).toEqual(tiles[0]!.rect);
      expect(env.windows.get("w1")!.frame).toEqual(tiles[1]!.rect);
      expect(env.windows.get("w2")!.frame).toEqual(tiles[2]!.rect);

      // Subsequent membership check with same windows does not re-tile (baseline advanced)
      const countAfterReflow = env.snapFrames.length;
      controller.notifyWindowMembershipChanged();
      env.flushTimers();
      expect(env.snapFrames.length).toBe(countAfterReflow);

      // Workspace switch resets baseline without moving windows
      env.setActiveWorkspaceIndex(1);
      controller.onActiveWorkspaceChanged();
      expect(env.snapFrames.length).toBe(countAfterReflow);

      // Grid Editor open suppresses reflow, and closing resets baseline without moving windows
      controller.setGridEditorOpen(true);
      env.windows.set("w3", {
        id: "w3",
        appID: "Notes",
        title: "Notes",
        frame: makeRect(400, 100, 500, 400),
        isResizable: true,
        isStandardWindow: true,
      });
      controller.notifyWindowMembershipChanged();
      env.flushTimers();
      expect(env.snapFrames.length).toBe(countAfterReflow);
      controller.setGridEditorOpen(false);
      expect(env.snapFrames.length).toBe(countAfterReflow);

      // Closing a window triggers debounced reflow of remaining windows
      env.windows.delete("w3");
      controller.onWindowClosed("w3");
      env.flushTimers();
      expect(env.snapFrames.length).toBeGreaterThan(countAfterReflow);
    });
  });

  describe("v0.3.0 Brazilian Portuguese localizations", () => {
    it("translates all new v0.3.0 actions, settings, and toast messages", () => {
      expect(t("Focus Window", undefined, "pt-BR")).toBe("Focar Janela");
      expect(t("Focus Window Left", undefined, "pt-BR")).toBe("Focar Janela à Esquerda");
      expect(t("Focus Window Right", undefined, "pt-BR")).toBe("Focar Janela à Direita");
      expect(t("Focus Window Up", undefined, "pt-BR")).toBe("Focar Janela Acima");
      expect(t("Focus Window Down", undefined, "pt-BR")).toBe("Focar Janela Abaixo");
      expect(t("Unable to Focus Window", undefined, "pt-BR")).toBe(
        "Não foi possível focar a janela",
      );
      expect(t("Tile Windows with Dwindle", undefined, "pt-BR")).toBe(
        "Organizar Janelas com Dwindle",
      );
      expect(t("Tiled {count} of {total} Windows", { count: 2, total: 3 }, "pt-BR")).toBe(
        "2 de 3 Janelas Organizadas",
      );
      expect(t("Too Many Windows for Dwindle", undefined, "pt-BR")).toBe(
        "Janelas Demais para o Dwindle",
      );
      expect(t("Automatically Tile Windows", undefined, "pt-BR")).toBe(
        "Organizar Janelas Automaticamente",
      );
    });
  });
});
