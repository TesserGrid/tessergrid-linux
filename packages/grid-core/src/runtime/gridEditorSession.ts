import {
  normalizedFraction,
  normalizedMosaicRatio,
} from "../geometry/frameCalculator.js";
import type { Rect } from "../geometry/rect.js";
import type { ResolvedMosaicDivider } from "../models/gridTile.js";
import {
  getColumnCount,
  getColumnFractions,
  getCustomLayouts,
  getDefaultLayouts,
  getDividersForAxis,
  getRowCount,
  getRowFractions,
  isMosaicLayout,
  layoutsEqual,
  moveDivider,
  moveMosaicDivider,
  removeDivider,
  removeMosaicTile,
  removeTrack,
  splitMosaicTile,
  type GridLayout,
  addTrack,
  convertLayoutToMosaic,
  createGridLayout,
  createMosaicLayout,
  createUniformLayout,
  equalizeLayout,
} from "../models/gridLayout.js";
import {
  type TrackAxis,
  dashboardOnePlusThree,
  focusAndStack,
  getLeafIDs,
  isSplitNode,
  leafNode,
  type SplitNode,
  ultrawideBento,
} from "../models/splitNode.js";
import { generateUUID } from "../utils/uuid.js";
import { type DisplayInfo, disambiguatedDisplayName } from "./controller.js";

/** Starter template options when creating a new layout from the Grid Editor HUD. */
export type NewLayoutTemplate =
  | "regularTwoByFour"
  | "mosaicFocusAndStack"
  | "mosaicUltrawideBento"
  | "mosaicDashboard"
  | "mosaicSingleTile";

export const ALL_NEW_LAYOUT_TEMPLATES: readonly NewLayoutTemplate[] = [
  "regularTwoByFour",
  "mosaicFocusAndStack",
  "mosaicUltrawideBento",
  "mosaicDashboard",
  "mosaicSingleTile",
];

export function newLayoutTemplateDisplayName(template: NewLayoutTemplate): string {
  switch (template) {
    case "regularTwoByFour":
      return "Regular Grid (2 × 4)";
    case "mosaicFocusAndStack":
      return "Focus + Stack";
    case "mosaicUltrawideBento":
      return "Ultrawide Bento";
    case "mosaicDashboard":
      return "Dashboard 1 + 3";
    case "mosaicSingleTile":
      return "Blank Single Tile";
  }
}

/** Deferred editor action awaiting user confirmation because the current grid has unsaved edits. */
export type PendingUnsavedAction =
  | { readonly kind: "selectPreset"; readonly layoutID: string }
  | { readonly kind: "selectDisplay"; readonly display: DisplayInfo }
  | { readonly kind: "createNewPreset"; readonly template: NewLayoutTemplate }
  | { readonly kind: "cancelEditor" };

export interface PendingActionSummary {
  readonly title: string;
  readonly message: string;
  readonly saveButtonTitle: string;
  readonly discardButtonTitle: string;
}

export interface GridEditorSessionCallbacks {
  readonly onSelectDisplay: (display: DisplayInfo) => void;
  readonly onSaveAndApply: (layout: GridLayout, display: DisplayInfo) => void;
  readonly onSaveLayoutOnly?: (layout: GridLayout, display: DisplayInfo) => void;
  readonly onCreateLayout: (layout: GridLayout, display: DisplayInfo) => void;
  readonly onDeleteLayout: (layoutID: string) => boolean;
  readonly onResetAllLayouts: () => readonly GridLayout[];
  readonly onCancel: () => void;
}

export interface GridEditorSessionOptions {
  readonly displays: readonly DisplayInfo[];
  readonly targetDisplay: DisplayInfo;
  readonly workspaceLabel?: string | null;
  readonly allLayouts: readonly GridLayout[];
  readonly initialLayout: GridLayout;
  readonly callbacks: GridEditorSessionCallbacks;
}

