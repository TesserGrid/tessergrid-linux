import {
  expandedTarget,
  movedTarget,
  nearestTarget,
  rectForTarget,
  shrunkTarget,
  unionTarget,
} from "../geometry/frameCalculator.js";
import {
  type LinkedResizeResult,
  applyTargetResize,
  targetAffectedByResize,
} from "../geometry/linkedResizeCalculator.js";
import {
  type Point,
  type Rect,
  framesAlign,
  rectContainsPoint,
  rectIntersection,
  rectMidX,
  rectMidY,
  standardizeRect,
} from "../geometry/rect.js";
import { hitTestTarget } from "../geometry/zoneHitTester.js";
import {
  type DragTriggerModifier,
  resolveSecondarySweepModifier,
} from "../models/appSettings.js";
import type { GridDirection } from "../models/cellSpan.js";
import {
  type GridLayout,
  addTrack,
  clampTargetToLayout,
  equalizeLayout,
  getColumnCount,
  getCustomLayouts,
  getDefaultLayouts,
  getFullGridTarget,
  getLayoutKind,
  getLayoutSummaryLabel,
  getRowCount,
  isMosaicLayout,
  layoutsEqual,
  removeTrack,
} from "../models/gridLayout.js";
import { type SnapTarget, snapTargetsEqual } from "../models/gridTile.js";
import {
  type CreateLogicalWorkspaceInput,
  type LogicalWorkspace,
  createLogicalWorkspace,
  logicalWorkspaceDisplayName,
} from "../models/logicalWorkspace.js";
import type { ShortcutAction, ShortcutBinding } from "../models/shortcutBinding.js";
import type { TrackAxis } from "../models/splitNode.js";
import { WindowFrameHistory } from "../models/windowFrameHistory.js";
import {
  type WorkspaceState,
  assignLayout,
  clearWorkspaceAssignment,
  customNameForSpace,
  deleteLayout,
  deleteLogicalWorkspace,
  removeDuplicateShortcuts,
  resetLayoutsToDefaults,
  resetSettingsToDefaults,
  resolveLayoutForWorkspace,
  setActiveLogicalWorkspace,
  setCustomSpaceName,
  setSpaceShortcut,
  upsertLayout,
  upsertLogicalWorkspace,
} from "../persistence/workspaceState.js";

/** Connected Linux monitor in global top-left logical coordinates. */
export interface DisplayInfo {
  readonly id: string;
  readonly name: string;
  readonly isPrimary: boolean;
  /** Full monitor geometry in global compositor coordinates. */
  readonly frame: Rect;
  /** Usable work area excluding panels, docks, and struts. */
  readonly workArea: Rect;
}

/** Virtual desktop / workspace reported by the compositor. */
export interface WorkspaceInfo {
  readonly id: string;
  readonly index: number;
  readonly name: string;
  readonly isCurrent: boolean;
}

/** Normalized reference to a manageable desktop window. */
export interface ManagedWindowInfo {
  readonly id: string;
  /** Linux `WM_CLASS`, `.desktop` app ID, or resourceClass. */
  readonly appID: string;
  readonly title: string;
  readonly frame: Rect;
  readonly isMovable?: boolean;
  readonly isResizable?: boolean;
}

/** Active keyboard modifier state during a pointer drag or resize. */
export interface ModifierState {
  readonly super: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly control: boolean;
}

export interface OverlayState {
  readonly display: DisplayInfo;
  readonly layout: GridLayout;
  readonly highlightedTarget: SnapTarget | null;
  readonly isSweepSpanning: boolean;
  readonly triggerModifier: DragTriggerModifier;
  readonly sweepModifierLabel: string;
  readonly workspaceName: string | null;
  readonly isGridLocked: boolean;
}

/** Platform bridge implemented by GNOME Shell, KDE KWin 6, and X11 adapters. */
export interface CompositorAdapter {
  getDisplays(): DisplayInfo[];
  getActiveWorkspace(displayID?: string): WorkspaceInfo | null;
  getWorkspaces?(displayID?: string): WorkspaceInfo[];
  getFocusedWindow(): ManagedWindowInfo | null;
  getWindowFrame(windowID: string): Rect | null;
  setWindowFrame(windowID: string, frame: Rect, constrainBounds?: Rect): boolean;
  persistState(state: WorkspaceState): void;
  showDragOverlay?(overlay: OverlayState): void;
  hideOverlay?(): void;
  flashSnapFeedback?(display: DisplayInfo, layout: GridLayout, target: SnapTarget): void;
  flashToast?(display: DisplayInfo, title: string, subtitle: string): void;
  toggleGridEditor?(display: DisplayInfo, spaceID: string | null): void;
  /** Switches the compositor to the native desktop/workspace identified by `spaceID`. */
  switchToWorkspace?(spaceID: string): boolean;
  /**
   * Raises/unminimizes windows belonging to `assignedAppIDs` (and optionally minimizes/hides
   * other non-excluded windows when `hideOtherApps` is `true`).
   */
  applyWorkspaceAppVisibility?(
    assignedAppIDs: ReadonlySet<string>,
    hideOtherApps: boolean,
    excludedAppIDs: ReadonlySet<string>,
  ): void;
}

interface SnappedWindowEntry {
  readonly windowID: string;
  readonly appID: string;
  readonly displayID: string;
  readonly spaceID: string | null;
  readonly target: SnapTarget;
}

interface MoveDragSession {
  readonly window: ManagedWindowInfo;
  readonly initialFrame: Rect;
  isOverlayShowing: boolean;
  isCancelled: boolean;
  activeDisplay: DisplayInfo | null;
  activeTarget: SnapTarget | null;
  sweepAnchorTarget: SnapTarget | null;
}

interface ResizeDragSession {
  readonly window: ManagedWindowInfo;
  readonly initialFrame: Rect;
  readonly display: DisplayInfo;
  readonly spaceID: string | null;
  readonly baseLayout: GridLayout;
  latestLayout: GridLayout;
  readonly windowTarget: SnapTarget;
  readonly neighbors: SnappedWindowEntry[];
  movedColumnDivider: number | null;
  movedRowDivider: number | null;
  readonly movedSplitIDs: Set<string>;
}

// MARK: - Display Helpers

