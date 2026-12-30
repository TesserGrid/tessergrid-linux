import { describe, expect, it, vi } from "vitest";
import {
  ALL_SHORTCUT_ACTIONS,
  CURRENT_WORKSPACE_SCHEMA_VERSION,
  TesserGridController,
  centeredRect,
  createDefaultAppSettings,
  createLogicalWorkspace,
  createMosaicLayout,
  createUniformLayout,
  createWindowRule,
  createWorkspaceState,
  defaultLinuxShortcuts,
  defaultTwoByFourLayout,
  displayKeyLabel,
  evaluateLinuxReleaseJson,
  focusAndStack,
  halfTarget,
  initialDefaultWorkspaceState,
  isAllowedLinuxDownloadURL,
  isAllowedLinuxReleasePageURL,
  isAutomaticUpdateCheckDue,
  matchingWindowRule,
  mergeImportedLayouts,
  moveShortcutForSpace,
  oneBasedTileIndexForQuickSnapKey,
  parseWorkspaceStateJson,
  pruneWorkspaceAssignments,
  quarterTarget,
  quickSnapKeyLabel,
  removeDuplicateShortcuts,
  serializeWorkspaceStateJson,
  setLocale,
  setSpaceMoveShortcut,
  starterPresets,
  t,
  tileTarget,
  uniqueLayoutName,
  unusedWorkspaceAssignmentCount,
  upsertLogicalWorkspace,
  upsertWindowRule,
  type CompositorAdapter,
  type DisplayInfo,
  type ManagedWindowInfo,
  type Rect,
  type WorkspaceInfo,
} from "../src/index.js";

function makeHarness(opts?: {
  displays?: DisplayInfo[];
  workspaces?: WorkspaceInfo[];
  windows?: ManagedWindowInfo[];
  activeWorkspaceId?: string;
}) {
  const displays: DisplayInfo[] = opts?.displays ?? [
    {
      id: "DP-1",
      name: "Studio Display",
      isPrimary: true,
      frame: { x: 0, y: 0, width: 1600, height: 1000 },
      workArea: { x: 0, y: 0, width: 1600, height: 1000 },
    },
  ];
  const workspaces: WorkspaceInfo[] = opts?.workspaces ?? [
    { id: "ws-0", index: 0, name: "Workspace 1", isCurrent: true },
    { id: "ws-1", index: 1, name: "Workspace 2", isCurrent: false },
  ];
  let activeWsId = opts?.activeWorkspaceId ?? workspaces[0]!.id;
  const frames = new Map<string, Rect>();
  const windowSpaces = new Map<string, string>();
  const windows: ManagedWindowInfo[] = opts?.windows ?? [
    {
      id: "win-1",
      appID: "org.gnome.Terminal",
      title: "Terminal",
      frame: { x: 100, y: 100, width: 600, height: 400 },
      isResizable: true,
    },
  ];
  for (const w of windows) {
    frames.set(w.id, w.frame);
    windowSpaces.set(w.id, activeWsId);
  }
  let focusedWindowId: string | null = windows[0]?.id ?? null;

  const toasts: Array<{ title: string; subtitle: string }> = [];
  const flashes: number[] = [];
  const overlays: Array<{ opacity: number; highlighted: unknown }> = [];
  const quickSnaps: Array<{ open: boolean }> = [];

  const adapter: CompositorAdapter = {
    getDisplays: () => displays,
    getActiveWorkspace: () =>
      workspaces.find((w) => w.id === activeWsId) ?? workspaces[0] ?? null,
    getWorkspaces: () =>
      workspaces.map((w) => ({ ...w, isCurrent: w.id === activeWsId })),
    getFocusedWindow: () => {
      const w = windows.find((x) => x.id === focusedWindowId);
      if (!w) return null;
      return { ...w, frame: frames.get(w.id) ?? w.frame };
    },
    getVisibleWindows: () =>
      windows
        .filter((w) => windowSpaces.get(w.id) === activeWsId)
        .map((w) => ({ ...w, frame: frames.get(w.id) ?? w.frame })),
    getWindowFrame: (id) => frames.get(id) ?? null,
    setWindowFrame: (id, rect) => {
      frames.set(id, rect);
      return true;
    },
    persistState: vi.fn(),
    showDragOverlay: (overlay) => {
      overlays.push({ opacity: overlay.overlayOpacity, highlighted: overlay.highlightedTarget });
    },
    hideOverlay: vi.fn(),
    showQuickSnapOverlay: () => {
      quickSnaps.push({ open: true });
    },
    hideQuickSnapOverlay: () => {
      quickSnaps.push({ open: false });
    },
    flashSnapFeedback: () => {
      flashes.push(1);
    },
    flashToast: (_display, title, subtitle) => {
      toasts.push({ title, subtitle });
    },
    switchToWorkspace: (spaceID) => {
      if (!workspaces.some((w) => w.id === spaceID)) return false;
      activeWsId = spaceID;
      return true;
    },
    moveWindowToWorkspace: (windowID, spaceID, follow) => {
      if (!workspaces.some((w) => w.id === spaceID)) return false;
      windowSpaces.set(windowID, spaceID);
      if (follow) activeWsId = spaceID;
      return true;
    },
    applyWorkspaceAppVisibility: vi.fn(),
  };

  return {
    adapter,
    frames,
    windowSpaces,
    toasts,
    flashes,
    overlays,
    quickSnaps,
    getActiveWsId: () => activeWsId,
    setFocusedWindowId: (id: string | null) => {
      focusedWindowId = id;
    },
  };
}