/** Identifies a focused or actively dragged divider in the Interactive Grid Editor. */
export type EditorDividerRef =
  | { readonly kind: "regular"; readonly axis: TrackAxis; readonly index: number }
  | { readonly kind: "mosaic"; readonly splitID: string };

export function editorDividersEqual(
  a: EditorDividerRef | null,
  b: EditorDividerRef | null,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "regular" && b.kind === "regular") {
    return a.axis === b.axis && a.index === b.index;
  }
  if (a.kind === "mosaic" && b.kind === "mosaic") {
    return a.splitID === b.splitID;
  }
  return false;
}

function collectMosaicSplitIDs(node: SplitNode | null | undefined, out: string[] = []): string[] {
  if (!node || !isSplitNode(node)) return out;
  out.push(node.split.id);
  collectMosaicSplitIDs(node.split.first, out);
  collectMosaicSplitIDs(node.split.second, out);
  return out;
}

function leafIDsUnderSplit(node: SplitNode | null | undefined, splitID: string): Set<string> {
  if (!node || !isSplitNode(node)) return new Set();
  if (node.split.id === splitID) {
    return new Set(getLeafIDs(node));
  }
  const fromFirst = leafIDsUnderSplit(node.split.first, splitID);
  if (fromFirst.size > 0) return fromFirst;
  return leafIDsUnderSplit(node.split.second, splitID);
}

/**
 * Platform-independent interactive Grid Editor state machine shared by GNOME Shell and KDE Plasma 6.
 * Mirrors `tessergrid-macos` v0.1.6 `GridEditorViewModel`:
 * - 50-step Undo/Redo with continuous drag/slider/rename coalescing
 * - Default & Custom grouping with automatic Default → Custom forking on save
 * - Unsaved-edit guards on preset/monitor/template switches and close/cancel
 * - Keyboard divider focus cycling (Tab), nudging (Arrow / Alt+Arrow), and deletion
 * - Destructive delete and Reset All Grids support
 */
export class GridEditorSession {
  static readonly MAX_UNDO_DEPTH = 50;

  displays: DisplayInfo[];
  targetDisplay: DisplayInfo;
  workspaceLabel: string | null;
  allLayouts: GridLayout[];
  draftLayout: GridLayout;
  hudAtTop = false;
  focusedDivider: EditorDividerRef | null = null;
  activeDivider: EditorDividerRef | null = null;
  isShiftSnapActive = false;

  private _savedBaselineLayout: GridLayout;
  private _undoStack: GridLayout[] = [];
  private _redoStack: GridLayout[] = [];
  private _pendingContinuousSnapshot: GridLayout | null = null;
  pendingUnsavedAction: PendingUnsavedAction | null = null;

  private readonly callbacks: GridEditorSessionCallbacks;

  constructor(options: GridEditorSessionOptions) {
    this.displays = [...options.displays];
    this.targetDisplay = options.targetDisplay;
    this.workspaceLabel = options.workspaceLabel ?? null;
    this.allLayouts = [...options.allLayouts];
    this.draftLayout = options.initialLayout;
    this._savedBaselineLayout = options.initialLayout;
    this.callbacks = options.callbacks;
  }

  get savedBaselineLayout(): GridLayout {
    return this._savedBaselineLayout;
  }

  get undoStack(): readonly GridLayout[] {
    return this._undoStack;
  }

  get redoStack(): readonly GridLayout[] {
    return this._redoStack;
  }

  get hasUnsavedChanges(): boolean {
    return !layoutsEqual(this.draftLayout, this._savedBaselineLayout);
  }

  get willForkDefaultOnSave(): boolean {
    return this._savedBaselineLayout.isDefault && this.hasUnsavedChanges;
  }

  get canUndo(): boolean {
    return (
      this._undoStack.length > 0 ||
      (this._pendingContinuousSnapshot !== null &&
        !layoutsEqual(this._pendingContinuousSnapshot, this.draftLayout))
    );
  }

  get canRedo(): boolean {
    return this._redoStack.length > 0;
  }