export function orderedDisplays(displays: readonly DisplayInfo[]): DisplayInfo[] {
  return [...displays].sort((a, b) => {
    if (Math.abs(a.frame.x - b.frame.x) > 1) return a.frame.x - b.frame.x;
    if (Math.abs(a.frame.y - b.frame.y) > 1) return a.frame.y - b.frame.y;
    return a.id.localeCompare(b.id);
  });
}

export function primaryDisplay(displays: readonly DisplayInfo[]): DisplayInfo | null {
  return displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
}

/** Returns `display.name`, appending a 1-based index when multiple connected displays share the same name. */
export function disambiguatedDisplayName(
  display: DisplayInfo,
  displays: readonly DisplayInfo[],
): string {
  const matching = displays.filter((d) => d.name === display.name);
  if (matching.length <= 1) return display.name;
  const idx = matching.findIndex((d) => d.id === display.id);
  return idx >= 0 ? `${display.name} (${idx + 1})` : display.name;
}

export function adjacentDisplay(
  displays: readonly DisplayInfo[],
  current: DisplayInfo,
  step: number,
): DisplayInfo | null {
  const sorted = orderedDisplays(displays);
  if (sorted.length <= 1) return null;
  const idx = sorted.findIndex((d) => d.id === current.id);
  if (idx === -1) return null;
  const nextIdx = (((idx + step) % sorted.length) + sorted.length) % sorted.length;
  return sorted[nextIdx] ?? null;
}

export function displayContainingPoint(
  displays: readonly DisplayInfo[],
  point: Point,
): DisplayInfo | null {
  return displays.find((d) => rectContainsPoint(d.frame, point)) ?? null;
}

export function displayForWindowFrame(
  displays: readonly DisplayInfo[],
  frame: Rect,
): DisplayInfo | null {
  const std = standardizeRect(frame);
  let best: DisplayInfo | null = null;
  let bestArea = 0;

  for (const display of displays) {
    const inter = rectIntersection(display.frame, std);
    if (inter) {
      const area = inter.width * inter.height;
      if (area > bestArea) {
        bestArea = area;
        best = display;
      }
    }
  }
  if (best) return best;

  const center = { x: rectMidX(std), y: rectMidY(std) };
  return displayContainingPoint(displays, center) ?? primaryDisplay(displays);
}

export function isTriggerModifierActive(
  trigger: DragTriggerModifier,
  modifiers: ModifierState,
): boolean {
  switch (trigger) {
    case "none":
      return true;
    case "super":
      return modifiers.super;
    case "shift":
      return modifiers.shift;
    case "alt":
      return modifiers.alt;
    case "control":
      return modifiers.control;
  }
}

export function isModifierPressed(
  modifier: Exclude<DragTriggerModifier, "none">,
  modifiers: ModifierState,
): boolean {
  switch (modifier) {
    case "super":
      return modifiers.super;
    case "shift":
      return modifiers.shift;
    case "alt":
      return modifiers.alt;
    case "control":
      return modifiers.control;
  }
}

/**
 * Shared platform-independent TesserGrid controller used by GNOME Shell, KDE KWin 6, and X11.
 */
export class TesserGridController {
  private _state: WorkspaceState;
  private readonly adapter: CompositorAdapter;
  private readonly frameHistory = new WindowFrameHistory<string>(20, 200);
  private readonly snappedWindows = new Map<string, SnappedWindowEntry>();
  private moveDrag: MoveDragSession | null = null;
  private resizeDrag: ResizeDragSession | null = null;
  private _isGridEditorOpen = false;

  constructor(initialState: WorkspaceState, adapter: CompositorAdapter) {
    this._state = initialState;
    this.adapter = adapter;
  }

  get state(): WorkspaceState {
    return this._state;
  }

  get defaultLayouts(): GridLayout[] {
    return getDefaultLayouts(this._state.layouts);
  }

  get customLayouts(): GridLayout[] {
    return getCustomLayouts(this._state.layouts);
  }

  get logicalWorkspaces(): readonly LogicalWorkspace[] {
    return this._state.logicalWorkspaces;
  }

  get activeLogicalWorkspace(): LogicalWorkspace | null {
    const activeID = this._state.activeLogicalWorkspaceID;
    if (!activeID) return null;
    return this._state.logicalWorkspaces.find((w) => w.id === activeID) ?? null;
  }

  /** Returns the user's custom name for `workspace` if set, otherwise its default label. */
  displayNameForWorkspace(workspace: WorkspaceInfo): string {
    return (
      customNameForSpace(this._state, workspace.id) ??
      customNameForSpace(this._state, `desktop-${workspace.index + 1}`) ??
      workspace.name
    );
  }

  /**
   * Returns the preferred human-readable workspace label for `displayID`:
   * prefers an active App Workspace name when set, otherwise the display's active Desktop name.
   */
  activeWorkspaceDisplayName(displayID?: string): string | null {
    const logical = this.activeLogicalWorkspace;
    if (logical) return logicalWorkspaceDisplayName(logical);
    const resolvedDisplayID = displayID ?? this.resolveActiveDisplay()?.id;
    const activeWS = this.adapter.getActiveWorkspace(resolvedDisplayID);
    if (!activeWS) return null;
    return this.displayNameForWorkspace(activeWS);
  }

  /**
   * Multi-monitor top-bar / menu-bar workspace indicator label.
   * Displays the active App Workspace name when set, or every monitor's active Desktop
   * deduplicated in left-to-right display order (e.g. `"Work · Docs"`).
   */
  menuBarWorkspaceLabel(): string | null {
    const logical = this.activeLogicalWorkspace;
    if (logical) return logicalWorkspaceDisplayName(logical);
    const ordered = orderedDisplays(this.adapter.getDisplays());
    if (ordered.length === 0) return this.activeWorkspaceDisplayName();

    const seenSpaceIDs = new Set<string>();
    const labels: string[] = [];
    for (const display of ordered) {
      const ws = this.adapter.getActiveWorkspace(display.id);
      if (!ws || seenSpaceIDs.has(ws.id)) continue;
      seenSpaceIDs.add(ws.id);
      labels.push(this.displayNameForWorkspace(ws));
    }
    return labels.length > 0 ? labels.join(" · ") : this.activeWorkspaceDisplayName();
  }