describe("macOS v0.2.2 parity — Geometry, Schema v4, Rules, and Controller", () => {
  it("computes Quick Snap keys, tile targets, halves, quarters, and centered rects", () => {
    const screen: Rect = { x: 0, y: 0, width: 1600, height: 1000 };
    const regular = createUniformLayout({
      name: "2x4",
      rows: 2,
      columns: 4,
      outerMargin: 10,
      cellGap: 10,
    });
    const mosaic = createMosaicLayout({
      name: "Focus + Stack",
      root: focusAndStack(),
      outerMargin: 10,
      cellGap: 10,
    });

    expect(quickSnapKeyLabel(0)).toBeNull();
    expect(quickSnapKeyLabel(1)).toBe("1");
    expect(quickSnapKeyLabel(10)).toBe("0");
    expect(quickSnapKeyLabel(11)).toBe("A");
    expect(quickSnapKeyLabel(36)).toBe("Z");
    expect(quickSnapKeyLabel(37)).toBeNull();

    expect(oneBasedTileIndexForQuickSnapKey("1")).toBe(1);
    expect(oneBasedTileIndexForQuickSnapKey("0")).toBe(10);
    expect(oneBasedTileIndexForQuickSnapKey("a")).toBe(11);
    expect(oneBasedTileIndexForQuickSnapKey("Z")).toBe(36);
    expect(oneBasedTileIndexForQuickSnapKey("?")).toBeNull();

    expect(tileTarget(0, regular, screen)).toBeNull();
    expect(tileTarget(1, regular, screen)).toEqual({
      kind: "regular",
      span: { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
    });
    expect(tileTarget(5, regular, screen)).toEqual({
      kind: "regular",
      span: { rowStart: 1, rowEnd: 1, colStart: 0, colEnd: 0 },
    });
    expect(tileTarget(9, regular, screen)).toBeNull();

    expect(halfTarget("left", regular, screen)).toEqual({
      kind: "regular",
      span: { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 },
    });
    expect(halfTarget("right", regular, screen)).toEqual({
      kind: "regular",
      span: { rowStart: 0, rowEnd: 1, colStart: 2, colEnd: 3 },
    });
    expect(quarterTarget("right", "down", regular, screen)).toEqual({
      kind: "regular",
      span: { rowStart: 1, rowEnd: 1, colStart: 2, colEnd: 3 },
    });

    const mosaicLeft = halfTarget("left", mosaic, screen);
    const mosaicRight = halfTarget("right", mosaic, screen);
    expect(mosaicLeft.kind).toBe("mosaic");
    expect(mosaicRight.kind).toBe("mosaic");
    if (mosaicLeft.kind === "mosaic" && mosaicRight.kind === "mosaic") {
      expect(mosaicLeft.leafIDs.length).toBe(1);
      expect(mosaicRight.leafIDs.length).toBe(2);
    }

    expect(centeredRect({ width: 800, height: 600 }, screen, 10)).toEqual({
      x: 400,
      y: 200,
      width: 800,
      height: 600,
    });
    expect(centeredRect({ width: 2400, height: 1400 }, screen, 10)).toEqual({
      x: 10,
      y: 10,
      width: 1580,
      height: 980,
    });
  });

  it("supports all 43 shortcut actions, numpad/function labels, and schema v4 migration seeding", () => {
    expect(ALL_SHORTCUT_ACTIONS.length).toBe(43);
    expect(displayKeyLabel("KP_0")).toBe("Num 0");
    expect(displayKeyLabel("KP_Enter")).toBe("Num Enter");
    expect(displayKeyLabel("F12")).toBe("F12");
    expect(displayKeyLabel("Home")).toBe("Home");

    const defaults = defaultLinuxShortcuts();
    expect(defaults.centerWindow?.key).toBe("c");
    expect(defaults.quickSnapOverlay?.key).toBe("space");
    expect(defaults.cyclePreviousLayout?.key).toBe("bracketleft");
    expect(defaults.snapLeftHalf).toBeUndefined();

    // Legacy v3 JSON missing new default shortcuts gets them seeded unless colliding
    const base = defaultTwoByFourLayout();
    const legacyJson = JSON.stringify({
      schemaVersion: 3,
      layouts: [base],
      logicalWorkspaces: [
        {
          name: "Custom",
          shortcut: {
            key: "c",
            modifiers: { control: false, alt: true, shift: false, super: true },
          },
        },
      ],
      defaultLayoutID: base.id,
      settings: {
        shortcuts: {
          moveLeft: defaults.moveLeft,
        },
      },
    });
    const migrated = parseWorkspaceStateJson(legacyJson);
    expect(migrated.schemaVersion).toBe(CURRENT_WORKSPACE_SCHEMA_VERSION);
    expect(migrated.settings.shortcuts.quickSnapOverlay).toEqual(defaults.quickSnapOverlay);
    expect(migrated.settings.shortcuts.cyclePreviousLayout).toEqual(defaults.cyclePreviousLayout);
    // Collided with logicalWorkspaces[0].shortcut (Super+Alt+C), so must NOT steal it
    expect(migrated.settings.shortcuts.centerWindow).toBeUndefined();
  });

  it("persists WindowRule, spaceMoveShortcuts, LogicalWorkspace.moveWindowShortcut, and merges imported defaults", () => {
    const base = defaultTwoByFourLayout();
    const focus = createMosaicLayout({ name: "Focus + Stack", root: focusAndStack() });
    let state = createWorkspaceState({ layouts: [base, focus], defaultLayoutID: base.id });

    const moveShortcut = {
      key: "2",
      modifiers: { control: false, alt: true, shift: true, super: false },
    };
    state = setSpaceMoveShortcut(state, "ws-1", moveShortcut);
    state = setSpaceMoveShortcut(state, "ws-stale", moveShortcut);
    expect(moveShortcutForSpace(state, "ws-1")).toEqual(moveShortcut);
    expect(unusedWorkspaceAssignmentCount(state, new Set(["ws-1"]))).toBe(1);

    const pruned = pruneWorkspaceAssignments(state, new Set(["ws-1"]));
    expect(pruned.removed).toBe(1);
    state = pruned.state;
    expect(moveShortcutForSpace(state, "ws-stale")).toBeNull();

    const ws = createLogicalWorkspace({
      name: "Work",
      moveWindowShortcut: {
        key: "w",
        modifiers: { control: false, alt: true, shift: true, super: false },
      },
    });
    state = upsertLogicalWorkspace(state, ws);
    state = removeDuplicateShortcuts(
      state,
      moveShortcut,
      { spaceMoveID: "ws-1" },
    );

    const general = createWindowRule({
      appIdentifier: "  org.gnome.Terminal  ",
      tileIndex: 0,
      layoutID: focus.id,
    });
    const specific = createWindowRule({
      appIdentifier: "org.gnome.Terminal",
      windowTitleContains: "Logs",
      tileIndex: 99,
      layoutID: focus.id,
    });
    const disabled = createWindowRule({
      appIdentifier: "firefox",
      tileIndex: 2,
      isEnabled: false,
    });
    expect(general.tileIndex).toBe(1);
    expect(specific.tileIndex).toBe(36);

    state = upsertWindowRule(state, general);
    state = upsertWindowRule(state, specific);
    state = upsertWindowRule(state, disabled);

    expect(matchingWindowRule(state, "ORG.GNOME.TERMINAL.desktop", "Server logs")?.id).toBe(
      specific.id,
    );
    expect(matchingWindowRule(state, "org.gnome.Terminal", "Editor")?.id).toBe(general.id);
    expect(matchingWindowRule(state, "firefox", "Home")).toBeNull();

    const reloaded = parseWorkspaceStateJson(serializeWorkspaceStateJson(state));
    expect(reloaded.windowRules.length).toBe(3);
    expect(reloaded.logicalWorkspaces[0]?.moveWindowShortcut?.key).toBe("w");
    expect(reloaded.spaceMoveShortcuts["ws-1"]).toEqual(moveShortcut);

    // mergeImportedLayouts deduplicates built-in defaults across installations
    const machineB = initialDefaultWorkspaceState();
    const initialCount = machineB.layouts.length;
    const custom = createUniformLayout({ name: "Studio 3 × 3", rows: 3, columns: 3, isDefault: false });
    const merged = mergeImportedLayouts(machineB, [...starterPresets(), custom]);
    expect(merged.state.layouts.length).toBe(initialCount + 1);
    expect(uniqueLayoutName(merged.state, "Studio 3 × 3")).toBe("Studio 3 × 3 2");
  });

  it("handles Swap, Auto-Tile All, Center, Halves/Quarters, Quick Snap, Move to Desktop, Rules, Pause, Edge Snap & Unsnap", () => {
    const win1: ManagedWindowInfo = {
      id: "w1",
      appID: "org.gnome.Terminal",
      title: "Terminal",
      frame: { x: 8, y: 8, width: 388, height: 488 },
      isResizable: true,
    };
    const win2: ManagedWindowInfo = {
      id: "w2",
      appID: "firefox",
      title: "Browser",
      frame: { x: 404, y: 8, width: 388, height: 488 },
      isResizable: true,
    };
    const harness = makeHarness({ windows: [win1, win2] });
    const baseState = initialDefaultWorkspaceState();
    const controller = new TesserGridController(
      {
        ...baseState,
        settings: createDefaultAppSettings({
          dragTrigger: "shift",
          enableEdgeSnapping: true,
          restoreSizeOnUnsnap: true,
        }),
      },
      harness.adapter,
    );

    // Auto-tile all open windows
    const tiled = controller.tileAllOpenWindows(true);
    expect(tiled).toBe(2);
    const w1Tile1 = harness.frames.get("w1")!;
    const w2Tile2 = harness.frames.get("w2")!;
    expect(w1Tile1.x).toBeLessThan(w2Tile2.x);

    // Swap right swaps w1 and w2
    expect(controller.swapFrontWindow("right", true)).toBe(true);
    expect(harness.frames.get("w1")).toEqual(w2Tile2);
    expect(harness.frames.get("w2")).toEqual(w1Tile1);

    // Center window
    expect(controller.centerFrontWindow(true)).toBe(true);
    expect(harness.frames.get("w1")!.x).toBeGreaterThan(w1Tile1.x);

    // Quick Snap Overlay open & commit
    expect(controller.toggleQuickSnapOverlay()).toBe(true);
    expect(controller.isQuickSnapOverlayOpen).toBe(true);
    expect(
      controller.commitQuickSnapTarget({
        kind: "regular",
        span: { rowStart: 0, rowEnd: 0, colStart: 0, colEnd: 0 },
      }),
    ).toBe(true);
    expect(controller.isQuickSnapOverlayOpen).toBe(false);

    // Move to adjacent Desktop (ws-0 -> ws-1)
    expect(controller.moveFrontWindowToAdjacentDesktop(1, true)).toBe(true);
    expect(harness.windowSpaces.get("w1")).toBe("ws-1");
    expect(harness.getActiveWsId()).toBe("ws-1");

    // Per-app auto-snap rule snaps a newly created window once
    controller.createWindowRule({
      appIdentifier: "code",
      tileIndex: 2,
    });
    const newCodeWin: ManagedWindowInfo = {
      id: "w3",
      appID: "code",
      title: "TesserGrid",
      frame: { x: 50, y: 50, width: 700, height: 500 },
      isResizable: true,
    };
    harness.frames.set("w3", newCodeWin.frame);
    expect(controller.applyMatchingRuleToWindow(newCodeWin)).toBe(true);
    // Second call for same window ID is ignored (does not fight manual moves)
    expect(controller.applyMatchingRuleToWindow(newCodeWin)).toBe(false);

    // Drag-to-edge snapping (left edge -> left half) & restore size on unsnap
    const noMods = { super: false, shift: false, alt: false, control: false };
    expect(controller.beginMoveDrag(newCodeWin, 1000)).toBe(true);
    controller.updateMoveDrag({ x: 2, y: 300 }, noMods, 1050);
    expect(controller.endMoveDrag(noMods, { x: 2, y: 300 })).toBe(true);
    const snappedLeftHalf = harness.frames.get("w3")!;
    expect(snappedLeftHalf.width).toBeGreaterThan(750);

    // Drag away without trigger -> restores pre-snap 700x500 size
    expect(controller.beginMoveDrag(newCodeWin, 2000)).toBe(true);
    controller.updateMoveDrag({ x: 500, y: 500 }, noMods, 2050);
    expect(controller.endMoveDrag(noMods, { x: 500, y: 500 })).toBe(false);
    expect(harness.frames.get("w3")!.width).toBe(700);
    expect(harness.frames.get("w3")!.height).toBe(500);

    // Pause blocks shortcuts except togglePause
    expect(controller.togglePause(true)).toBe(true);
    expect(controller.isPaused).toBe(true);
    expect(controller.snapFrontWindowHalf("left", true)).toBe(false);
    controller.handleShortcutAction("togglePause");
    expect(controller.isPaused).toBe(false);
  });

  it("hardens update URLs against path traversal, checks 24h auto-update cadence, and localizes pt-BR", () => {
    expect(
      isAllowedLinuxDownloadURL(
        "https://github.com/TesserGrid/tessergrid-linux/releases/download/v0.2.2/a.zip",
      ),
    ).toBe(true);
    expect(
      isAllowedLinuxDownloadURL(
        "https://github.com/TesserGrid/tessergrid-linux/releases/download/../evil/a.zip",
      ),
    ).toBe(false);
    expect(
      isAllowedLinuxReleasePageURL("https://github.com/TesserGrid/tessergrid-linux/releases/tag/v0.2.2"),
    ).toBe(true);
    expect(
      isAllowedLinuxReleasePageURL("https://evil.example/TesserGrid/tessergrid-linux/releases"),
    ).toBe(false);

    const evaluated = evaluateLinuxReleaseJson(
      JSON.stringify({
        tag_name: "v0.3.0",
        html_url: "https://evil.example/phish",
        assets: [],
      }),
      "0.2.2",
      "gnome",
    );
    expect(evaluated.kind).toBe("available");
    if (evaluated.kind === "available") {
      expect(evaluated.release.releaseURL).toBe(
        "https://github.com/TesserGrid/tessergrid-linux/releases",
      );
    }

    const now = 1_700_000_000_000;
    expect(isAutomaticUpdateCheckDue(null, now)).toBe(true);
    expect(isAutomaticUpdateCheckDue(now - 3600_000, now)).toBe(false);
    expect(isAutomaticUpdateCheckDue(now - 24 * 3600_000 - 1, now)).toBe(true);

    setLocale("pt-BR");
    expect(t("Quick Snap Overlay")).toBe("Sobreposição de Encaixe Rápido");
    expect(t("Tiled {count} Windows", { count: 4 })).toBe("4 Janelas Organizadas");
    setLocale("en");
    expect(t("Quick Snap Overlay")).toBe("Quick Snap Overlay");
  });
});