  get defaultLayouts(): GridLayout[] {
    return getDefaultLayouts(this.allLayouts);
  }

  get customLayouts(): GridLayout[] {
    return getCustomLayouts(this.allLayouts);
  }

  get canDeleteCurrentLayout(): boolean {
    return (
      this.allLayouts.length > 1 &&
      this.allLayouts.some((l) => l.id === this.draftLayout.id)
    );
  }

  get isDraggingAnyDivider(): boolean {
    return this.activeDivider !== null;
  }

  toggleHudPosition(): void {
    this.hudAtTop = !this.hudAtTop;
  }

  allEditorDividers(): EditorDividerRef[] {
    if (this.draftLayout.mosaicRoot) {
      return collectMosaicSplitIDs(this.draftLayout.mosaicRoot).map((splitID) => ({
        kind: "mosaic",
        splitID,
      }));
    }
    const list: EditorDividerRef[] = [];
    for (let i = 0; i < this.draftLayout.columnDividers.length; i += 1) {
      list.push({ kind: "regular", axis: "column", index: i });
    }
    for (let i = 0; i < this.draftLayout.rowDividers.length; i += 1) {
      list.push({ kind: "regular", axis: "row", index: i });
    }
    return list;
  }

  cycleFocusedDivider(direction: 1 | -1 = 1): EditorDividerRef | null {
    const all = this.allEditorDividers();
    if (all.length === 0) {
      this.focusedDivider = null;
      return null;
    }
    const curIdx = this.focusedDivider
      ? all.findIndex((d) => editorDividersEqual(d, this.focusedDivider))
      : -1;
    const nextIdx =
      curIdx === -1
        ? direction === 1
          ? 0
          : all.length - 1
        : (curIdx + direction + all.length) % all.length;
    this.focusedDivider = all[nextIdx] ?? null;
    return this.focusedDivider;
  }

  nudgeFocusedDivider(
    direction: "left" | "right" | "up" | "down",
    finePrecision = false,
  ): boolean {
    const focused = this.focusedDivider;
    if (!focused) return false;
    const step = finePrecision ? 0.01 : 0.05;

    if (focused.kind === "regular") {
      if (focused.axis === "column") {
        if (direction === "left") return this.nudgeDivider("column", focused.index, -step);
        if (direction === "right") return this.nudgeDivider("column", focused.index, step);
        return false;
      }
      if (direction === "up") return this.nudgeDivider("row", focused.index, -step);
      if (direction === "down") return this.nudgeDivider("row", focused.index, step);
      return false;
    }

    // Mosaic divider lookup
    const findSplit = (
      node: SplitNode | null | undefined,
    ): { axis: TrackAxis; ratio: number } | null => {
      if (!node || !isSplitNode(node)) return null;
      if (node.split.id === focused.splitID) {
        return { axis: node.split.axis, ratio: node.split.ratio };
      }
      return findSplit(node.split.first) ?? findSplit(node.split.second);
    };
    const match = findSplit(this.draftLayout.mosaicRoot);
    if (!match) return false;
    let delta = 0;
    if (match.axis === "column") {
      if (direction === "left") delta = -step;
      else if (direction === "right") delta = step;
      else return false;
    } else {
      if (direction === "up") delta = -step;
      else if (direction === "down") delta = step;
      else return false;
    }
    return this.recordDiscreteEdit((layout) =>
      moveMosaicDivider(layout, focused.splitID, match.ratio + delta),
    );
  }

  removeFocusedDivider(): boolean {
    const focused = this.focusedDivider;
    if (!focused || focused.kind !== "regular") return false;
    const removed = this.removeDivider(focused.axis, focused.index);
    if (removed) {
      const remaining = this.allEditorDividers();
      this.focusedDivider = remaining.length > 0 ? remaining[0]! : null;
    }
    return removed;
  }

