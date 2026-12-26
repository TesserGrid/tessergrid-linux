import { describe, expect, it } from "vitest";
import {
  ALL_NEW_LAYOUT_TEMPLATES,
  type DisplayInfo,
  GridEditorSession,
  type GridLayout,
  createMosaicLayout,
  createUniformLayout,
  defaultTwoByFourLayout,
  editorDividersEqual,
  focusAndStack,
  getLeafIDs,
  getRowCount,
  getTileCount,
  isMosaicLayout,
  newLayoutTemplateDisplayName,
  resolveMosaicDividers,
  starterPresets,
} from "../src/index.js";

const DISPLAYS: DisplayInfo[] = [
  {
    id: "DP-1",
    name: "LG UltraFine",
    isPrimary: true,
    frame: { x: 0, y: 0, width: 1000, height: 800 },
    workArea: { x: 0, y: 0, width: 1000, height: 800 },
  },
  {
    id: "DP-2",
    name: "LG UltraFine",
    isPrimary: false,
    frame: { x: 1000, y: 0, width: 1000, height: 800 },
    workArea: { x: 1000, y: 0, width: 1000, height: 800 },
  },
];

function createSession(options?: {
  allLayouts?: GridLayout[];
  initialLayout?: GridLayout;
  canDelete?: boolean;
}) {
  const starter = options?.initialLayout ?? defaultTwoByFourLayout();
  const custom = createUniformLayout({ name: "My Grid", rows: 2, columns: 2, isDefault: false });
  const allLayouts = options?.allLayouts ?? [starter, custom];

  const selectedDisplays: DisplayInfo[] = [];
  const savedAndApplied: GridLayout[] = [];
  const savedOnly: GridLayout[] = [];
  const createdLayouts: GridLayout[] = [];
  const deletedIDs: string[] = [];
  let cancelCount = 0;
  let resetCount = 0;

  const session = new GridEditorSession({
    displays: DISPLAYS,
    targetDisplay: DISPLAYS[0]!,
    workspaceLabel: "Workspace 1",
    allLayouts,
    initialLayout: starter,
    callbacks: {
      onSelectDisplay: (d) => selectedDisplays.push(d),
      onSaveAndApply: (l) => savedAndApplied.push(l),
      onSaveLayoutOnly: (l) => savedOnly.push(l),
      onCreateLayout: (l) => createdLayouts.push(l),
      onDeleteLayout: (id) => {
        if (options?.canDelete === false) return false;
        deletedIDs.push(id);
        return true;
      },
      onResetAllLayouts: () => {
        resetCount += 1;
        return starterPresets();
      },
      onCancel: () => {
        cancelCount += 1;
      },
    },
  });

  return {
    session,
    starter,
    custom,
    selectedDisplays,
    savedAndApplied,
    savedOnly,
    createdLayouts,
    deletedIDs,
    getCancelCount: () => cancelCount,
    getResetCount: () => resetCount,
  };
}