  // MARK: - Hybrid App Workspaces & Desktop Names / Shortcuts

  setCustomSpaceName(spaceID: string, name: string | null): void {
    const next = setCustomSpaceName(this._state, spaceID, name);
    if (next === this._state) return;
    this._state = next;
    this.adapter.persistState(this._state);
  }

  setSpaceShortcut(spaceID: string, binding: ShortcutBinding | null): void {
    let next = this._state;
    if (binding) {
      next = removeDuplicateShortcuts(next, binding, { spaceID });
    }
    next = setSpaceShortcut(next, spaceID, binding);
    this._state = next;
    this.adapter.persistState(this._state);
  }

  setShortcut(action: ShortcutAction, binding: ShortcutBinding | null): void {
    let next = this._state;
    if (binding) {
      next = removeDuplicateShortcuts(next, binding, { action });
    }
    const nextShortcuts = { ...next.settings.shortcuts };
    if (binding) {
      nextShortcuts[action] = binding;
    } else {
      delete nextShortcuts[action];
    }
    this._state = {
      ...next,
      settings: { ...next.settings, shortcuts: nextShortcuts },
    };
    this.adapter.persistState(this._state);
  }

  createLogicalWorkspace(input: CreateLogicalWorkspaceInput): LogicalWorkspace {
    const workspace = createLogicalWorkspace(input);
    let next = this._state;
    if (workspace.shortcut) {
      next = removeDuplicateShortcuts(next, workspace.shortcut, { workspaceID: workspace.id });
    }
    next = upsertLogicalWorkspace(next, workspace);
    this._state = next;
    this.adapter.persistState(this._state);
    return this._state.logicalWorkspaces.find((w) => w.id === workspace.id) ?? workspace;
  }

  updateLogicalWorkspace(workspace: LogicalWorkspace): void {
    let next = this._state;
    if (workspace.shortcut) {
      next = removeDuplicateShortcuts(next, workspace.shortcut, { workspaceID: workspace.id });
    }
    next = upsertLogicalWorkspace(next, workspace);
    this._state = next;
    this.adapter.persistState(this._state);
  }

  setLogicalWorkspaceShortcut(workspaceID: string, binding: ShortcutBinding | null): void {
    const existing = this._state.logicalWorkspaces.find((w) => w.id === workspaceID);
    if (!existing) return;
    let next = this._state;
    if (binding) {
      next = removeDuplicateShortcuts(next, binding, { workspaceID });
    }
    next = upsertLogicalWorkspace(next, { ...existing, shortcut: binding });
    this._state = next;
    this.adapter.persistState(this._state);
  }

  deleteLogicalWorkspace(workspaceID: string): boolean {
    const next = deleteLogicalWorkspace(this._state, workspaceID);
    if (!next) return false;
    this._state = next;
    this.adapter.persistState(this._state);
    return true;
  }

  clearActiveLogicalWorkspace(): void {
    const next = setActiveLogicalWorkspace(this._state, null);
    if (next === this._state) return;
    this._state = next;
    this.adapter.persistState(this._state);
  }

  /**
   * Activates a named App Workspace: applies its grid layout (if configured), raises its
   * assigned apps (optionally hiding/minimizing other non-excluded apps), and flashes toast feedback.
   */
  activateLogicalWorkspace(workspaceID: string, showFeedback = true): boolean {
    const workspace = this._state.logicalWorkspaces.find((w) => w.id === workspaceID);
    if (!workspace) return false;

    const targetDisplay = this.resolveActiveDisplay();
    this._state = setActiveLogicalWorkspace(this._state, workspace.id);

    let appliedLayout: GridLayout | null = null;
    if (workspace.layoutID) {
      const matched = this._state.layouts.find((l) => l.id === workspace.layoutID) ?? null;
      if (matched) {
        appliedLayout = matched;
        const spaceID = targetDisplay
          ? (this.adapter.getActiveWorkspace(targetDisplay.id)?.id ?? null)
          : null;
        this.selectLayout(matched.id, targetDisplay?.id, spaceID);
      } else {
        this.adapter.persistState(this._state);
      }
    } else {
      this.adapter.persistState(this._state);
    }

    const assignedSet = new Set(workspace.assignedAppIdentifiers);
    if (assignedSet.size > 0) {
      const excludedSet = new Set(this._state.settings.excludedAppIdentifiers);
      this.adapter.applyWorkspaceAppVisibility?.(
        assignedSet,
        workspace.hideOtherApps,
        excludedSet,
      );
    }

    if (showFeedback && targetDisplay) {
      const parts: string[] = [];
      if (appliedLayout) parts.push(appliedLayout.name);
      if (assignedSet.size > 0) {
        parts.push(assignedSet.size === 1 ? "1 app" : `${assignedSet.size} apps`);
      }
      this.adapter.flashToast?.(
        targetDisplay,
        logicalWorkspaceDisplayName(workspace),
        parts.join(" • "),
      );
    }
    return true;
  }

  /**
   * Switches the desktop environment to the native workspace/desktop identified by `spaceID`,
   * clearing any active App Workspace only when the desktop is already active or switching succeeds.
   */
  switchToDesktopWorkspace(spaceID: string, showFeedback = true): boolean {
    const targetDisplay = this.resolveActiveDisplay();
    const activeWS = this.adapter.getActiveWorkspace(targetDisplay?.id);
    const allWorkspaces = this.adapter.getWorkspaces?.(targetDisplay?.id) ?? [];
    const targetWS =
      allWorkspaces.find((w) => w.id === spaceID) ?? (activeWS?.id === spaceID ? activeWS : null);

    if (activeWS?.id === spaceID) {
      if (this._state.activeLogicalWorkspaceID !== null) {
        this._state = setActiveLogicalWorkspace(this._state, null);
        this.adapter.persistState(this._state);
      }
      if (showFeedback && targetDisplay) {
        const title = targetWS
          ? this.displayNameForWorkspace(targetWS)
          : (customNameForSpace(this._state, spaceID) ?? "Workspace");
        this.adapter.flashToast?.(targetDisplay, title, "Already active");
      }
      return true;
    }

    const switched = this.adapter.switchToWorkspace?.(spaceID) ?? false;
    if (!switched) return false;

    if (this._state.activeLogicalWorkspaceID !== null) {
      this._state = setActiveLogicalWorkspace(this._state, null);
      this.adapter.persistState(this._state);
    }

    if (showFeedback && targetDisplay) {
      const title = targetWS
        ? this.displayNameForWorkspace(targetWS)
        : (customNameForSpace(this._state, spaceID) ?? "Workspace");
      const layout = resolveLayoutForWorkspace(this._state, targetDisplay.id, spaceID);
      this.adapter.flashToast?.(targetDisplay, title, layout.name);
    }
    return true;
  }