  isCellAdjacentToActiveDivider(row: number, column: number): boolean {
    const active = this.activeDivider;
    if (!active || active.kind !== "regular") return false;
    return active.axis === "column"
      ? column === active.index || column === active.index + 1
      : row === active.index || row === active.index + 1;
  }

  isMosaicTileAdjacentToActiveDivider(leafID: string): boolean {
    const active = this.activeDivider;
    if (!active || active.kind !== "mosaic" || !this.draftLayout.mosaicRoot) return false;
    return leafIDsUnderSplit(this.draftLayout.mosaicRoot, active.splitID).has(leafID);
  }

  activeRegularDividerReadout(): { firstPct: number; secondPct: number; axis: TrackAxis } | null {
    const active = this.activeDivider;
    if (!active || active.kind !== "regular") return null;
    const fracs =
      active.axis === "column"
        ? getColumnFractions(this.draftLayout)
        : getRowFractions(this.draftLayout);
    if (active.index < 0 || active.index + 1 >= fracs.length) return null;
    return {
      axis: active.axis,
      firstPct: Math.round(fracs[active.index]! * 100),
      secondPct: Math.round(fracs[active.index + 1]! * 100),
    };
  }

  regularTrackCounts(): { rows: number; columns: number } {
    return {
      rows: getRowCount(this.draftLayout),
      columns: getColumnCount(this.draftLayout),
    };
  }

  loadDisplay(display: DisplayInfo, layout: GridLayout, workspaceLabel: string | null): void {
    this.targetDisplay = display;
    this.workspaceLabel = workspaceLabel;
    this.draftLayout = layout;
    this._savedBaselineLayout = layout;
    this.pendingUnsavedAction = null;
    this.activeDivider = null;
    this.focusedDivider = null;
    this.isShiftSnapActive = false;
    this.clearHistory();
  }

  syncExternalSelection(layout: GridLayout, allLayouts: readonly GridLayout[]): void {
    this.allLayouts = [...allLayouts];
    this.draftLayout = layout;
    this._savedBaselineLayout = layout;
    this.pendingUnsavedAction = null;
    this.activeDivider = null;
    this.focusedDivider = null;
    this.isShiftSnapActive = false;
    this.clearHistory();
  }

  // MARK: - Undo / Redo

  beginContinuousEdit(): void {
    if (this._pendingContinuousSnapshot === null) {
      this._pendingContinuousSnapshot = this.draftLayout;
    }
  }

  endContinuousEdit(): void {
    const before = this._pendingContinuousSnapshot;
    if (!before) return;
    this._pendingContinuousSnapshot = null;
    if (!layoutsEqual(before, this.draftLayout)) {
      this.pushUndoSnapshot(before);
    }
  }

  undo(): boolean {
    if (this._pendingContinuousSnapshot) {
      const pending = this._pendingContinuousSnapshot;
      this._pendingContinuousSnapshot = null;
      if (!layoutsEqual(pending, this.draftLayout)) {
        this._redoStack.push(this.draftLayout);
        this.draftLayout = pending;
        return true;
      }
    }
    const previous = this._undoStack.pop();
    if (!previous) return false;
    this._redoStack.push(this.draftLayout);
    this.draftLayout = previous;
    return true;
  }

  redo(): boolean {
    this._pendingContinuousSnapshot = null;
    const next = this._redoStack.pop();
    if (!next) return false;
    this._undoStack.push(this.draftLayout);
    if (this._undoStack.length > GridEditorSession.MAX_UNDO_DEPTH) {
      this._undoStack.splice(0, this._undoStack.length - GridEditorSession.MAX_UNDO_DEPTH);
    }
    this.draftLayout = next;
    return true;
  }

  private recordDiscreteEdit(mutator: (layout: GridLayout) => GridLayout | null): boolean {
    this.endContinuousEdit();
    const before = this.draftLayout;
    const after = mutator(before);
    if (!after || layoutsEqual(before, after)) return false;
    this.draftLayout = after;
    this.pushUndoSnapshot(before);
    return true;
  }