describe("Pass 2: GridEditorSession Deep State Machine", () => {
  it("enforces 50-step Undo/Redo depth cap across 60 discrete edits", () => {
    const { session } = createSession();
    // Alternate gap values across 60 distinct steps
    for (let i = 1; i <= 60; i += 1) {
      expect(session.setWindowGap(i % 49, false)).toBe(true);
    }
    expect(session.undoStack).toHaveLength(GridEditorSession.MAX_UNDO_DEPTH);
    expect(session.canUndo).toBe(true);
    expect(session.canRedo).toBe(false);

    let undoSteps = 0;
    while (session.undo()) undoSteps += 1;
    expect(undoSteps).toBe(50);
    expect(session.canUndo).toBe(false);
    expect(session.redoStack).toHaveLength(50);

    let redoSteps = 0;
    while (session.redo()) redoSteps += 1;
    expect(redoSteps).toBe(50);
    expect(session.canRedo).toBe(false);
    expect(session.undoStack).toHaveLength(50);
    expect(session.draftLayout.cellGap).toBe(60 % 49);
  });

  it("coalesces continuous edits across divider drag, gap/margin sliders, and rename, including mid-edit undo and no-op commit", () => {
    const { session } = createSession();
    const screen = { x: 0, y: 0, width: 1000, height: 800 };

    // Continuous gap slider
    expect(session.setWindowGap(12, true)).toBe(true);
    expect(session.setWindowGap(20, true)).toBe(true);
    expect(session.setWindowGap(20, true)).toBe(false); // unchanged
    expect(session.setWindowGap(Number.NaN, true)).toBe(false);
    // Mid-edit undo reverts pending continuous edit immediately!
    expect(session.canUndo).toBe(true);
    expect(session.undo()).toBe(true);
    expect(session.draftLayout.cellGap).toBe(8);
    expect(session.redo()).toBe(true);
    expect(session.draftLayout.cellGap).toBe(20);

    // Continuous margin slider returning to original value pushes 0 undo entries on endContinuousEdit
    const undoBefore = session.undoStack.length;
    expect(session.setOuterMargin(24, true)).toBe(true);
    expect(session.setOuterMargin(8, true)).toBe(true);
    expect(session.setOuterMargin(Number.NaN, false)).toBe(false);
    session.endContinuousEdit();
    expect(session.undoStack).toHaveLength(undoBefore);

    // Continuous rename coalesces multiple keystrokes into 1 undo step, auto-committed by discrete edit
    expect(session.setName("A", true)).toBe(true);
    expect(session.setName("AB", true)).toBe(true);
    expect(session.setName("ABC", true)).toBe(true);
    expect(session.setName("ABC", true)).toBe(false);
    expect(session.addTrack("row")).toBe(true); // auto-commits rename then pushes addTrack
    expect(session.undoStack).toHaveLength(undoBefore + 2);
    expect(session.undo()).toBe(true);
    expect(getRowCount(session.draftLayout)).toBe(2);
    expect(session.draftLayout.name).toBe("ABC");
    expect(session.undo()).toBe(true);
    expect(session.draftLayout.name).toBe("2 × 4 Default");

    // Continuous divider drag coalescing
    const beforeDrag = session.undoStack.length;
    expect(session.dragDivider("column", 0, 200, screen)).toBe(true);
    expect(session.dragDivider("column", 0, 260, screen)).toBe(true);
    expect(session.isDraggingAnyDivider).toBe(true);
    session.endDividerDrag();
    expect(session.isDraggingAnyDivider).toBe(false);
    expect(session.undoStack).toHaveLength(beforeDrag + 1);
  });

  it("handles Default -> Custom forking with duplicate-name collision suffixing and empty-name sanitization", () => {
    const { session, starter, savedAndApplied } = createSession();

    // First fork -> "2 × 4 Default Custom"
    session.adjustWindowGap(2);
    const fork1 = session.saveAndClose();
    expect(fork1.name).toBe("2 × 4 Default Custom");
    expect(fork1.isDefault).toBe(false);

    // Second fork of same default -> "2 × 4 Default Custom 2"
    session.selectPreset(starter.id);
    session.adjustWindowGap(4);
    const fork2 = session.saveAndClose();
    expect(fork2.name).toBe("2 × 4 Default Custom 2");
    expect(fork2.id).not.toBe(fork1.id);

    // Third fork -> "2 × 4 Default Custom 3"
    session.selectPreset(starter.id);
    session.adjustWindowGap(6);
    const fork3 = session.saveAndClose();
    expect(fork3.name).toBe("2 × 4 Default Custom 3");

    // Blank/whitespace name falls back to "Custom Grid" or "Custom Mosaic"
    session.selectPreset(starter.id);
    session.setName("   ");
    const blankRegular = session.saveAndClose();
    expect(blankRegular.name).toBe("Custom Grid");

    session.selectPreset(starter.id);
    session.convertToDynamicMosaic();
    session.setName("   ");
    const blankMosaic = session.saveAndClose();
    expect(blankMosaic.name).toBe("Custom Mosaic");
    expect(savedAndApplied).toHaveLength(5);

    // Duplicate & template creation collision suffixing
    const dup1 = session.duplicateCurrentPreset();
    expect(dup1.name).toBe("Custom Mosaic Copy");
    const dup2 = session.duplicateCurrentPreset();
    expect(dup2.name).toBe("Custom Mosaic Copy Copy");

    for (const tmpl of ALL_NEW_LAYOUT_TEMPLATES) {
      expect(newLayoutTemplateDisplayName(tmpl).length).toBeGreaterThan(0);
      const created = session.createNewPreset(tmpl);
      expect(created.isDefault).toBe(false);
    }
    // Existing "Custom Grid" (blank fallback) + loop's "Custom Grid 2" -> next gets "Custom Grid 3"
    const thirdCustomGrid = session.createNewPreset("regularTwoByFour");
    expect(thirdCustomGrid.name).toBe("Custom Grid 3");
  });

  it("exercises all 4 PendingUnsavedAction paths for Save, Discard, and Cancel plus summaries", () => {
    const env = createSession();
    const { session, custom, selectedDisplays, savedOnly, savedAndApplied, createdLayouts } = env;

    // 1. selectPreset: Cancel -> Discard -> Save
    session.adjustWindowGap(4);
    session.requestSelectPreset(custom.id);
    expect(session.pendingUnsavedAction).toEqual({ kind: "selectPreset", layoutID: custom.id });
    const presetSummary = session.pendingActionSummary(session.pendingUnsavedAction!);
    expect(presetSummary.saveButtonTitle).toBe("Save & Switch");
    expect(presetSummary.message).toContain("My Grid");
    session.cancelPendingAction();
    expect(session.pendingUnsavedAction).toBeNull();
    expect(session.draftLayout.id).toBe(env.starter.id);

    session.requestSelectPreset(custom.id);
    session.confirmPendingAction(false); // Discard & Switch
    expect(session.draftLayout.id).toBe(custom.id);
    expect(savedOnly).toHaveLength(0);

    session.adjustOuterMargin(6);
    session.requestSelectPreset(env.starter.id);
    session.confirmPendingAction(true); // Save & Switch
    expect(savedOnly).toHaveLength(1);
    expect(session.draftLayout.id).toBe(env.starter.id);

    // 2. selectDisplay: Cancel -> Discard -> Save (with disambiguated monitor name)
    session.adjustWindowGap(4);
    session.requestSelectDisplay(DISPLAYS[1]!);
    expect(session.pendingUnsavedAction).toEqual({ kind: "selectDisplay", display: DISPLAYS[1]! });
    const dispSummary = session.pendingActionSummary(session.pendingUnsavedAction!);
    expect(dispSummary.message).toContain("LG UltraFine (2)");
    session.cancelPendingAction();
    expect(selectedDisplays).toHaveLength(0);

    session.requestSelectDisplay(DISPLAYS[1]!);
    session.confirmPendingAction(false);
    expect(selectedDisplays).toHaveLength(1);

    session.adjustWindowGap(4);
    session.requestSelectDisplay(DISPLAYS[1]!);
    session.confirmPendingAction(true);
    expect(savedOnly).toHaveLength(2);
    expect(selectedDisplays).toHaveLength(2);

    // 3. createNewPreset: Cancel -> Discard -> Save
    session.adjustWindowGap(4);
    session.requestCreateNewPreset("mosaicSingleTile");
    expect(session.pendingUnsavedAction).toEqual({
      kind: "createNewPreset",
      template: "mosaicSingleTile",
    });
    const createSummary = session.pendingActionSummary(session.pendingUnsavedAction!);
    expect(createSummary.saveButtonTitle).toBe("Save & Create");
    expect(createSummary.message).toContain("Blank Single Tile");
    session.cancelPendingAction();
    expect(createdLayouts).toHaveLength(0);

    session.requestCreateNewPreset("mosaicSingleTile");
    session.confirmPendingAction(false);
    expect(createdLayouts).toHaveLength(1);
    expect(isMosaicLayout(session.draftLayout)).toBe(true);

    session.setName("   "); // tests fallback "Unsaved Grid Changes" title in summary
    session.requestCreateNewPreset("mosaicDashboard");
    expect(session.pendingActionSummary(session.pendingUnsavedAction!).title).toBe(
      "Unsaved Grid Changes",
    );
    session.confirmPendingAction(true);
    expect(savedOnly).toHaveLength(3);
    expect(createdLayouts).toHaveLength(2);

    // 4. cancelEditor: Cancel -> Discard -> Save
    session.adjustWindowGap(4);
    session.requestCancel();
    expect(session.pendingUnsavedAction).toEqual({ kind: "cancelEditor" });
    expect(session.pendingActionSummary(session.pendingUnsavedAction!).saveButtonTitle).toBe(
      "Save & Close",
    );
    session.cancelPendingAction();
    expect(env.getCancelCount()).toBe(0);

    session.requestCancel();
    session.confirmPendingAction(false);
    expect(env.getCancelCount()).toBe(1);

    session.requestCancel();
    session.confirmPendingAction(true);
    expect(savedAndApplied).toHaveLength(1);

    // Clean requests execute immediately without setting pendingUnsavedAction
    session.requestSelectDisplay(DISPLAYS[0]!); // same display -> no-op
    session.requestSelectDisplay(DISPLAYS[1]!);
    expect(selectedDisplays).toHaveLength(3);
    session.requestSelectPreset(env.starter.id);
    expect(session.draftLayout.id).toBe(env.starter.id);
    session.requestSelectPreset(env.starter.id); // same preset -> no-op
    session.requestCreateNewPreset("mosaicFocusAndStack");
    expect(createdLayouts).toHaveLength(3);
  });

  it("resets history on syncExternalSelection & loadDisplay, and handles Regular + Mosaic divider keyboard/drag ops", () => {
    const focus = createMosaicLayout({ name: "Focus", root: focusAndStack(), outerMargin: 0, cellGap: 8 });
    const regular = defaultTwoByFourLayout();
    const { session, deletedIDs, getResetCount } = createSession({
      allLayouts: [regular, focus],
      initialLayout: regular,
    });

    // Regular keyboard cycling (forward + backward), axis-matched nudging, row readout, removal
    expect(session.regularTrackCounts()).toEqual({ rows: 2, columns: 4 });
    expect(session.cycleFocusedDivider(-1)).toEqual({ kind: "regular", axis: "row", index: 0 });
    expect(session.nudgeFocusedDivider("left", false)).toBe(false); // wrong axis for row divider
    expect(session.nudgeFocusedDivider("down", false)).toBe(true);
    expect(session.draftLayout.rowDividers[0]).toBeCloseTo(0.55, 6);
    expect(session.nudgeFocusedDivider("up", true)).toBe(true);
    expect(session.draftLayout.rowDividers[0]).toBeCloseTo(0.54, 6);

    // Row divider drag readout
    const screen = { x: 0, y: 0, width: 1000, height: 800 };
    expect(session.dragDivider("row", 0, 320, screen)).toBe(true);
    expect(session.isCellAdjacentToActiveDivider(0, 0)).toBe(true);
    expect(session.isCellAdjacentToActiveDivider(1, 0)).toBe(true);
    expect(session.activeRegularDividerReadout()).toEqual({ axis: "row", firstPct: 40, secondPct: 60 });
    session.endDividerDrag();
    expect(session.activeRegularDividerReadout()).toBeNull();

    // syncExternalSelection resets all stacks & focus state
    session.syncExternalSelection(focus, [regular, focus]);
    expect(session.canUndo).toBe(false);
    expect(session.canRedo).toBe(false);
    expect(session.focusedDivider).toBeNull();
    expect(session.activeDivider).toBeNull();

    // Mosaic keyboard divider cycling, nudging (both column & row splits), dragging, tile split/remove, equalize
    const mosaicDivs = resolveMosaicDividers(session.draftLayout, screen);
    expect(mosaicDivs).toHaveLength(2);
    const firstFocused = session.cycleFocusedDivider(1);
    expect(firstFocused).toEqual({ kind: "mosaic", splitID: mosaicDivs[0]!.id });
    expect(editorDividersEqual(firstFocused, session.focusedDivider)).toBe(true);

    // Nudge column split right & wrong-axis up rejected
    expect(session.nudgeFocusedDivider("up", false)).toBe(false);
    expect(session.nudgeFocusedDivider("right", false)).toBe(true);
    expect(resolveMosaicDividers(session.draftLayout, screen)[0]!.ratio).toBeCloseTo(0.67, 6);

    // Cycle to row split, nudge down (fine), verify removeFocusedDivider returns false on mosaic
    const secondFocused = session.cycleFocusedDivider(1);
    expect(secondFocused).toEqual({ kind: "mosaic", splitID: mosaicDivs[1]!.id });
    expect(session.nudgeFocusedDivider("left", false)).toBe(false);
    expect(session.nudgeFocusedDivider("down", true)).toBe(true);
    expect(session.removeFocusedDivider()).toBe(false);

    // Drag mosaic divider & verify adjacent tiles
    const updatedDivs = resolveMosaicDividers(session.draftLayout, screen);
    const leaves = getLeafIDs(session.draftLayout.mosaicRoot!);
    expect(session.dragMosaicDivider(updatedDivs[1]!, 450, 0.05)).toBe(true);
    expect(session.isMosaicTileAdjacentToActiveDivider(leaves[0]!)).toBe(false);
    expect(session.isMosaicTileAdjacentToActiveDivider(leaves[1]!)).toBe(true);
    expect(session.isMosaicTileAdjacentToActiveDivider(leaves[2]!)).toBe(true);
    session.endDividerDrag();

    expect(session.nudgeMosaicDivider(updatedDivs[0]!, -0.05)).toBe(true);
    expect(session.splitMosaicTile(leaves[0]!, "row")).toBe(true);
    expect(getTileCount(session.draftLayout)).toBe(4);
    expect(session.removeMosaicTile(leaves[2]!)).toBe(true);
    expect(getTileCount(session.draftLayout)).toBe(3);
    expect(session.equalize()).toBe(true);

    // loadDisplay resets history & loads new display
    session.loadDisplay(DISPLAYS[1]!, regular, "Workspace 2");
    expect(session.targetDisplay.id).toBe("DP-2");
    expect(session.workspaceLabel).toBe("Workspace 2");
    expect(session.canUndo).toBe(false);

    // HUD flip, deleteCurrentPreset, and resetAllLayouts
    session.toggleHudPosition();
    expect(session.hudAtTop).toBe(true);
    expect(session.deleteCurrentPreset()).toBe(true);
    expect(deletedIDs).toEqual([regular.id]);
    expect(session.canDeleteCurrentLayout).toBe(false); // only 1 layout left
    expect(session.deleteCurrentPreset()).toBe(false);

    session.resetAllLayouts();
    expect(getResetCount()).toBe(1);
    expect(session.defaultLayouts.length).toBe(starterPresets().length);
  });
});