  get isGridEditorOpen(): boolean {
    return this._isGridEditorOpen;
  }

  setGridEditorOpen(open: boolean): void {
    this._isGridEditorOpen = open;
  }

  replaceState(nextState: WorkspaceState, persist = true): void {
    this._state = nextState;
    if (persist) {
      this.adapter.persistState(this._state);
    }
  }

  isAppExcluded(appID: string | null | undefined): boolean {
    if (!appID) return false;
    const normalized = appID.trim().toLowerCase();
    return this._state.settings.excludedAppIdentifiers.some(
      (id) => id.trim().toLowerCase() === normalized,
    );
  }

  onWindowClosed(windowID: string): void {
    this.snappedWindows.delete(windowID);
    this.frameHistory.clear(windowID);
    if (this.moveDrag?.window.id === windowID) {
      this.cancelDrag();
    }
    if (this.resizeDrag?.window.id === windowID) {
      this.resizeDrag = null;
    }
  }

  activeLayoutForDisplay(displayID: string): GridLayout {
    const spaceID = this.adapter.getActiveWorkspace(displayID)?.id ?? null;
    return resolveLayoutForWorkspace(this._state, displayID, spaceID);
  }

  // MARK: - Shortcut Dispatch

  handleShortcutAction(action: ShortcutAction): void {
    switch (action) {
      case "moveLeft":
        this.moveFrontWindow("left", true);
        break;
      case "moveRight":
        this.moveFrontWindow("right", true);
        break;
      case "moveUp":
        this.moveFrontWindow("up", true);
        break;
      case "moveDown":
        this.moveFrontWindow("down", true);
        break;
      case "moveToNextDisplay":
        this.moveFrontWindowToAdjacentDisplay(1, true);
        break;
      case "moveToPreviousDisplay":
        this.moveFrontWindowToAdjacentDisplay(-1, true);
        break;
      case "expandLeft":
        this.expandFrontWindow("left", true);
        break;
      case "expandRight":
        this.expandFrontWindow("right", true);
        break;
      case "expandUp":
        this.expandFrontWindow("up", true);
        break;
      case "expandDown":
        this.expandFrontWindow("down", true);
        break;
      case "shrinkLeft":
        this.shrinkFrontWindow("left", true);
        break;
      case "shrinkRight":
        this.shrinkFrontWindow("right", true);
        break;
      case "shrinkUp":
        this.shrinkFrontWindow("up", true);
        break;
      case "shrinkDown":
        this.shrinkFrontWindow("down", true);
        break;
      case "snapFullGrid":
        this.snapFrontWindowFullGrid(true);
        break;
      case "undoLastSnap":
        this.undoLastSnap(true);
        break;
      case "toggleGridEditor": {
        const display = this.resolveActiveDisplay();
        if (display) {
          const spaceID = this.adapter.getActiveWorkspace(display.id)?.id ?? null;
          this.adapter.toggleGridEditor?.(display, spaceID);
        }
        break;
      }
      case "cycleNextLayout":
        this.cycleNextLayout(true);
        break;
      case "toggleLockGridLayout":
        this.toggleLockGridLayout(true);
        break;
    }
  }

  // MARK: - Window Snapping

  snapWindow(
    window: ManagedWindowInfo,
    target: SnapTarget,
    layout: GridLayout,
    display: DisplayInfo,
    spaceID: string | null,
    overrideUndoFrame?: Rect,
  ): boolean {
    if (this.isAppExcluded(window.appID)) return false;

    const clamped = clampTargetToLayout(layout, target);
    const targetFrame = rectForTarget(clamped, layout, display.workArea);
    const priorFrame = overrideUndoFrame ?? this.adapter.getWindowFrame(window.id) ?? window.frame;
    this.frameHistory.record(priorFrame, window.id);

    const applied = this.adapter.setWindowFrame(window.id, targetFrame, display.workArea);
    if (applied) {
      this.snappedWindows.set(window.id, {
        windowID: window.id,
        appID: window.appID,
        displayID: display.id,
        spaceID,
        target: clamped,
      });
    }
    return applied;
  }

  snapFrontWindow(target: SnapTarget, showFeedback = false): boolean {
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;
    const clamped = clampTargetToLayout(ctx.layout, target);
    const ok = this.snapWindow(ctx.window, clamped, ctx.layout, ctx.display, ctx.spaceID);
    if (ok && showFeedback) {
      this.adapter.flashSnapFeedback?.(ctx.display, ctx.layout, clamped);
    }
    return ok;
  }

  snapFrontWindowFullGrid(showFeedback = false): boolean {
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;
    return this.snapFrontWindow(getFullGridTarget(ctx.layout), showFeedback);
  }

  moveFrontWindow(direction: GridDirection, showFeedback = false): boolean {
    return this.transformFrontWindowTarget(showFeedback, (target, layout, bounds) =>
      movedTarget(target, direction, layout, bounds),
    );
  }

  expandFrontWindow(direction: GridDirection, showFeedback = false): boolean {
    return this.transformFrontWindowTarget(showFeedback, (target, layout, bounds) =>
      expandedTarget(target, direction, layout, bounds),
    );
  }

  shrinkFrontWindow(direction: GridDirection, showFeedback = false): boolean {
    return this.transformFrontWindowTarget(showFeedback, (target, layout, bounds) =>
      shrunkTarget(target, direction, layout, bounds),
    );
  }