  private pushUndoSnapshot(snapshot: GridLayout): void {
    this._undoStack.push(snapshot);
    if (this._undoStack.length > GridEditorSession.MAX_UNDO_DEPTH) {
      this._undoStack.splice(0, this._undoStack.length - GridEditorSession.MAX_UNDO_DEPTH);
    }
    this._redoStack = [];
  }

  private clearHistory(): void {
    this._undoStack = [];
    this._redoStack = [];
    this._pendingContinuousSnapshot = null;
  }

  // MARK: - Unsaved-Edit Guarded Requests

  requestSelectPreset(layoutID: string): void {
    if (layoutID === this.draftLayout.id) return;
    if (this.hasUnsavedChanges) {
      this.pendingUnsavedAction = { kind: "selectPreset", layoutID };
    } else {
      this.selectPreset(layoutID);
    }
  }

  requestSelectDisplay(display: DisplayInfo): void {
    if (display.id === this.targetDisplay.id) return;
    if (this.hasUnsavedChanges) {
      this.pendingUnsavedAction = { kind: "selectDisplay", display };
    } else {
      this.callbacks.onSelectDisplay(display);
    }
  }

  requestCreateNewPreset(template: NewLayoutTemplate): void {
    if (this.hasUnsavedChanges) {
      this.pendingUnsavedAction = { kind: "createNewPreset", template };
    } else {
      this.createNewPreset(template);
    }
  }

  requestCancel(): void {
    if (this.hasUnsavedChanges) {
      this.pendingUnsavedAction = { kind: "cancelEditor" };
    } else {
      this.callbacks.onCancel();
    }
  }

  confirmPendingAction(saveFirst: boolean): void {
    const action = this.pendingUnsavedAction;
    if (!action) return;
    this.pendingUnsavedAction = null;

    if (action.kind === "cancelEditor") {
      if (saveFirst) {
        this.saveAndClose();
      } else {
        this.callbacks.onCancel();
      }
      return;
    }

    if (saveFirst) {
      this.saveCurrentDraftInPlace();
    }

    switch (action.kind) {
      case "selectPreset":
        this.selectPreset(action.layoutID);
        break;
      case "selectDisplay":
        this.callbacks.onSelectDisplay(action.display);
        break;
      case "createNewPreset":
        this.createNewPreset(action.template);
        break;
    }
  }

  cancelPendingAction(): void {
    this.pendingUnsavedAction = null;
  }

  pendingActionSummary(action: PendingUnsavedAction): PendingActionSummary {
    const trimmed = this.draftLayout.name.trim();
    const title = trimmed ? `Unsaved Changes to “${trimmed}”` : "Unsaved Grid Changes";

    switch (action.kind) {
      case "selectPreset": {
        const name =
          this.allLayouts.find((l) => l.id === action.layoutID)?.name ?? "the selected grid";
        return {
          title,
          message: `The current grid has unsaved edits. Save them before switching to “${name}”, or discard your changes?`,
          saveButtonTitle: "Save & Switch",
          discardButtonTitle: "Discard & Switch",
        };
      }
      case "selectDisplay": {
        const name = disambiguatedDisplayName(action.display, this.displays);
        return {
          title,
          message: `The current grid has unsaved edits. Save them before switching to ${name}’s grid, or discard your changes?`,
          saveButtonTitle: "Save & Switch",
          discardButtonTitle: "Discard & Switch",
        };
      }
      case "createNewPreset":
        return {
          title,
          message: `The current grid has unsaved edits. Save them before creating a new “${newLayoutTemplateDisplayName(action.template)}” grid, or discard your changes?`,
          saveButtonTitle: "Save & Create",
          discardButtonTitle: "Discard & Create",
        };
      case "cancelEditor":
        return {
          title,
          message:
            "The current grid has unsaved edits. Save and apply them before closing, or discard your changes?",
          saveButtonTitle: "Save & Close",
          discardButtonTitle: "Discard & Close",
        };
    }
  }

