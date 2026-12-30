import { describe, expect, it } from "vitest";
import {
  type KWinEditorViewModel,
  type KWinHostBridge,
  type KWinOverlayViewModel,
  createKWinEngine,
  getKWinShortcutSpecs,
  getKWinWorkspaceShortcutSpecs,
} from "../src/kwinEngine.js";

describe("KWinEngine (v0.1.6 parity)", () => {
  it("applies sweepModifier KConfig override and drives GridEditorSession undo/redo, forking, and confirmations", () => {
    let lastEditor: KWinEditorViewModel | null = null;
    let savedJson = "";
    const host: KWinHostBridge = {
      getDisplays: () => [
        {
          id: "screen-0",
          name: "DP-1",
          isPrimary: true,
          frame: { x: 0, y: 0, width: 1600, height: 900 },
          workArea: { x: 0, y: 0, width: 1600, height: 900 },
        },
      ],
      getActiveWorkspace: () => ({ id: "desktop-1", index: 0, name: "Desktop 1", isCurrent: true }),
      getFocusedWindow: () => null,
      getWindowFrame: () => null,
      setWindowFrame: () => true,
      saveWorkspaceStateJson: (json) => {
        savedJson = json;
      },
      onOverlayChanged: () => {},
      onToast: () => {},
      onEditorChanged: (model) => {
        lastEditor = model;
      },
    };

    const engine = createKWinEngine("", host);
    engine.applyKConfigOverrides({
      dragTrigger: "super",
      sweepModifier: "control",
      lockGridLayout: true,
    });
    expect(engine.getState().settings.dragTrigger).toBe("super");
    expect(engine.getState().settings.sweepModifier).toBe("control");
    expect(engine.getState().settings.lockGridLayout).toBe(true);

    // Open interactive Grid Editor
    engine.handleShortcut("toggleGridEditor");
    expect(lastEditor).not.toBeNull();
    expect(lastEditor!.defaultLayouts.length).toBeGreaterThan(0);
    expect(lastEditor!.customLayouts).toHaveLength(0);
    expect(lastEditor!.canUndo).toBe(false);

    // Edit Default layout -> dirty & will fork on save
    engine.editorAddTrack("column");
    engine.editorAdjustMargin(4);
    expect(lastEditor!.canUndo).toBe(true);
    expect(lastEditor!.hasUnsavedChanges).toBe(true);
    expect(lastEditor!.willForkDefaultOnSave).toBe(true);

    // Undo / Redo works
    engine.editorUndo();
    expect(lastEditor!.layout.outerMargin).toBe(8);
    expect(lastEditor!.canRedo).toBe(true);
    engine.editorRedo();
    expect(lastEditor!.layout.outerMargin).toBe(12);

    // Request close while dirty prompts instead of closing silently
    engine.editorRequestClose();
    expect(lastEditor).not.toBeNull();
    expect(lastEditor!.pendingUnsaved).not.toBeNull();

    // Confirm Save & Close forks a Custom grid and persists
    engine.editorConfirmPendingAction(true);
    expect(lastEditor).toBeNull();
    expect(savedJson.length).toBeGreaterThan(0);
    const customLayouts = engine.getState().layouts.filter((l) => !l.isDefault);
    expect(customLayouts).toHaveLength(1);
    expect(customLayouts[0]!.name).toBe("2 × 4 Default Custom");

    // Re-open editor and verify HUD flip, inline rename, Tab+Arrow nudging, and Shift drag readout/ticks
    engine.handleShortcut("toggleGridEditor");
    expect(lastEditor).not.toBeNull();
    expect(lastEditor!.hudAtTop).toBe(false);
    engine.editorToggleHudPosition();
    expect(lastEditor!.hudAtTop).toBe(true);

    engine.editorCycleFocusedDivider(1);
    expect(lastEditor!.dividers.some((d) => d.isFocused)).toBe(true);
    const firstColDiv = lastEditor!.dividers.find((d) => d.axis === "column")!;
    engine.editorDragDivider(firstColDiv, 350, 200, true);
    expect(lastEditor!.activeReadout?.text).toContain("5% SNAP");
    expect(lastEditor!.snapRulerTicks.length).toBe(19);
    expect(lastEditor!.tiles.some((t) => t.isAdjacent)).toBe(true);
    engine.editorEndDividerDrag();
    expect(lastEditor!.activeReadout).toBeNull();
    expect(lastEditor!.snapRulerTicks).toHaveLength(0);
  });

  it("exposes all 43 KWin shortcut specs, falls back on corrupt JSON, and drives drag overlay + mosaic editor VMs", () => {
    const specs = getKWinShortcutSpecs();
    expect(specs).toHaveLength(43);
    expect(specs.every((s) => s.id.startsWith("tessergrid_") && s.title.startsWith("TesserGrid: "))).toBe(true);
    expect(specs.find((s) => s.action === "quickSnapOverlay")?.defaultKey).toBe("Alt+Meta+Space");
    expect(specs.find((s) => s.action === "centerWindow")?.defaultKey).toBe("Alt+Meta+C");
    expect(specs.find((s) => s.action === "cyclePreviousLayout")?.defaultKey).toBe("Alt+Meta+[");
    for (const unbound of ["focusLeft", "focusRight", "focusUp", "focusDown", "tileDwindle"] as const) {
      expect(specs.find((s) => s.action === unbound)?.defaultKey).toBe("");
    }

    let lastOverlay: KWinOverlayViewModel | null = null;
    let lastEditor: KWinEditorViewModel | null = null;
    const winFrames = new Map([["w1", { x: 100, y: 100, width: 500, height: 400 }]]);

    const host: KWinHostBridge = {
      getDisplays: () => [
        {
          id: "screen-0",
          name: "DP-1",
          isPrimary: true,
          frame: { x: 0, y: 0, width: 1600, height: 800 },
          workArea: { x: 0, y: 0, width: 1600, height: 800 },
        },
      ],
      getActiveWorkspace: () => ({ id: "desktop-1", index: 0, name: "Desktop 1", isCurrent: true }),
      getFocusedWindow: () => ({
        id: "w1",
        appID: "konsole",
        title: "Konsole",
        frame: winFrames.get("w1")!,
      }),
      getWindowFrame: (id) => winFrames.get(id) ?? null,
      setWindowFrame: (id, frame) => {
        winFrames.set(id, frame);
        return true;
      },
      saveWorkspaceStateJson: () => {},
      onOverlayChanged: (model) => {
        lastOverlay = model;
      },
      onToast: () => {},
      onEditorChanged: (model) => {
        lastEditor = model;
      },
    };

    // Corrupt initial JSON safely falls back to defaults
    const engine = createKWinEngine("{corrupt json", host);
    expect(engine.getState().layouts.length).toBeGreaterThan(0);

    // Drag-to-snap overlay VM
    expect(engine.beginMoveDrag(host.getFocusedWindow()!)).toBe(true);
    engine.updateMoveDrag(200, 200, { super: false, shift: true, alt: false, control: false });
    expect(lastOverlay).not.toBeNull();
    expect(lastOverlay!.isFlashMode).toBe(false);
    expect(lastOverlay!.activeZone?.title).toBe("Row 1 · Col 1");
    expect(engine.endMoveDrag({ super: false, shift: true, alt: false, control: false })).toBe(true);
    expect(lastOverlay).toBeNull();

    // Shortcut flash feedback VM
    engine.handleShortcut("snapFullGrid");
    expect(lastOverlay).not.toBeNull();
    expect(lastOverlay!.isFlashMode).toBe(true);

    // Mosaic editor VM: convert to mosaic, drag mosaic divider with snap readout, split & remove tile
    engine.handleShortcut("toggleGridEditor");
    expect(lastEditor).not.toBeNull();
    engine.editorConvertToMosaic();
    expect(lastEditor!.isMosaic).toBe(true);
    expect(lastEditor!.dividers.length).toBeGreaterThan(0);
    const mosaicDiv = lastEditor!.dividers[0]!;
    engine.editorDragDivider(mosaicDiv, 420, 300, true);
    expect(lastEditor!.activeReadout?.text).toContain("5% SNAP");
    engine.editorEndDividerDrag();
    expect(lastEditor!.activeReadout).toBeNull();
  });

  it("supports v0.2.0 Hybrid App Workspaces, custom Desktop names, and workspace shortcut specs", () => {
    const wsSpecs = getKWinWorkspaceShortcutSpecs(8);
    expect(wsSpecs.filter((s) => s.kind === "workspace")).toHaveLength(8);
    expect(wsSpecs.filter((s) => s.kind === "workspaceMove")).toHaveLength(8);
    expect(wsSpecs.filter((s) => s.kind === "clearWorkspace")).toHaveLength(1);
    expect(wsSpecs.filter((s) => s.kind === "desktop")).toHaveLength(8);
    expect(wsSpecs.filter((s) => s.kind === "desktopMove")).toHaveLength(8);

    let lastEditor: KWinEditorViewModel | null = null;
    const switchedDesktops: string[] = [];
    const visibilityLog: string[][] = [];
    const desktops = [
      { id: "desktop-1", index: 0, name: "Desktop 1", isCurrent: true },
      { id: "desktop-2", index: 1, name: "Desktop 2", isCurrent: false },
    ];
    let activeIdx = 0;

    const host: KWinHostBridge = {
      getDisplays: () => [
        {
          id: "screen-0",
          name: "DP-1",
          isPrimary: true,
          frame: { x: 0, y: 0, width: 1600, height: 900 },
          workArea: { x: 0, y: 0, width: 1600, height: 900 },
        },
      ],
      getActiveWorkspace: () => desktops[activeIdx]!,
      getWorkspaces: () => desktops,
      getFocusedWindow: () => null,
      getWindowFrame: () => null,
      setWindowFrame: () => true,
      switchToWorkspace: (spaceID) => {
        switchedDesktops.push(spaceID);
        const idx = desktops.findIndex((d) => d.id === spaceID);
        if (idx < 0) return false;
        activeIdx = idx;
        return true;
      },
      applyWorkspaceAppVisibility: (assigned) => {
        visibilityLog.push(Array.from(assigned));
      },
      saveWorkspaceStateJson: () => {},
      onOverlayChanged: () => {},
      onToast: () => {},
      onEditorChanged: (model) => {
        lastEditor = model;
      },
    };

    const engine = createKWinEngine("", host);
    engine.applyKConfigOverrides({
      showWorkspaceNameInMenuBar: true,
      spaceNamesJson: JSON.stringify({ "desktop-1": "Coding", "desktop-2": "Design" }),
      logicalWorkspacesJson: JSON.stringify([
        {
          name: "Work",
          symbolName: "briefcase.fill",
          assignedAppIdentifiers: ["code", "konsole"],
          hideOtherApps: true,
        },
      ]),
    });

    expect(engine.getState().settings.showWorkspaceNameInMenuBar).toBe(true);
    expect(engine.getMenuBarWorkspaceLabel()).toBe("Coding");

    // Grid Editor HUD displays custom desktop name
    engine.handleShortcut("toggleGridEditor");
    expect(lastEditor?.workspaceLabel).toBe("Coding");
    engine.editorClose();

    // Activate App Workspace by index -> updates indicator and calls visibility bridge
    expect(engine.activateLogicalWorkspaceByIndex(0, true)).toBe(true);
    expect(engine.getMenuBarWorkspaceLabel()).toBe("Work");
    expect(visibilityLog).toEqual([["code", "konsole"]]);

    // Switch Desktop by index -> clears active App Workspace and switches desktop
    expect(engine.switchToDesktopByIndex(1, true)).toBe(true);
    expect(switchedDesktops).toEqual(["desktop-2"]);
    expect(engine.getMenuBarWorkspaceLabel()).toBe("Design");

    // Empty JSON strings in KConfig clear custom desktop names and App Workspaces
    engine.applyKConfigOverrides({
      spaceNamesJson: "",
      logicalWorkspacesJson: "",
    });
    expect(engine.getState().spaceNames).toEqual({});
    expect(engine.getState().logicalWorkspaces).toEqual([]);
  });

  it("supports v0.3.0 directional focus, Dwindle tiling, and automaticTiling KConfig override", async () => {
    const frames = new Map([
      ["w1", { x: 0, y: 0, width: 780, height: 880 }],
      ["w2", { x: 800, y: 0, width: 780, height: 880 }],
    ]);
    let focusedID = "w1";
    const focusedCalls: string[] = [];
    const toasts: Array<{ title: string; subtitle: string }> = [];

    const host: KWinHostBridge = {
      getDisplays: () => [
        {
          id: "screen-0",
          name: "DP-1",
          isPrimary: true,
          frame: { x: 0, y: 0, width: 1600, height: 900 },
          workArea: { x: 0, y: 0, width: 1600, height: 900 },
        },
      ],
      getActiveWorkspace: () => ({ id: "desktop-1", index: 0, name: "Desktop 1", isCurrent: true }),
      getFocusedWindow: () => ({
        id: focusedID,
        appID: "konsole",
        title: focusedID,
        frame: frames.get(focusedID)!,
        isResizable: true,
        isStandardWindow: true,
      }),
      getVisibleWindows: () =>
        Array.from(frames.entries()).map(([id, frame]) => ({
          id,
          appID: "konsole",
          title: id,
          frame,
          isResizable: true,
          isStandardWindow: true,
        })),
      focusWindow: (id) => {
        focusedCalls.push(id);
        focusedID = id;
        return true;
      },
      getWindowFrame: (id) => frames.get(id) ?? null,
      setWindowFrame: (id, frame) => {
        frames.set(id, frame);
        return true;
      },
      saveWorkspaceStateJson: () => {},
      onOverlayChanged: () => {},
      onToast: (_d, title, subtitle) => toasts.push({ title, subtitle }),
      onEditorChanged: () => {},
    };

    const engine = createKWinEngine("", host);
    expect(engine.getState().settings.automaticTiling).toBe(false);
    engine.applyKConfigOverrides({ automaticTiling: true });
    expect(engine.getState().settings.automaticTiling).toBe(true);

    expect(await engine.focusNeighbor("right", true)).toBe("focused");
    expect(focusedCalls).toEqual(["w2"]);
    expect(focusedID).toBe("w2");

    expect(engine.tileWindowsWithDwindle(true)).toBe(2);
    expect(toasts.at(-1)?.subtitle).toBe("Dwindle");
    engine.dispose();
  });
});