  moveFrontWindowToAdjacentDisplay(step: number, showFeedback = false): boolean {
    const displays = this.adapter.getDisplays();
    const focused = this.focusedEligibleWindow();
    if (!focused) return false;

    const currentFrame = this.adapter.getWindowFrame(focused.id) ?? focused.frame;
    const sourceDisplay = displayForWindowFrame(displays, currentFrame) ?? primaryDisplay(displays);
    if (!sourceDisplay) return false;

    const destDisplay = adjacentDisplay(displays, sourceDisplay, step);
    if (!destDisplay) return false;

    const sourceSpaceID = this.adapter.getActiveWorkspace(sourceDisplay.id)?.id ?? null;
    const destSpaceID = this.adapter.getActiveWorkspace(destDisplay.id)?.id ?? null;
    const sourceLayout = resolveLayoutForWorkspace(this._state, sourceDisplay.id, sourceSpaceID);
    const destLayout = resolveLayoutForWorkspace(this._state, destDisplay.id, destSpaceID);

    const sourceTarget = nearestTarget(currentFrame, sourceLayout, sourceDisplay.workArea);
    let destTarget: SnapTarget;

    if (getLayoutKind(sourceLayout) === getLayoutKind(destLayout)) {
      destTarget = clampTargetToLayout(destLayout, sourceTarget);
    } else {
      const srcBounds = sourceDisplay.workArea;
      const dstBounds = destDisplay.workArea;
      const normX = srcBounds.width > 0 ? (currentFrame.x - srcBounds.x) / srcBounds.width : 0;
      const normY = srcBounds.height > 0 ? (currentFrame.y - srcBounds.y) / srcBounds.height : 0;
      const normW = srcBounds.width > 0 ? currentFrame.width / srcBounds.width : 0.5;
      const normH = srcBounds.height > 0 ? currentFrame.height / srcBounds.height : 0.5;
      const projected: Rect = {
        x: dstBounds.x + normX * dstBounds.width,
        y: dstBounds.y + normY * dstBounds.height,
        width: Math.max(1, normW * dstBounds.width),
        height: Math.max(1, normH * dstBounds.height),
      };
      destTarget = nearestTarget(projected, destLayout, dstBounds);
    }

    const ok = this.snapWindow(focused, destTarget, destLayout, destDisplay, destSpaceID);
    if (ok && showFeedback) {
      this.adapter.flashSnapFeedback?.(destDisplay, destLayout, destTarget);
    }
    return ok;
  }

  undoLastSnap(showFeedback = false): boolean {
    const focused = this.focusedEligibleWindow();
    if (!focused) return false;
    const previousFrame = this.frameHistory.popLast(focused.id);
    if (!previousFrame) return false;

    this.snappedWindows.delete(focused.id);
    const restored = this.adapter.setWindowFrame(focused.id, previousFrame);
    if (restored && showFeedback) {
      const display =
        displayForWindowFrame(this.adapter.getDisplays(), previousFrame) ??
        primaryDisplay(this.adapter.getDisplays());
      if (display) {
        this.adapter.flashToast?.(display, "Restored Window", focused.title || focused.appID);
      }
    }
    return restored;
  }

  // MARK: - Layout & Settings Mutations

  cycleNextLayout(showFeedback = false): void {
    if (this._isGridEditorOpen || this._state.layouts.length === 0) return;
    const targetDisplay = this.resolveActiveDisplay();
    if (!targetDisplay) return;
    const activeWorkspace = this.adapter.getActiveWorkspace(targetDisplay.id);
    const spaceID = activeWorkspace?.id ?? null;
    const current = resolveLayoutForWorkspace(this._state, targetDisplay.id, spaceID);
    const idx = this._state.layouts.findIndex((l) => l.id === current.id);
    const nextLayout = this._state.layouts[(Math.max(0, idx) + 1) % this._state.layouts.length]!;

    this.selectLayout(nextLayout.id, targetDisplay.id, spaceID);

    if (showFeedback) {
      const label = this.activeWorkspaceDisplayName(targetDisplay.id);
      const spacePrefix = label ? `${label} • ` : "";
      const summary = isMosaicLayout(nextLayout)
        ? `Dynamic Mosaic • ${getLayoutSummaryLabel(nextLayout)}`
        : `${getRowCount(nextLayout)} rows × ${getColumnCount(nextLayout)} columns`;
      this.adapter.flashToast?.(targetDisplay, nextLayout.name, `${spacePrefix}${summary}`);
    }
  }

  toggleLockGridLayout(showFeedback = false): boolean {
    const nextLocked = !this._state.settings.lockGridLayout;
    this._state = {
      ...this._state,
      settings: { ...this._state.settings, lockGridLayout: nextLocked },
    };
    this.adapter.persistState(this._state);

    if (showFeedback) {
      const display = this.resolveActiveDisplay();
      if (display) {
        this.adapter.flashToast?.(
          display,
          nextLocked ? "Grid Layout Locked" : "Grid Layout Unlocked",
          nextLocked
            ? "Dividers protected from accidental resize"
            : "Linked window resizing resumed",
        );
      }
    }
    return nextLocked;
  }

  selectLayout(layoutID: string, displayID?: string, spaceID?: string | null): boolean {
    const displays = this.adapter.getDisplays();
    const targetDisplay =
      (displayID ? displays.find((d) => d.id === displayID) : null) ??
      this.resolveActiveDisplay();
    const resolvedDisplayID = targetDisplay?.id ?? displayID ?? "primary";
    const previousLayout = resolveLayoutForWorkspace(this._state, resolvedDisplayID, spaceID);

    const assigned = assignLayout(this._state, layoutID, resolvedDisplayID, spaceID);
    if (!assigned) return false;

    // Keep fallback `defaultLayoutID` isolated so changing the primary monitor's grid
    // does not overwrite unassigned secondary monitors.
    this._state = assigned;
    this.adapter.persistState(this._state);

    const updatedLayout = resolveLayoutForWorkspace(this._state, resolvedDisplayID, spaceID);
    if (targetDisplay) {
      const activeSpaceID = this.adapter.getActiveWorkspace(targetDisplay.id)?.id ?? null;
      if (!spaceID || spaceID === activeSpaceID) {
        this.realignSnappedWindows(
          targetDisplay,
          spaceID ?? activeSpaceID,
          previousLayout,
          updatedLayout,
        );
      }
    }
    return true;
  }