  // MARK: - Preset Management

  selectPreset(layoutID: string): boolean {
    const found = this.allLayouts.find((l) => l.id === layoutID);
    if (!found) return false;
    this.draftLayout = found;
    this._savedBaselineLayout = found;
    this.pendingUnsavedAction = null;
    this.clearHistory();
    return true;
  }

  createNewPreset(template: NewLayoutTemplate): GridLayout {
    let newLayout: GridLayout;
    switch (template) {
      case "regularTwoByFour":
        newLayout = createUniformLayout({
          name: this.uniqueName("Custom Grid"),
          rows: 2,
          columns: 4,
          outerMargin: this.draftLayout.outerMargin,
          cellGap: this.draftLayout.cellGap,
          isDefault: false,
        });
        break;
      case "mosaicFocusAndStack":
        newLayout = createMosaicLayout({
          name: this.uniqueName("Focus + Stack"),
          root: focusAndStack(),
          outerMargin: this.draftLayout.outerMargin,
          cellGap: this.draftLayout.cellGap,
          isDefault: false,
        });
        break;
      case "mosaicUltrawideBento":
        newLayout = createMosaicLayout({
          name: this.uniqueName("Ultrawide Bento"),
          root: ultrawideBento(),
          outerMargin: this.draftLayout.outerMargin,
          cellGap: this.draftLayout.cellGap,
          isDefault: false,
        });
        break;
      case "mosaicDashboard":
        newLayout = createMosaicLayout({
          name: this.uniqueName("Dashboard 1 + 3"),
          root: dashboardOnePlusThree(),
          outerMargin: this.draftLayout.outerMargin,
          cellGap: this.draftLayout.cellGap,
          isDefault: false,
        });
        break;
      case "mosaicSingleTile":
        newLayout = createMosaicLayout({
          name: this.uniqueName("Custom Mosaic"),
          root: leafNode(),
          outerMargin: this.draftLayout.outerMargin,
          cellGap: this.draftLayout.cellGap,
          isDefault: false,
        });
        break;
    }

    this.allLayouts.push(newLayout);
    this.draftLayout = newLayout;
    this._savedBaselineLayout = newLayout;
    this.pendingUnsavedAction = null;
    this.clearHistory();
    this.callbacks.onCreateLayout(newLayout, this.targetDisplay);
    return newLayout;
  }

  duplicateCurrentPreset(): GridLayout {
    const copy = createGridLayout({
      id: generateUUID(),
      name: this.uniqueName(`${this.draftLayout.name} Copy`),
      columnDividers: this.draftLayout.columnDividers,
      rowDividers: this.draftLayout.rowDividers,
      outerMargin: this.draftLayout.outerMargin,
      cellGap: this.draftLayout.cellGap,
      minTrackFraction: this.draftLayout.minTrackFraction,
      mosaicRoot: this.draftLayout.mosaicRoot ?? null,
      isDefault: false,
    });
    this.allLayouts.push(copy);
    this.draftLayout = copy;
    this._savedBaselineLayout = copy;
    this.pendingUnsavedAction = null;
    this.clearHistory();
    this.callbacks.onCreateLayout(copy, this.targetDisplay);
    return copy;
  }

  deleteCurrentPreset(): boolean {
    if (!this.canDeleteCurrentLayout) return false;
    const deletedID = this.draftLayout.id;
    if (!this.callbacks.onDeleteLayout(deletedID)) return false;

    this.allLayouts = this.allLayouts.filter((l) => l.id !== deletedID);
    const fallback = this.allLayouts[0];
    if (fallback) {
      this.draftLayout = fallback;
      this._savedBaselineLayout = fallback;
    }
    this.pendingUnsavedAction = null;
    this.clearHistory();
    return true;
  }

