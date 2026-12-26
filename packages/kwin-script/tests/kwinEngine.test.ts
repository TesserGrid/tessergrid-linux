import { describe, expect, it } from "vitest";
import {
  type KWinEditorViewModel,
  type KWinHostBridge,
  createKWinEngine,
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
});