  clearWorkspaceOverride(displayID: string, spaceID: string): void {
    const displays = this.adapter.getDisplays();
    const targetDisplay = displays.find((d) => d.id === displayID) ?? null;
    const previousLayout = resolveLayoutForWorkspace(this._state, displayID, spaceID);
    this._state = clearWorkspaceAssignment(this._state, displayID, spaceID);
    const updatedLayout = resolveLayoutForWorkspace(this._state, displayID, spaceID);
    this.adapter.persistState(this._state);

    if (targetDisplay && spaceID === (this.adapter.getActiveWorkspace(displayID)?.id ?? null)) {
      this.realignSnappedWindows(targetDisplay, spaceID, previousLayout, updatedLayout);
    }
  }

  saveLayout(layout: GridLayout, displayID: string, spaceID: string | null): void {
    const displays = this.adapter.getDisplays();
    const targetDisplay = displays.find((d) => d.id === displayID) ?? null;
    const previousLayout = resolveLayoutForWorkspace(this._state, displayID, spaceID);

    let next = upsertLayout(this._state, layout);
    const assigned = assignLayout(next, layout.id, displayID, spaceID);
    if (assigned) next = assigned;
    this._state = next;
    this.adapter.persistState(this._state);

    if (targetDisplay) {
      const activeSpaceID = this.adapter.getActiveWorkspace(displayID)?.id ?? null;
      if (!spaceID || spaceID === activeSpaceID) {
        this.realignSnappedWindows(
          targetDisplay,
          spaceID ?? activeSpaceID,
          previousLayout,
          layout,
        );
      }
    }
  }

  /** Saves `layout` in place without altering monitor/workspace assignments. */
  saveLayoutOnly(layout: GridLayout, displayID: string, spaceID: string | null): void {
    const displays = this.adapter.getDisplays();
    const targetDisplay = displays.find((d) => d.id === displayID) ?? null;
    const previousLayout = resolveLayoutForWorkspace(this._state, displayID, spaceID);

    this._state = upsertLayout(this._state, layout);
    this.adapter.persistState(this._state);

    if (targetDisplay && previousLayout.id === layout.id) {
      const activeSpaceID = this.adapter.getActiveWorkspace(displayID)?.id ?? null;
      if (!spaceID || spaceID === activeSpaceID) {
        this.realignSnappedWindows(
          targetDisplay,
          spaceID ?? activeSpaceID,
          previousLayout,
          layout,
        );
      }
    }
  }

  /** Resets all preferences back to factory defaults while keeping layouts and assignments. */
  resetAllSettingsToDefaults(): void {
    this._state = resetSettingsToDefaults(this._state);
    this.adapter.persistState(this._state);
  }

  /** Resets all grid layouts and monitor/workspace assignments back to built-in starter presets, keeping settings. */
  resetAllLayoutsToDefaults(): readonly GridLayout[] {
    this._state = resetLayoutsToDefaults(this._state);
    this.adapter.persistState(this._state);
    return this._state.layouts;
  }

  removeLayout(layoutID: string): boolean {
    const next = deleteLayout(this._state, layoutID);
    if (!next) return false;
    this._state = next;
    this.adapter.persistState(this._state);
    return true;
  }

  mutateActiveLayout(mutator: (layout: GridLayout) => GridLayout | null): boolean {
    const display = this.resolveActiveDisplay();
    if (!display) return false;
    const spaceID = this.adapter.getActiveWorkspace(display.id)?.id ?? null;
    const current = resolveLayoutForWorkspace(this._state, display.id, spaceID);
    const updated = mutator(current);
    if (!updated || layoutsEqual(current, updated)) return false;
    this.saveLayout(updated, display.id, spaceID);
    return true;
  }

  addTrackToActiveLayout(axis: TrackAxis): boolean {
    return this.mutateActiveLayout((layout) => addTrack(layout, axis));
  }

  removeTrackFromActiveLayout(axis: TrackAxis): boolean {
    return this.mutateActiveLayout((layout) => removeTrack(layout, axis));
  }

  equalizeActiveLayout(): boolean {
    return this.mutateActiveLayout((layout) => equalizeLayout(layout));
  }

  setActiveWindowGap(gap: number): boolean {
    if (!Number.isFinite(gap)) return false;
    const clamped = Math.min(Math.max(gap, 0), 48);
    return this.mutateActiveLayout((layout) => ({ ...layout, cellGap: clamped }));
  }

  setActiveOuterMargin(margin: number): boolean {
    if (!Number.isFinite(margin)) return false;
    const clamped = Math.min(Math.max(margin, 0), 48);
    return this.mutateActiveLayout((layout) => ({ ...layout, outerMargin: clamped }));
  }

  // MARK: - Interactive Drag-to-Snap Session Engine

  beginMoveDrag(window: ManagedWindowInfo): boolean {
    this.cancelDrag();
    if (!this._state.settings.enableDragToSnap || this.isAppExcluded(window.appID)) {
      return false;
    }
    const initialFrame = this.adapter.getWindowFrame(window.id) ?? window.frame;
    this.moveDrag = {
      window,
      initialFrame,
      isOverlayShowing: false,
      isCancelled: false,
      activeDisplay: null,
      activeTarget: null,
      sweepAnchorTarget: null,
    };
    return true;
  }