  resetAllLayouts(): void {
    const fresh = this.callbacks.onResetAllLayouts();
    if (fresh.length === 0) return;
    this.allLayouts = [...fresh];
    const fallback = fresh[0]!;
    this.draftLayout = fallback;
    this._savedBaselineLayout = fallback;
    this.pendingUnsavedAction = null;
    this.clearHistory();
  }

  // MARK: - Grid Editing Operations

  convertToDynamicMosaic(): boolean {
    return this.recordDiscreteEdit((layout) => convertLayoutToMosaic(layout));
  }

  addTrack(axis: TrackAxis): boolean {
    return this.recordDiscreteEdit((layout) => addTrack(layout, axis));
  }

  removeTrack(axis: TrackAxis): boolean {
    return this.recordDiscreteEdit((layout) => removeTrack(layout, axis));
  }

  removeDivider(axis: TrackAxis, index: number): boolean {
    return this.recordDiscreteEdit((layout) => removeDivider(layout, axis, index));
  }

  dragDivider(
    axis: TrackAxis,
    index: number,
    coordinate: number,
    containerRect: Rect,
    snapStep?: number,
  ): boolean {
    this.beginContinuousEdit();
    this.activeDivider = { kind: "regular", axis, index };
    this.focusedDivider = this.activeDivider;
    this.isShiftSnapActive = snapStep !== undefined && snapStep > 0;
    const frac = normalizedFraction(coordinate, axis, this.draftLayout, containerRect);
    const moved = moveDivider(this.draftLayout, axis, index, frac, snapStep);
    if (!moved) return false;
    this.draftLayout = moved.layout;
    return true;
  }

  nudgeDivider(axis: TrackAxis, index: number, delta: number): boolean {
    return this.recordDiscreteEdit((layout) => {
      const divs = getDividersForAxis(layout, axis);
      if (index < 0 || index >= divs.length) return null;
      const moved = moveDivider(layout, axis, index, divs[index]! + delta);
      return moved ? moved.layout : null;
    });
  }

  splitMosaicTile(leafID: string, axis: TrackAxis): boolean {
    return this.recordDiscreteEdit((layout) => splitMosaicTile(layout, leafID, axis));
  }

  removeMosaicTile(leafID: string): boolean {
    return this.recordDiscreteEdit((layout) => removeMosaicTile(layout, leafID));
  }

  dragMosaicDivider(
    divider: ResolvedMosaicDivider,
    coordinate: number,
    snapStep?: number,
  ): boolean {
    this.beginContinuousEdit();
    this.activeDivider = { kind: "mosaic", splitID: divider.id };
    this.focusedDivider = this.activeDivider;
    this.isShiftSnapActive = snapStep !== undefined && snapStep > 0;
    const ratio = normalizedMosaicRatio(coordinate, divider);
    const next = moveMosaicDivider(this.draftLayout, divider.id, ratio, snapStep);
    if (!next) return false;
    this.draftLayout = next;
    return true;
  }

  nudgeMosaicDivider(divider: ResolvedMosaicDivider, delta: number): boolean {
    return this.recordDiscreteEdit((layout) =>
      moveMosaicDivider(layout, divider.id, divider.ratio + delta),
    );
  }

  equalize(axis?: TrackAxis): boolean {
    return this.recordDiscreteEdit((layout) => equalizeLayout(layout, axis));
  }

  setWindowGap(gap: number, continuous = false): boolean {
    if (!Number.isFinite(gap)) return false;
    const clamped = Math.min(48, Math.max(0, gap));
    if (continuous) {
      this.beginContinuousEdit();
      if (Math.abs(this.draftLayout.cellGap - clamped) < 1e-9) return false;
      this.draftLayout = { ...this.draftLayout, cellGap: clamped };
      return true;
    }
    return this.recordDiscreteEdit((layout) =>
      Math.abs(layout.cellGap - clamped) < 1e-9 ? null : { ...layout, cellGap: clamped },
    );
  }

  adjustWindowGap(delta: number): boolean {
    return this.setWindowGap(this.draftLayout.cellGap + delta, false);
  }

