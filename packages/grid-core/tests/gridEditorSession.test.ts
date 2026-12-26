import { describe, expect, it } from "vitest";
import {
  type DisplayInfo,
  GridEditorSession,
  type GridLayout,
  createUniformLayout,
  defaultTwoByFourLayout,
  getColumnCount,
  getRowCount,
  starterPresets,
} from "../src/index.js";

const SAMPLE_DISPLAYS: DisplayInfo[] = [
  {
    id: "DP-1",
    name: "Studio Display",
    isPrimary: true,
    frame: { x: 0, y: 0, width: 1000, height: 800 },
    workArea: { x: 0, y: 0, width: 1000, height: 800 },
  },
  {
    id: "HDMI-1",
    name: "Studio Display",
    isPrimary: false,
    frame: { x: 1000, y: 0, width: 1000, height: 800 },
    workArea: { x: 1000, y: 0, width: 1000, height: 800 },
  },
];

describe("GridEditorSession (v0.1.6 parity)", () => {
  it("supports 50-step Undo/Redo across discrete and continuous edits, unsaved guards, and Default → Custom forking", () => {
    const starter = defaultTwoByFourLayout();
    const custom = createUniformLayout({
      name: "My Custom",
      rows: 2,
      columns: 2,
      isDefault: false,
    });
    const savedAndApplied: GridLayout[] = [];
    const savedOnly: GridLayout[] = [];
    let cancelCount = 0;

    const session = new GridEditorSession({
      displays: SAMPLE_DISPLAYS,
      targetDisplay: SAMPLE_DISPLAYS[0]!,
      workspaceLabel: "Workspace 1",
      allLayouts: [starter, custom],
      initialLayout: starter,
      callbacks: {
        onSelectDisplay: () => {},
        onSaveAndApply: (layout) => savedAndApplied.push(layout),
        onSaveLayoutOnly: (layout) => savedOnly.push(layout),
        onCreateLayout: () => {},
        onDeleteLayout: () => true,
        onResetAllLayouts: () => starterPresets(),
        onCancel: () => {
          cancelCount += 1;
        },
      },
    });

    expect(session.canUndo).toBe(false);
    expect(session.canRedo).toBe(false);
    expect(session.hasUnsavedChanges).toBe(false);
    expect(session.defaultLayouts).toHaveLength(1);
    expect(session.customLayouts).toHaveLength(1);

    // Clean cancel closes immediately
    session.requestCancel();
    expect(cancelCount).toBe(1);
    expect(session.pendingUnsavedAction).toBeNull();

    // Discrete edits push undo history
    expect(session.addTrack("column")).toBe(true);
    expect(getColumnCount(session.draftLayout)).toBe(5);
    expect(session.canUndo).toBe(true);
    expect(session.canRedo).toBe(false);
    expect(session.hasUnsavedChanges).toBe(true);
    expect(session.willForkDefaultOnSave).toBe(true);

    // Continuous drag coalesces into a single undo step
    const screen = { x: 0, y: 0, width: 1000, height: 800 };
    session.dragDivider("column", 0, 180, screen);
    session.dragDivider("column", 0, 250, screen);
    session.endDividerDrag();
    expect(session.undoStack).toHaveLength(2);

    // Undo reverts entire drag in one step, then reverts addTrack
    expect(session.undo()).toBe(true);
    expect(getColumnCount(session.draftLayout)).toBe(5);
    expect(Math.abs(session.draftLayout.columnDividers[0]! - 0.2)).toBeLessThan(1e-6);
    expect(session.canRedo).toBe(true);

    expect(session.undo()).toBe(true);
    expect(getColumnCount(session.draftLayout)).toBe(4);
    expect(session.canUndo).toBe(false);
    expect(session.hasUnsavedChanges).toBe(false);

    // Redo restores both steps
    expect(session.redo()).toBe(true);
    expect(getColumnCount(session.draftLayout)).toBe(5);
    expect(session.redo()).toBe(true);
    expect(Math.abs(session.draftLayout.columnDividers[0]! - 0.25)).toBeLessThan(0.02);
    expect(session.canRedo).toBe(false);

    // New edit clears redo stack
    expect(session.undo()).toBe(true);
    expect(session.canRedo).toBe(true);
    expect(session.addTrack("row")).toBe(true);
    expect(session.canRedo).toBe(false);
    expect(getRowCount(session.draftLayout)).toBe(3);

    // Dirty cancel defers to cancelEditor
    session.requestCancel();
    expect(session.pendingUnsavedAction).toEqual({ kind: "cancelEditor" });
    expect(cancelCount).toBe(1);
    session.confirmPendingAction(false);
    expect(cancelCount).toBe(2);

    // Saving unmodified Default applies it directly without forking
    session.selectPreset(starter.id);
    session.saveAndClose();
    expect(savedAndApplied.at(-1)?.id).toBe(starter.id);
    expect(savedAndApplied.at(-1)?.isDefault).toBe(true);

    // Editing a Default layout and saving forks a new Custom grid with "<Name> Custom"
    session.selectPreset(starter.id);
    session.adjustWindowGap(4);
    session.saveAndClose();
    const forked = savedAndApplied.at(-1)!;
    expect(forked.id).not.toBe(starter.id);
    expect(forked.isDefault).toBe(false);
    expect(forked.name).toBe("2 × 4 Default Custom");
    // Original Default remains untouched in allLayouts
    expect(session.defaultLayouts.some((l) => l.id === starter.id && l.cellGap === 8)).toBe(true);

    // Editing a Default layout with a custom name keeps that custom name when forking
    session.selectPreset(starter.id);
    session.setName("Ultrawide Coding");
    session.saveAndClose();
    const forkedNamed = savedAndApplied.at(-1)!;
    expect(forkedNamed.id).not.toBe(starter.id);
    expect(forkedNamed.isDefault).toBe(false);
    expect(forkedNamed.name).toBe("Ultrawide Coding");

    // Editing a Custom layout updates in place (same ID, stays Custom)
    session.selectPreset(custom.id);
    session.addTrack("column");
    session.saveAndClose();
    const updatedCustom = savedAndApplied.at(-1)!;
    expect(updatedCustom.id).toBe(custom.id);
    expect(updatedCustom.isDefault).toBe(false);
    expect(getColumnCount(updatedCustom)).toBe(3);

    // Switching presets while dirty triggers confirmation and supports Save & Switch
    session.selectPreset(custom.id);
    session.adjustOuterMargin(6);
    session.requestSelectPreset(starter.id);
    expect(session.pendingUnsavedAction).toEqual({ kind: "selectPreset", layoutID: starter.id });
    session.confirmPendingAction(true);
    expect(savedOnly).toHaveLength(1);
    expect(session.draftLayout.id).toBe(starter.id);
    expect(session.hasUnsavedChanges).toBe(false);

    // Reset all layouts restores factory presets cleanly
    session.resetAllLayouts();
    expect(session.customLayouts).toHaveLength(0);
    expect(session.defaultLayouts).toHaveLength(starterPresets().length);
    expect(session.hasUnsavedChanges).toBe(false);
  });

  it("supports keyboard divider focus cycling, 5%/1% nudging, deletion, HUD flip, and drag readouts", () => {
    const starter = defaultTwoByFourLayout();
    const session = new GridEditorSession({
      displays: SAMPLE_DISPLAYS,
      targetDisplay: SAMPLE_DISPLAYS[0]!,
      workspaceLabel: "Workspace 1",
      allLayouts: [starter],
      initialLayout: starter,
      callbacks: {
        onSelectDisplay: () => {},
        onSaveAndApply: () => {},
        onCreateLayout: () => {},
        onDeleteLayout: () => false,
        onResetAllLayouts: () => starterPresets(),
        onCancel: () => {},
      },
    });

    // Toggle toolbar anchor
    expect(session.hudAtTop).toBe(false);
    session.toggleHudPosition();
    expect(session.hudAtTop).toBe(true);

    // Tab cycles through 3 column dividers then 1 row divider
    expect(session.cycleFocusedDivider(1)).toEqual({ kind: "regular", axis: "column", index: 0 });
    expect(session.nudgeFocusedDivider("right", false)).toBe(true);
    expect(Math.abs(session.draftLayout.columnDividers[0]! - 0.3)).toBeLessThan(1e-6);

    // Alt + Arrow nudges by 1%
    expect(session.nudgeFocusedDivider("left", true)).toBe(true);
    expect(Math.abs(session.draftLayout.columnDividers[0]! - 0.29)).toBeLessThan(1e-6);

    // Delete removes focused regular divider
    expect(session.removeFocusedDivider()).toBe(true);
    expect(getColumnCount(session.draftLayout)).toBe(3);

    // Dragging a divider marks adjacent cells, 5% snap state, and readout
    const screen = { x: 0, y: 0, width: 1000, height: 800 };
    expect(session.dragDivider("column", 0, 410, screen, 0.05)).toBe(true);
    expect(session.isShiftSnapActive).toBe(true);
    expect(session.isCellAdjacentToActiveDivider(0, 0)).toBe(true);
    expect(session.isCellAdjacentToActiveDivider(0, 1)).toBe(true);
    expect(session.isCellAdjacentToActiveDivider(0, 2)).toBe(false);
    const readout = session.activeRegularDividerReadout();
    expect(readout).not.toBeNull();
    expect(readout!.axis).toBe("column");
    session.endDividerDrag();
    expect(session.isDraggingAnyDivider).toBe(false);
    expect(session.isShiftSnapActive).toBe(false);
  });
});