  updateMoveDrag(pointer: Point, modifiers: ModifierState): void {
    const session = this.moveDrag;
    if (!session || session.isCancelled) return;

    const settings = this._state.settings;
    if (!settings.enableDragToSnap || !isTriggerModifierActive(settings.dragTrigger, modifiers)) {
      if (session.isOverlayShowing) {
        this.adapter.hideOverlay?.();
        session.isOverlayShowing = false;
        session.activeTarget = null;
        session.sweepAnchorTarget = null;
      }
      return;
    }

    const displays = this.adapter.getDisplays();
    const display = displayContainingPoint(displays, pointer) ?? primaryDisplay(displays);
    if (!display) return;

    const workspace = this.adapter.getActiveWorkspace(display.id);
    const layout = resolveLayoutForWorkspace(this._state, display.id, workspace?.id ?? null);
    if (session.activeDisplay?.id !== display.id) {
      session.sweepAnchorTarget = null;
      session.activeTarget = null;
    }

    const sweep = resolveSecondarySweepModifier(settings.dragTrigger, settings.sweepModifier);
    const isSweeping = isModifierPressed(sweep.modifier, modifiers);

    let resolvedTarget: SnapTarget | null = null;
    if (isSweeping) {
      const singleTile = hitTestTarget(pointer, layout, display.workArea, 0, true);
      if (!session.sweepAnchorTarget) {
        session.sweepAnchorTarget = session.activeTarget ?? singleTile;
      }
      if (session.sweepAnchorTarget && singleTile) {
        resolvedTarget = unionTarget(
          session.sweepAnchorTarget,
          singleTile,
          layout,
          display.workArea,
        );
      } else {
        resolvedTarget = singleTile;
      }
    } else {
      session.sweepAnchorTarget = null;
      const threshold = settings.enableDividerAutoSpan ? settings.dividerSpanThreshold : 0;
      resolvedTarget = hitTestTarget(pointer, layout, display.workArea, threshold, true);
    }

    const targetChanged = !snapTargetsEqual(session.activeTarget, resolvedTarget);
    const displayChanged = session.activeDisplay?.id !== display.id;
    session.activeDisplay = display;
    session.activeTarget = resolvedTarget;

    if (!session.isOverlayShowing || targetChanged || displayChanged || isSweeping) {
      session.isOverlayShowing = true;
      this.adapter.showDragOverlay?.({
        display,
        layout,
        highlightedTarget: resolvedTarget,
        isSweepSpanning: isSweeping,
        triggerModifier: settings.dragTrigger,
        sweepModifierLabel: sweep.label,
        workspaceName: this.activeWorkspaceDisplayName(display.id),
        isGridLocked: settings.lockGridLayout,
      });
    }
  }

  endMoveDrag(modifiers: ModifierState): boolean {
    const session = this.moveDrag;
    this.moveDrag = null;
    this.adapter.hideOverlay?.();

    if (!session || session.isCancelled || !session.isOverlayShowing) return false;
    const settings = this._state.settings;
    if (!settings.enableDragToSnap || !isTriggerModifierActive(settings.dragTrigger, modifiers)) {
      return false;
    }
    if (!session.activeDisplay || !session.activeTarget) return false;

    const spaceID = this.adapter.getActiveWorkspace(session.activeDisplay.id)?.id ?? null;
    const layout = resolveLayoutForWorkspace(this._state, session.activeDisplay.id, spaceID);
    return this.snapWindow(
      session.window,
      session.activeTarget,
      layout,
      session.activeDisplay,
      spaceID,
      session.initialFrame,
    );
  }

  cancelDrag(): void {
    if (this.moveDrag) {
      this.moveDrag.isCancelled = true;
      this.moveDrag = null;
      this.adapter.hideOverlay?.();
    }
    this.resizeDrag = null;
  }

  // MARK: - Interactive Linked Window Resize Engine

  beginResizeDrag(window: ManagedWindowInfo, modifiers: ModifierState): boolean {
    this.resizeDrag = null;
    const settings = this._state.settings;
    if (
      !settings.enableLinkedWindowResizing ||
      settings.lockGridLayout ||
      this.isAppExcluded(window.appID) ||
      this.shouldSuppressLinkedResize(modifiers)
    ) {
      return false;
    }

    const initialFrame = this.adapter.getWindowFrame(window.id) ?? window.frame;
    const displays = this.adapter.getDisplays();
    const display = displayForWindowFrame(displays, initialFrame);
    if (!display) return false;

    const spaceID = this.adapter.getActiveWorkspace(display.id)?.id ?? null;
    const layout = resolveLayoutForWorkspace(this._state, display.id, spaceID);
    const windowTarget = this.resolveSnappedTarget(window.id, initialFrame, display, spaceID, layout);
    if (!windowTarget) return false;

    const neighbors = this.alignedSnappedWindows(display, spaceID, layout, window.id);
    this.resizeDrag = {
      window,
      initialFrame,
      display,
      spaceID,
      baseLayout: layout,
      latestLayout: layout,
      windowTarget,
      neighbors,
      movedColumnDivider: null,
      movedRowDivider: null,
      movedSplitIDs: new Set<string>(),
    };
    return true;
  }

  updateResizeDrag(liveFrame: Rect, modifiers: ModifierState): boolean {
    const session = this.resizeDrag;
    if (!session) return false;
    if (this._state.settings.lockGridLayout || this.shouldSuppressLinkedResize(modifiers)) {
      return false;
    }

    const result = applyTargetResize(
      session.initialFrame,
      liveFrame,
      session.windowTarget,
      session.baseLayout,
      session.display.workArea,
    );
    if (!result || layoutsEqual(result.updatedLayout, session.latestLayout)) {
      return false;
    }

    session.latestLayout = result.updatedLayout;
    if (result.movedColumnDivider !== null) {
      session.movedColumnDivider = result.movedColumnDivider;
    }
    if (result.movedRowDivider !== null) {
      session.movedRowDivider = result.movedRowDivider;
    }
    for (const splitID of result.movedSplitIDs) {
      session.movedSplitIDs.add(splitID);
    }

    const aggregate: LinkedResizeResult = {
      updatedLayout: result.updatedLayout,
      movedColumnDivider: session.movedColumnDivider,
      movedRowDivider: session.movedRowDivider,
      movedSplitIDs: Array.from(session.movedSplitIDs),
    };

    for (const neighbor of session.neighbors) {
      if (targetAffectedByResize(neighbor.target, aggregate, session.baseLayout)) {
        const frame = rectForTarget(
          neighbor.target,
          result.updatedLayout,
          session.display.workArea,
        );
        this.adapter.setWindowFrame(neighbor.windowID, frame, session.display.workArea);
      }
    }

    this.applyLiveLayoutUpdate(result.updatedLayout, session.display.id, session.spaceID, false);
    return true;
  }

  endResizeDrag(finalFrame?: Rect, modifiers?: ModifierState): boolean {
    const session = this.resizeDrag;
    if (!session) return false;
    if (finalFrame && modifiers) {
      this.updateResizeDrag(finalFrame, modifiers);
    }
    this.resizeDrag = null;

    if (
      !this._state.settings.lockGridLayout &&
      !layoutsEqual(session.latestLayout, session.baseLayout)
    ) {
      this.applyLiveLayoutUpdate(session.latestLayout, session.display.id, session.spaceID, true);
      return true;
    }
    return false;
  }