  setOuterMargin(margin: number, continuous = false): boolean {
    if (!Number.isFinite(margin)) return false;
    const clamped = Math.min(48, Math.max(0, margin));
    if (continuous) {
      this.beginContinuousEdit();
      if (Math.abs(this.draftLayout.outerMargin - clamped) < 1e-9) return false;
      this.draftLayout = { ...this.draftLayout, outerMargin: clamped };
      return true;
    }
    return this.recordDiscreteEdit((layout) =>
      Math.abs(layout.outerMargin - clamped) < 1e-9 ? null : { ...layout, outerMargin: clamped },
    );
  }

  adjustOuterMargin(delta: number): boolean {
    return this.setOuterMargin(this.draftLayout.outerMargin + delta, false);
  }

  setName(name: string, continuous = false): boolean {
    if (continuous) {
      this.beginContinuousEdit();
      if (this.draftLayout.name === name) return false;
      this.draftLayout = { ...this.draftLayout, name };
      return true;
    }
    return this.recordDiscreteEdit((layout) =>
      layout.name === name ? null : { ...layout, name },
    );
  }

  endDividerDrag(): void {
    this.endContinuousEdit();
    this.activeDivider = null;
    this.isShiftSnapActive = false;
  }

  // MARK: - Save & Default Forking

  saveCurrentDraftInPlace(): GridLayout {
    this.endContinuousEdit();
    const saved = this.preparedLayoutForSave();
    this.applySavedLayoutLocally(saved);
    this.callbacks.onSaveLayoutOnly?.(saved, this.targetDisplay);
    return saved;
  }

  saveAndClose(): GridLayout {
    this.endContinuousEdit();
    const saved = this.preparedLayoutForSave();
    this.applySavedLayoutLocally(saved);
    this.callbacks.onSaveAndApply(saved, this.targetDisplay);
    return saved;
  }

  private applySavedLayoutLocally(saved: GridLayout): void {
    this.draftLayout = saved;
    const idx = this.allLayouts.findIndex((l) => l.id === saved.id);
    if (idx >= 0) {
      this.allLayouts[idx] = saved;
    } else {
      this.allLayouts.push(saved);
    }
    this._savedBaselineLayout = saved;
    this.clearHistory();
  }

  /**
   * Sanitizes the draft layout for saving. When a built-in Default preset was modified,
   * automatically forks it into a new Custom layout (`isDefault: false`) so factory Default
   * presets stay intact.
   */
  private preparedLayoutForSave(): GridLayout {
    let sanitized = this.sanitizedDraftLayout();
    if (this._savedBaselineLayout.isDefault && this.hasUnsavedChanges) {
      const customName =
        sanitized.name === this._savedBaselineLayout.name
          ? this.uniqueName(`${sanitized.name} Custom`)
          : sanitized.name;
      sanitized = createGridLayout({
        id: generateUUID(),
        name: customName,
        columnDividers: sanitized.columnDividers,
        rowDividers: sanitized.rowDividers,
        outerMargin: sanitized.outerMargin,
        cellGap: sanitized.cellGap,
        minTrackFraction: sanitized.minTrackFraction,
        mosaicRoot: sanitized.mosaicRoot ?? null,
        isDefault: false,
      });
    }
    return sanitized;
  }

  private sanitizedDraftLayout(): GridLayout {
    const trimmed = this.draftLayout.name.trim();
    const name = trimmed.length > 0 ? trimmed : isMosaicLayout(this.draftLayout) ? "Custom Mosaic" : "Custom Grid";
    return name === this.draftLayout.name ? this.draftLayout : { ...this.draftLayout, name };
  }

  private uniqueName(base: string): string {
    const existing = new Set(this.allLayouts.map((l) => l.name));
    if (!existing.has(base)) return base;
    let suffix = 2;
    while (existing.has(`${base} ${suffix}`)) {
      suffix += 1;
    }
    return `${base} ${suffix}`;
  }
}