  // MARK: - Private Helpers

  private shouldSuppressLinkedResize(modifiers: ModifierState): boolean {
    const settings = this._state.settings;
    if (settings.lockGridLayout) return true;
    const sweep = resolveSecondarySweepModifier(settings.dragTrigger, settings.sweepModifier);
    if (isModifierPressed(sweep.modifier, modifiers)) return true;
    if (
      settings.enableDragToSnap &&
      settings.dragTrigger !== "none" &&
      isTriggerModifierActive(settings.dragTrigger, modifiers)
    ) {
      return true;
    }
    return false;
  }

  private applyLiveLayoutUpdate(
    updatedLayout: GridLayout,
    displayID: string,
    spaceID: string | null,
    persist: boolean,
  ): void {
    let next = upsertLayout(this._state, updatedLayout);
    const assigned = assignLayout(next, updatedLayout.id, displayID, spaceID);
    if (assigned) next = assigned;
    this._state = next;
    if (persist) {
      this.adapter.persistState(this._state);
    }
  }

  private focusedEligibleWindow(): ManagedWindowInfo | null {
    const win = this.adapter.getFocusedWindow();
    if (!win || this.isAppExcluded(win.appID)) return null;
    return win;
  }

  private resolveActiveDisplay(): DisplayInfo | null {
    const displays = this.adapter.getDisplays();
    const focused = this.adapter.getFocusedWindow();
    if (focused) {
      const frame = this.adapter.getWindowFrame(focused.id) ?? focused.frame;
      return displayForWindowFrame(displays, frame) ?? primaryDisplay(displays);
    }
    return primaryDisplay(displays);
  }

  private resolveFocusedContext(): {
    window: ManagedWindowInfo;
    frame: Rect;
    display: DisplayInfo;
    spaceID: string | null;
    layout: GridLayout;
  } | null {
    const window = this.focusedEligibleWindow();
    if (!window) return null;
    const frame = this.adapter.getWindowFrame(window.id) ?? window.frame;
    const displays = this.adapter.getDisplays();
    const display = displayForWindowFrame(displays, frame) ?? primaryDisplay(displays);
    if (!display) return null;
    const spaceID = this.adapter.getActiveWorkspace(display.id)?.id ?? null;
    const layout = resolveLayoutForWorkspace(this._state, display.id, spaceID);
    return { window, frame, display, spaceID, layout };
  }

  private transformFrontWindowTarget(
    showFeedback: boolean,
    transform: (target: SnapTarget, layout: GridLayout, bounds: Rect) => SnapTarget,
  ): boolean {
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;
    const currentTarget = nearestTarget(ctx.frame, ctx.layout, ctx.display.workArea);
    const nextTarget = transform(currentTarget, ctx.layout, ctx.display.workArea);
    const ok = this.snapWindow(ctx.window, nextTarget, ctx.layout, ctx.display, ctx.spaceID);
    if (ok && showFeedback) {
      this.adapter.flashSnapFeedback?.(ctx.display, ctx.layout, nextTarget);
    }
    return ok;
  }

  private resolveSnappedTarget(
    windowID: string,
    initialFrame: Rect,
    display: DisplayInfo,
    spaceID: string | null,
    layout: GridLayout,
    tolerance = 24,
  ): SnapTarget | null {
    const tracked = this.snappedWindows.get(windowID);
    if (
      tracked &&
      tracked.displayID === display.id &&
      (spaceID === null || tracked.spaceID === null || tracked.spaceID === spaceID)
    ) {
      const clamped = clampTargetToLayout(layout, tracked.target);
      const expected = rectForTarget(clamped, layout, display.workArea);
      if (framesAlign(initialFrame, expected, tolerance)) {
        return clamped;
      }
    }

    const inferred = nearestTarget(initialFrame, layout, display.workArea);
    const expected = rectForTarget(inferred, layout, display.workArea);
    if (framesAlign(initialFrame, expected, Math.min(tolerance, 16))) {
      return inferred;
    }
    return null;
  }

  private alignedSnappedWindows(
    display: DisplayInfo,
    spaceID: string | null,
    layout: GridLayout,
    excludingWindowID?: string,
    tolerance = 28,
  ): SnappedWindowEntry[] {
    const aligned: SnappedWindowEntry[] = [];
    const stale: string[] = [];

    for (const [winID, entry] of this.snappedWindows.entries()) {
      if (winID === excludingWindowID || entry.displayID !== display.id) continue;
      if (spaceID && entry.spaceID && entry.spaceID !== spaceID) continue;
      if (this.isAppExcluded(entry.appID)) continue;

      const liveFrame = this.adapter.getWindowFrame(winID);
      if (!liveFrame) {
        stale.push(winID);
        continue;
      }
      const expected = rectForTarget(entry.target, layout, display.workArea);
      if (framesAlign(liveFrame, expected, tolerance)) {
        aligned.push(entry);
      }
    }

    for (const winID of stale) {
      this.snappedWindows.delete(winID);
    }
    return aligned;
  }

  private realignSnappedWindows(
    display: DisplayInfo,
    spaceID: string | null,
    previousLayout: GridLayout,
    updatedLayout: GridLayout,
  ): void {
    const aligned = this.alignedSnappedWindows(display, spaceID, previousLayout);
    const kindChanged = getLayoutKind(previousLayout) !== getLayoutKind(updatedLayout);

    for (const entry of aligned) {
      const liveFrame = this.adapter.getWindowFrame(entry.windowID);
      const mappedTarget =
        kindChanged && liveFrame
          ? nearestTarget(liveFrame, updatedLayout, display.workArea)
          : clampTargetToLayout(updatedLayout, entry.target);
      const targetFrame = rectForTarget(mappedTarget, updatedLayout, display.workArea);
      this.adapter.setWindowFrame(entry.windowID, targetFrame, display.workArea);
      this.snappedWindows.set(entry.windowID, {
        ...entry,
        spaceID: spaceID ?? entry.spaceID,
        target: mappedTarget,
      });
    }
  }
}
