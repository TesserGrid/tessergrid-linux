import {
  centeredRect,
  dwindleLayout,
  expandedTarget,
  halfTarget,
  movedTarget,
  nearestTarget,
  neighborIndex,
  quarterTarget,
  rectForTarget,
  resolveTiles,
  shrunkTarget,
  tileTarget,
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
  type Size,
  framesAlign,
  rectContainsPoint,
  rectIntersection,
  rectMaxX,
  rectMaxY,
  rectMidX,
  rectMidY,
  rectMinX,
  rectMinY,
  roundCoord,
  standardizeRect,
} from "../geometry/rect.js";
import { hitTestTarget } from "../geometry/zoneHitTester.js";
import { t } from "../i18n/localization.js";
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
import {
  type ResolvedTile,
  type SnapTarget,
  snapTargetsEqual,
  tileSnapTarget,
} from "../models/gridTile.js";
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
  type CreateWindowRuleInput,
  type WindowRule,
  createWindowRule,
} from "../models/windowRule.js";
import {
  type WorkspaceState,
  assignLayout,
  clearWorkspaceAssignment,
  customNameForSpace,
  deleteLayout,
  deleteLogicalWorkspace,
  deleteWindowRule,
  matchingWindowRule,
  removeDuplicateShortcuts,
  resetLayoutsToDefaults,
  resetSettingsToDefaults,
  resolveLayoutForWorkspace,
  setActiveLogicalWorkspace,
  setCustomSpaceName,
  setSpaceMoveShortcut,
  setSpaceShortcut,
  upsertLayout,
  upsertLogicalWorkspace,
  upsertWindowRule,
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
  /** When `false`, indicates a dialog/utility/floating window skipped by automatic tiling. Defaults to `true`. */
  readonly isStandardWindow?: boolean;
}

/** Outcome of a directional window focus request. */
export type FocusNeighborResult = "focused" | "noNeighbor" | "failed";

/** Cooperative cancellation token passed to queued directional focus operations. */
export interface FocusCancellationToken {
  readonly cancelled: boolean;
  onCancel(callback: () => void): void;
}

/** Snapshot of visible standard window IDs on one display/workspace for automatic tiling. */
export interface AutomaticMembership {
  readonly spaceID: string | null;
  readonly windowIDs: ReadonlySet<string>;
}

/**
 * Returns `true` when `current` represents an actual window membership change within the same
 * workspace/desktop compared to `previous` (ignoring initial baselines, empty sets, reordering,
 * and workspace/desktop switches).
 */
export function shouldAutomaticallyTile(
  current: AutomaticMembership,
  previous: AutomaticMembership | undefined,
): boolean {
  if (!previous || previous.spaceID !== current.spaceID) return false;
  if (current.windowIDs.size === 0) return false;
  if (current.windowIDs.size !== previous.windowIDs.size) return true;
  for (const id of current.windowIDs) {
    if (!previous.windowIDs.has(id)) return true;
  }
  return false;
}

/**
 * Filters `tiles` to exclude tiles substantially overlapped by `reservedFrames` (e.g. windows
 * governed by per-app rules), tolerating touching edges and minor rounding spillover (`<= overlapTolerance`).
 */
export function availableTilesReservingFrames(
  tiles: readonly ResolvedTile[],
  reservedFrames: readonly Rect[],
  overlapTolerance = 4.0,
): ResolvedTile[] {
  const standardizedFrames = reservedFrames.map(standardizeRect);
  return tiles.filter((tile) => {
    const tileRect = standardizeRect(tile.rect);
    return !standardizedFrames.some((frame) => {
      const overlap = rectIntersection(tileRect, frame);
      return (
        overlap !== null &&
        overlap.width > overlapTolerance &&
        overlap.height > overlapTolerance
      );
    });
  });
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
  readonly overlayOpacity: number;
}

export interface QuickSnapOverlayState {
  readonly display: DisplayInfo;
  readonly layout: GridLayout;
  readonly highlightedTarget: SnapTarget | null;
  readonly workspaceName: string | null;
  readonly windowAppName: string | null;
  readonly overlayOpacity: number;
}

/** Platform bridge implemented by GNOME Shell, KDE KWin 6, and X11 adapters. */
export interface CompositorAdapter {
  getDisplays(): DisplayInfo[];
  getActiveWorkspace(displayID?: string): WorkspaceInfo | null;
  getWorkspaces?(displayID?: string): WorkspaceInfo[];
  getFocusedWindow(): ManagedWindowInfo | null;
  /** Enumerates visible, resizable standard windows on `displayID` in front-to-back z-order. */
  getVisibleWindows?(displayID: string): ManagedWindowInfo[];
  /** Activates/focuses the window identified by `windowID`, resolving to `true` once focused. */
  focusWindow?(windowID: string): boolean | Promise<boolean>;
  getWindowFrame(windowID: string): Rect | null;
  setWindowFrame(windowID: string, frame: Rect, constrainBounds?: Rect): boolean;
  /** Optional platform timer hook (e.g. GLib.timeout_add or QML Timer) for debounced automatic tiling. */
  scheduleTimer?(delayMs: number, callback: () => void): unknown;
  /** Cancels a timer handle returned by `scheduleTimer`. */
  cancelTimer?(handle: unknown): void;
  /** Returns `true` while the user is actively dragging/interacting with a window outside `beginMoveDrag`. */
  isPointerDragActive?(): boolean;
  persistState(state: WorkspaceState): void;
  showDragOverlay?(overlay: OverlayState): void;
  hideOverlay?(): void;
  showQuickSnapOverlay?(overlay: QuickSnapOverlayState): void;
  hideQuickSnapOverlay?(): void;
  flashSnapFeedback?(display: DisplayInfo, layout: GridLayout, target: SnapTarget): void;
  flashToast?(display: DisplayInfo, title: string, subtitle: string): void;
  toggleGridEditor?(display: DisplayInfo, spaceID: string | null): void;
  /** Switches the compositor to the native desktop/workspace identified by `spaceID`. */
  switchToWorkspace?(spaceID: string): boolean;
  /** Moves `windowID` to the native desktop/workspace identified by `spaceID`. */
  moveWindowToWorkspace?(windowID: string, spaceID: string, follow: boolean): boolean;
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
  /** Pre-snap window size preserved across consecutive snaps for Drag-to-Unsnap restoration. */
  readonly originalSize: Size | null;
}

interface MoveDragSession {
  readonly window: ManagedWindowInfo;
  readonly initialFrame: Rect;
  readonly startedAtMs: number;
  isOverlayShowing: boolean;
  isCancelled: boolean;
  isEdgeOverlayTriggered: boolean;
  edgeSnapDirection: GridDirection | null;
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

const MAX_SNAPPED_WINDOW_ENTRIES = 256;
const MAX_RULE_APPLIED_WINDOW_IDS = 512;
const AUTOMATIC_TILING_DEBOUNCE_MS = 300;

interface MutableFocusToken extends FocusCancellationToken {
  cancelled: boolean;
  readonly callbacks: Array<() => void>;
}

function createFocusToken(): MutableFocusToken {
  const token: MutableFocusToken = {
    cancelled: false,
    callbacks: [],
    onCancel(callback: () => void) {
      if (token.cancelled) {
        callback();
      } else {
        token.callbacks.push(callback);
      }
    },
  };
  return token;
}

function cancelFocusToken(token: MutableFocusToken): void {
  if (token.cancelled) return;
  token.cancelled = true;
  const cbs = token.callbacks.splice(0, token.callbacks.length);
  for (const cb of cbs) {
    try {
      cb();
    } catch {
      // Ignore cancellation callback errors
    }
  }
}

function projectFrameBetweenRects(frame: Rect, srcBounds: Rect, dstBounds: Rect): Rect {
  const normX = srcBounds.width > 0 ? (frame.x - srcBounds.x) / srcBounds.width : 0;
  const normY = srcBounds.height > 0 ? (frame.y - srcBounds.y) / srcBounds.height : 0;
  const normW = srcBounds.width > 0 ? frame.width / srcBounds.width : 0.5;
  const normH = srcBounds.height > 0 ? frame.height / srcBounds.height : 0.5;
  return {
    x: dstBounds.x + normX * dstBounds.width,
    y: dstBounds.y + normY * dstBounds.height,
    width: Math.max(1, normW * dstBounds.width),
    height: Math.max(1, normH * dstBounds.height),
  };
}

function directionalSwapScore(origin: Rect, candidate: Rect, direction: GridDirection): number {
  switch (direction) {
    case "left": {
      const primaryGap = Math.max(0, rectMinX(origin) - rectMaxX(candidate));
      const overlap = Math.max(
        0,
        Math.min(rectMaxY(origin), rectMaxY(candidate)) -
          Math.max(rectMinY(origin), rectMinY(candidate)),
      );
      const perp = Math.abs(rectMidY(origin) - rectMidY(candidate));
      return primaryGap * 4.0 + (overlap > 0 ? perp * 0.25 : perp * 2.0 + 500);
    }
    case "right": {
      const primaryGap = Math.max(0, rectMinX(candidate) - rectMaxX(origin));
      const overlap = Math.max(
        0,
        Math.min(rectMaxY(origin), rectMaxY(candidate)) -
          Math.max(rectMinY(origin), rectMinY(candidate)),
      );
      const perp = Math.abs(rectMidY(origin) - rectMidY(candidate));
      return primaryGap * 4.0 + (overlap > 0 ? perp * 0.25 : perp * 2.0 + 500);
    }
    case "up": {
      const primaryGap = Math.max(0, rectMinY(origin) - rectMaxY(candidate));
      const overlap = Math.max(
        0,
        Math.min(rectMaxX(origin), rectMaxX(candidate)) -
          Math.max(rectMinX(origin), rectMinX(candidate)),
      );
      const perp = Math.abs(rectMidX(origin) - rectMidX(candidate));
      return primaryGap * 4.0 + (overlap > 0 ? perp * 0.25 : perp * 2.0 + 500);
    }
    case "down": {
      const primaryGap = Math.max(0, rectMinY(candidate) - rectMaxY(origin));
      const overlap = Math.max(
        0,
        Math.min(rectMaxX(origin), rectMaxX(candidate)) -
          Math.max(rectMinX(origin), rectMinX(candidate)),
      );
      const perp = Math.abs(rectMidX(origin) - rectMidX(candidate));
      return primaryGap * 4.0 + (overlap > 0 ? perp * 0.25 : perp * 2.0 + 500);
    }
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
  private readonly ruleAppliedWindowIDs = new Set<string>();
  private moveDrag: MoveDragSession | null = null;
  private resizeDrag: ResizeDragSession | null = null;
  private _isGridEditorOpen = false;
  private _isQuickSnapOverlayOpen = false;
  private quickSnapContext: {
    window: ManagedWindowInfo;
    display: DisplayInfo;
    spaceID: string | null;
    layout: GridLayout;
  } | null = null;
  private focusSession = 0;
  private focusTail: Promise<void> = Promise.resolve();
  private readonly activeFocusTokens = new Set<MutableFocusToken>();
  private readonly automaticMembership = new Map<string, AutomaticMembership>();
  private automaticTilingTimer: unknown = null;

  constructor(initialState: WorkspaceState, adapter: CompositorAdapter) {
    this._state = initialState;
    this.adapter = adapter;
    if (this._state.settings.automaticTiling && !this._state.settings.isPaused) {
      this.resetAutomaticMembership();
    }
  }

  dispose(): void {
    this.cancelAllFocusTasks();
    this.cancelAutomaticTilingTimer();
    this.cancelDrag();
    this.dismissQuickSnapOverlay();
  }

  get automaticTiling(): boolean {
    return this._state.settings.automaticTiling;
  }

  setAutomaticTiling(enabled: boolean): void {
    if (this._state.settings.automaticTiling === enabled) return;
    this._state = {
      ...this._state,
      settings: { ...this._state.settings, automaticTiling: enabled },
    };
    this.adapter.persistState(this._state);
    this.resetAutomaticMembership();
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

  get isPaused(): boolean {
    return this._state.settings.isPaused;
  }

  get windowRules(): readonly WindowRule[] {
    return this._state.windowRules;
  }

  get isQuickSnapOverlayOpen(): boolean {
    return this._isQuickSnapOverlayOpen;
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

  setSpaceMoveShortcut(spaceID: string, binding: ShortcutBinding | null): void {
    let next = this._state;
    if (binding) {
      next = removeDuplicateShortcuts(next, binding, { spaceMoveID: spaceID });
    }
    next = setSpaceMoveShortcut(next, spaceID, binding);
    this._state = next;
    this.adapter.persistState(this._state);
  }

  setShortcut(action: ShortcutAction, binding: ShortcutBinding | null): void {
    let next = this._state;
    if (binding) {
      next = removeDuplicateShortcuts(next, binding, { action });
    }
    const nextShortcuts = { ...next.settings.shortcuts };
    const nextCleared = new Set<ShortcutAction>(next.settings.clearedShortcutActions);
    if (binding) {
      nextShortcuts[action] = binding;
      nextCleared.delete(action);
    } else {
      delete nextShortcuts[action];
      nextCleared.add(action);
    }
    this._state = {
      ...next,
      settings: {
        ...next.settings,
        shortcuts: nextShortcuts,
        clearedShortcutActions: Array.from(nextCleared),
      },
    };
    this.adapter.persistState(this._state);
  }

  createLogicalWorkspace(input: CreateLogicalWorkspaceInput): LogicalWorkspace {
    const workspace = createLogicalWorkspace(input);
    let next = this._state;
    if (workspace.shortcut) {
      next = removeDuplicateShortcuts(next, workspace.shortcut, { workspaceID: workspace.id });
    }
    if (workspace.moveWindowShortcut) {
      next = removeDuplicateShortcuts(next, workspace.moveWindowShortcut, {
        workspaceMoveID: workspace.id,
      });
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
    if (workspace.moveWindowShortcut) {
      next = removeDuplicateShortcuts(next, workspace.moveWindowShortcut, {
        workspaceMoveID: workspace.id,
      });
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

  setLogicalWorkspaceMoveShortcut(workspaceID: string, binding: ShortcutBinding | null): void {
    const existing = this._state.logicalWorkspaces.find((w) => w.id === workspaceID);
    if (!existing) return;
    let next = this._state;
    if (binding) {
      next = removeDuplicateShortcuts(next, binding, { workspaceMoveID: workspaceID });
    }
    next = upsertLogicalWorkspace(next, { ...existing, moveWindowShortcut: binding });
    this._state = next;
    this.adapter.persistState(this._state);
  }

  // MARK: - Per-App Auto-Snap Rules

  createWindowRule(input: CreateWindowRuleInput): WindowRule {
    const rule = createWindowRule(input);
    this._state = upsertWindowRule(this._state, rule);
    this.adapter.persistState(this._state);
    return this._state.windowRules.find((r) => r.id === rule.id) ?? rule;
  }

  updateWindowRule(rule: WindowRule): void {
    this._state = upsertWindowRule(this._state, rule);
    this.adapter.persistState(this._state);
  }

  deleteWindowRule(ruleID: string): boolean {
    const next = deleteWindowRule(this._state, ruleID);
    if (!next) return false;
    this._state = next;
    this.adapter.persistState(this._state);
    return true;
  }

  /**
   * Evaluates per-app auto-snap rules for a newly opened window without overriding
   * already-processed windows, paused mode, or excluded apps.
   */
  applyMatchingRuleToWindow(window: ManagedWindowInfo): boolean {
    if (this._state.settings.isPaused) return false;
    if (this.isAppExcluded(window.appID)) return false;
    if (window.isResizable === false) return false;
    if (this.ruleAppliedWindowIDs.has(window.id)) return false;

    const rule = matchingWindowRule(this._state, window.appID, window.title);
    if (!rule) return false;

    const displays = this.adapter.getDisplays();
    const frame = this.adapter.getWindowFrame(window.id) ?? window.frame;
    const targetDisplay =
      (rule.displayID ? displays.find((d) => d.id === rule.displayID) : null) ??
      displayForWindowFrame(displays, frame) ??
      primaryDisplay(displays);
    if (!targetDisplay) return false;

    const spaceID = this.adapter.getActiveWorkspace(targetDisplay.id)?.id ?? null;
    const layout =
      (rule.layoutID ? this._state.layouts.find((l) => l.id === rule.layoutID) : null) ??
      resolveLayoutForWorkspace(this._state, targetDisplay.id, spaceID);

    const target =
      tileTarget(rule.tileIndex, layout, targetDisplay.workArea) ??
      tileTarget(1, layout, targetDisplay.workArea);
    if (!target) return false;

    this.recordRuleAppliedWindow(window.id);
    return this.snapWindow(window, target, layout, targetDisplay, spaceID);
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
      this.emitToast(
        targetDisplay,
        logicalWorkspaceDisplayName(workspace),
        parts.join(" • "),
      );
    }
    return true;
  }

  /**
   * Assigns the focused window's application to `workspaceID` (removing it from the currently active
   * App Workspace if different) and optionally follows/hides windows according to `followWindowToDesktop`.
   */
  sendFrontWindowAppToLogicalWorkspace(workspaceID: string, showFeedback = true): boolean {
    if (this._state.settings.isPaused) return false;
    const focused = this.focusedEligibleWindow();
    if (!focused || !focused.appID.trim()) return false;
    const targetWorkspace = this._state.logicalWorkspaces.find((w) => w.id === workspaceID);
    if (!targetWorkspace) return false;

    const appID = focused.appID.trim();
    const updatedTarget = createLogicalWorkspace({
      ...targetWorkspace,
      assignedAppIdentifiers: [...targetWorkspace.assignedAppIdentifiers, appID],
    });
    let nextState = upsertLogicalWorkspace(this._state, updatedTarget);

    const activeID = nextState.activeLogicalWorkspaceID;
    if (activeID && activeID !== workspaceID) {
      const activeWS = nextState.logicalWorkspaces.find((w) => w.id === activeID);
      if (activeWS) {
        const filteredApps = activeWS.assignedAppIdentifiers.filter(
          (id) => id.toLowerCase() !== appID.toLowerCase(),
        );
        if (filteredApps.length !== activeWS.assignedAppIdentifiers.length) {
          nextState = upsertLogicalWorkspace(nextState, {
            ...activeWS,
            assignedAppIdentifiers: filteredApps,
          });
        }
      }
    }

    this._state = nextState;
    this.adapter.persistState(this._state);

    const display = this.resolveActiveDisplay();
    if (this._state.settings.followWindowToDesktop) {
      this.activateLogicalWorkspace(workspaceID, showFeedback);
      return true;
    }

    // Stay in current workspace: re-apply active workspace visibility if hiding other apps
    if (activeID && activeID !== workspaceID) {
      const activeWS = this._state.logicalWorkspaces.find((w) => w.id === activeID);
      if (activeWS && activeWS.assignedAppIdentifiers.length > 0 && activeWS.hideOtherApps) {
        this.adapter.applyWorkspaceAppVisibility?.(
          new Set(activeWS.assignedAppIdentifiers),
          true,
          new Set(this._state.settings.excludedAppIdentifiers),
        );
      }
    }

    if (showFeedback && display) {
      this.emitToast(
        display,
        t("Sent to Workspace"),
        `${focused.title || appID} → ${logicalWorkspaceDisplayName(updatedTarget)}`,
      );
    }
    return true;
  }

  /**
   * Moves the focused window to the native desktop/workspace `spaceID`, honoring
   * `followWindowToDesktop` and `realignWindowOnDesktopMove`.
   */
  moveFrontWindowToDesktop(spaceID: string, showFeedback = true): boolean {
    if (this._state.settings.isPaused) return false;
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;

    const allWorkspaces = this.adapter.getWorkspaces?.(ctx.display.id) ?? [];
    const targetWS = allWorkspaces.find((w) => w.id === spaceID) ?? null;
    const targetTitle = targetWS
      ? this.displayNameForWorkspace(targetWS)
      : (customNameForSpace(this._state, spaceID) ?? "Workspace");

    if (ctx.spaceID === spaceID) {
      if (showFeedback) {
        this.emitToast(ctx.display, targetTitle, t("Already on this Desktop"));
      }
      return true;
    }

    const follow = this._state.settings.followWindowToDesktop;
    const moved = this.adapter.moveWindowToWorkspace?.(ctx.window.id, spaceID, follow) ?? false;
    if (!moved) return false;

    if (follow && this._state.activeLogicalWorkspaceID !== null) {
      this._state = setActiveLogicalWorkspace(this._state, null);
      this.adapter.persistState(this._state);
    }

    if (this._state.settings.realignWindowOnDesktopMove && ctx.window.isResizable !== false) {
      const destLayout = resolveLayoutForWorkspace(this._state, ctx.display.id, spaceID);
      const sourceTarget =
        this.resolveSnappedTarget(ctx.window.id, ctx.frame, ctx.display, ctx.spaceID, ctx.layout) ??
        nearestTarget(ctx.frame, ctx.layout, ctx.display.workArea);
      const destTarget =
        getLayoutKind(ctx.layout) === getLayoutKind(destLayout)
          ? clampTargetToLayout(destLayout, sourceTarget)
          : nearestTarget(ctx.frame, destLayout, ctx.display.workArea);
      this.snapWindow(ctx.window, destTarget, destLayout, ctx.display, spaceID);
    } else {
      const existing = this.snappedWindows.get(ctx.window.id);
      if (existing) {
        this.recordSnappedEntry({ ...existing, spaceID });
      }
    }

    if (showFeedback) {
      this.emitToast(ctx.display, t("Moved Window"), targetTitle);
    }
    this.resetAutomaticMembership();
    return true;
  }

  /** Moves the focused window to the next (`step = +1`) or previous (`step = -1`) native desktop/workspace. */
  moveFrontWindowToAdjacentDesktop(step: number, showFeedback = true): boolean {
    if (this._state.settings.isPaused) return false;
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;
    const workspaces = this.adapter.getWorkspaces?.(ctx.display.id) ?? [];
    if (workspaces.length <= 1) return false;

    const currentIdx = workspaces.findIndex(
      (w) => w.id === ctx.spaceID || w.isCurrent,
    );
    if (currentIdx === -1) return false;
    const nextIdx = currentIdx + step;
    if (nextIdx < 0 || nextIdx >= workspaces.length) return false;
    return this.moveFrontWindowToDesktop(workspaces[nextIdx]!.id, showFeedback);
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
        this.emitToast(targetDisplay, title, t("Already active"));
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
      this.emitToast(targetDisplay, title, layout.name);
    }
    this.resetAutomaticMembership();
    return true;
  }

  get isGridEditorOpen(): boolean {
    return this._isGridEditorOpen;
  }

  setGridEditorOpen(open: boolean): void {
    const wasOpen = this._isGridEditorOpen;
    this._isGridEditorOpen = open;
    if (wasOpen && !open) {
      this.resetAutomaticMembership();
    }
  }

  replaceState(nextState: WorkspaceState, persist = true): void {
    const prevSettings = this._state.settings;
    this._state = nextState;
    if (nextState.settings.isPaused && !prevSettings.isPaused) {
      this.cancelAllFocusTasks();
      this.cancelDrag();
      this.dismissQuickSnapOverlay();
    }
    if (
      nextState.settings.automaticTiling !== prevSettings.automaticTiling ||
      nextState.settings.isPaused !== prevSettings.isPaused ||
      nextState.settings.excludedAppIdentifiers.length !==
        prevSettings.excludedAppIdentifiers.length ||
      nextState.settings.excludedAppIdentifiers.some(
        (id, i) => id !== prevSettings.excludedAppIdentifiers[i],
      )
    ) {
      this.resetAutomaticMembership();
    }
    if (persist) {
      this.adapter.persistState(this._state);
    }
  }

  isAppExcluded(appID: string | null | undefined): boolean {
    if (!appID) return false;
    const normalized = appID.trim().toLowerCase();
    if (!normalized) return false;
    return this._state.settings.excludedAppIdentifiers.some(
      (id) => id.trim().toLowerCase() === normalized,
    );
  }

  onWindowClosed(windowID: string): void {
    this.snappedWindows.delete(windowID);
    this.ruleAppliedWindowIDs.delete(windowID);
    this.frameHistory.clear(windowID);
    if (this.moveDrag?.window.id === windowID) {
      this.cancelDrag();
    }
    if (this.resizeDrag?.window.id === windowID) {
      this.resizeDrag = null;
    }
    if (this.quickSnapContext?.window.id === windowID) {
      this.dismissQuickSnapOverlay();
    }
    this.notifyWindowMembershipChanged();
  }

  /** Called by platform adapters when connected displays or work areas change. */
  onDisplaysChanged(): void {
    this.resetAutomaticMembership();
    this.realignAllDisplays();
  }

  /** Called by platform adapters when the active virtual desktop/workspace changes. */
  onActiveWorkspaceChanged(): void {
    this.resetAutomaticMembership();
  }

  /** Resets the automatic tiling membership baseline without moving windows. */
  resetAutomaticMembership(): void {
    this.cancelAutomaticTilingTimer();
    this.automaticMembership.clear();
    if (this._state.settings.automaticTiling && !this._state.settings.isPaused) {
      // Capture current baseline immediately so the next real membership change triggers a reflow.
      this.updateAutomaticMembership();
    }
  }

  /** Schedules a debounced automatic tiling check after window open/close/minimize/restore/hide events. */
  notifyWindowMembershipChanged(): void {
    if (!this._state.settings.automaticTiling || this._state.settings.isPaused) return;
    this.cancelAutomaticTilingTimer();
    this.scheduleAutomaticTilingTimer(() => {
      this.automaticTilingTimer = null;
      if (!this._state.settings.automaticTiling || this._state.settings.isPaused) return;
      if (this._isGridEditorOpen) return;
      if (
        this.moveDrag !== null ||
        this.resizeDrag !== null ||
        this._isQuickSnapOverlayOpen ||
        this.adapter.isPointerDragActive?.()
      ) {
        this.notifyWindowMembershipChanged();
        return;
      }
      this.updateAutomaticMembership();
    });
  }

  /**
   * Evaluates current per-display/workspace window membership, reflowing standard non-excluded
   * windows when membership changes within the same workspace and advancing the baseline.
   */
  updateAutomaticMembership(): void {
    if (!this._state.settings.automaticTiling || this._state.settings.isPaused) return;
    const displays = this.adapter.getDisplays();
    for (const display of displays) {
      const spaceID = this.adapter.getActiveWorkspace(display.id)?.id ?? null;
      const candidates = (this.adapter.getVisibleWindows?.(display.id) ?? []).filter(
        (w) =>
          !this.isAppExcluded(w.appID) &&
          w.isResizable !== false &&
          w.isStandardWindow !== false,
      );
      const membership: AutomaticMembership = {
        spaceID,
        windowIDs: new Set(candidates.map((w) => w.id)),
      };
      if (shouldAutomaticallyTile(membership, this.automaticMembership.get(display.id))) {
        this.reflowAutomaticWindows(candidates, display, spaceID);
      }
      // Always advance the baseline so unmovable windows or fully-reserved layouts never loop.
      this.automaticMembership.set(display.id, membership);
    }
  }

  activeLayoutForDisplay(displayID: string): GridLayout {
    const spaceID = this.adapter.getActiveWorkspace(displayID)?.id ?? null;
    return resolveLayoutForWorkspace(this._state, displayID, spaceID);
  }

  // MARK: - Shortcut Dispatch

  handleShortcutAction(action: ShortcutAction): void {
    if (action === "togglePause") {
      this.togglePause(true);
      return;
    }
    if (this._state.settings.isPaused) {
      return;
    }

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
      case "moveToNextDesktop":
        this.moveFrontWindowToAdjacentDesktop(1, true);
        break;
      case "moveToPreviousDesktop":
        this.moveFrontWindowToAdjacentDesktop(-1, true);
        break;
      case "focusLeft":
        void this.focusNeighbor("left", true);
        break;
      case "focusRight":
        void this.focusNeighbor("right", true);
        break;
      case "focusUp":
        void this.focusNeighbor("up", true);
        break;
      case "focusDown":
        void this.focusNeighbor("down", true);
        break;
      case "swapLeft":
        this.swapFrontWindow("left", true);
        break;
      case "swapRight":
        this.swapFrontWindow("right", true);
        break;
      case "swapUp":
        this.swapFrontWindow("up", true);
        break;
      case "swapDown":
        this.swapFrontWindow("down", true);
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
      case "snapLeftHalf":
        this.snapFrontWindowHalf("left", true);
        break;
      case "snapRightHalf":
        this.snapFrontWindowHalf("right", true);
        break;
      case "snapTopHalf":
        this.snapFrontWindowHalf("up", true);
        break;
      case "snapBottomHalf":
        this.snapFrontWindowHalf("down", true);
        break;
      case "snapTopLeftQuarter":
        this.snapFrontWindowQuarter("left", "up", true);
        break;
      case "snapTopRightQuarter":
        this.snapFrontWindowQuarter("right", "up", true);
        break;
      case "snapBottomLeftQuarter":
        this.snapFrontWindowQuarter("left", "down", true);
        break;
      case "snapBottomRightQuarter":
        this.snapFrontWindowQuarter("right", "down", true);
        break;
      case "centerWindow":
        this.centerFrontWindow(true);
        break;
      case "quickSnapOverlay":
        this.toggleQuickSnapOverlay();
        break;
      case "tileAllWindows":
        this.tileAllOpenWindows(true);
        break;
      case "tileDwindle":
        this.tileAllOpenWindows(true, true);
        break;
      case "snapFullGrid":
        this.snapFrontWindowFullGrid(true);
        break;
      case "undoLastSnap":
        this.undoLastSnap(true);
        break;
      case "toggleGridEditor": {
        this.dismissQuickSnapOverlay();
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
      case "cyclePreviousLayout":
        this.cyclePreviousLayout(true);
        break;
      case "toggleLockGridLayout":
        this.toggleLockGridLayout(true);
        break;
    }
  }

  // MARK: - Directional Window Focus

  /** Cancels any in-flight and queued directional focus tasks. */
  cancelAllFocusTasks(): void {
    this.focusSession += 1;
    for (const token of this.activeFocusTokens) {
      cancelFocusToken(token);
    }
    this.activeFocusTokens.clear();
    this.focusTail = Promise.resolve();
  }

  /**
   * Serializes focus operations so rapid consecutive focus shortcuts wait for the previous
   * activation to settle before resolving the next origin window. Pausing cancels both
   * in-flight and queued operations.
   */
  enqueueFocus<T>(
    operation: (token: FocusCancellationToken) => T | Promise<T>,
  ): Promise<T | undefined> {
    const previous = this.focusTail;
    const session = this.focusSession;
    const token = createFocusToken();
    this.activeFocusTokens.add(token);

    let resultValue: T | undefined;
    const nextTail = previous
      .catch(() => {})
      .then(async () => {
        if (this.focusSession !== session || this._state.settings.isPaused || token.cancelled) {
          return;
        }
        try {
          resultValue = await operation(token);
        } finally {
          this.activeFocusTokens.delete(token);
        }
      });

    this.focusTail = nextTail;
    return nextTail.then(() => resultValue);
  }

  /**
   * Moves keyboard focus to the nearest visible, resizable standard window in `direction` on the
   * current display without rearranging any windows. Quiet no-op when no neighbor exists; shows
   * `"Unable to Focus Window"` toast only when activation actually fails.
   */
  async focusNeighbor(
    direction: GridDirection,
    showFeedback = true,
  ): Promise<FocusNeighborResult> {
    if (this._state.settings.isPaused) return "noNeighbor";
    const session = this.focusSession;
    const outcome = await this.enqueueFocus<FocusNeighborResult>(async (token) => {
      if (token.cancelled || this.focusSession !== session || this._state.settings.isPaused) {
        return "noNeighbor";
      }
      const window = this.focusedEligibleWindow();
      if (!window) return "noNeighbor";
      const originFrame = this.adapter.getWindowFrame(window.id) ?? window.frame;
      const displays = this.adapter.getDisplays();
      const display = displayForWindowFrame(displays, originFrame) ?? primaryDisplay(displays);
      if (!display) return "noNeighbor";

      const candidates = (this.adapter.getVisibleWindows?.(display.id) ?? []).filter(
        (w) =>
          w.id !== window.id &&
          !this.isAppExcluded(w.appID) &&
          w.isResizable !== false,
      );
      if (candidates.length === 0) return "noNeighbor";

      const candidateFrames = candidates.map(
        (w) => this.adapter.getWindowFrame(w.id) ?? w.frame,
      );
      const idx = neighborIndex(originFrame, direction, candidateFrames);
      if (idx === null) return "noNeighbor";

      const target = candidates[idx]!;
      if (!this.adapter.focusWindow) {
        if (showFeedback && !token.cancelled && this.focusSession === session && !this._state.settings.isPaused) {
          this.emitToast(display, t("Unable to Focus Window"), "");
        }
        return "failed";
      }

      const ok = await this.adapter.focusWindow(target.id);
      if (token.cancelled || this.focusSession !== session || this._state.settings.isPaused) {
        return "noNeighbor";
      }
      if (ok) {
        return "focused";
      }
      if (showFeedback) {
        this.emitToast(display, t("Unable to Focus Window"), "");
      }
      return "failed";
    });
    return outcome ?? "noNeighbor";
  }

  // MARK: - Window Snapping

  snapWindow(
    window: ManagedWindowInfo,
    target: SnapTarget,
    layout: GridLayout,
    display: DisplayInfo,
    spaceID: string | null,
    overrideUndoFrame?: Rect,
    trackSnappedState = true,
  ): boolean {
    if (this.isAppExcluded(window.appID)) return false;
    if (window.isResizable === false) return false;

    const clamped = clampTargetToLayout(layout, target);
    const targetFrame = rectForTarget(clamped, layout, display.workArea);
    const priorFrame = overrideUndoFrame ?? this.adapter.getWindowFrame(window.id) ?? window.frame;
    const existing = this.snappedWindows.get(window.id);
    const originalSize: Size = existing?.originalSize ?? {
      width: priorFrame.width,
      height: priorFrame.height,
    };
    this.frameHistory.record(priorFrame, window.id);

    const applied = this.adapter.setWindowFrame(window.id, targetFrame, display.workArea);
    if (applied) {
      if (trackSnappedState) {
        this.recordSnappedEntry({
          windowID: window.id,
          appID: window.appID,
          displayID: display.id,
          spaceID,
          target: clamped,
          originalSize,
        });
      } else {
        this.snappedWindows.delete(window.id);
      }
    }
    return applied;
  }

  snapFrontWindow(target: SnapTarget, showFeedback = false): boolean {
    if (this._state.settings.isPaused) return false;
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;
    const clamped = clampTargetToLayout(ctx.layout, target);
    const ok = this.snapWindow(ctx.window, clamped, ctx.layout, ctx.display, ctx.spaceID);
    if (ok && showFeedback) {
      this.emitSnapFeedback(ctx.display, ctx.layout, clamped);
    }
    return ok;
  }

  snapFrontWindowHalf(edge: GridDirection, showFeedback = false): boolean {
    if (this._state.settings.isPaused) return false;
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;
    const target = halfTarget(edge, ctx.layout, ctx.display.workArea);
    return this.snapFrontWindow(target, showFeedback);
  }

  snapFrontWindowQuarter(
    horizontal: "left" | "right",
    vertical: "up" | "down",
    showFeedback = false,
  ): boolean {
    if (this._state.settings.isPaused) return false;
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;
    const target = quarterTarget(horizontal, vertical, ctx.layout, ctx.display.workArea);
    return this.snapFrontWindow(target, showFeedback);
  }

  snapFrontWindowToTile(oneBasedIndex: number, showFeedback = false): boolean {
    if (this._state.settings.isPaused) return false;
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;
    const target = tileTarget(oneBasedIndex, ctx.layout, ctx.display.workArea);
    if (!target) return false;
    return this.snapFrontWindow(target, showFeedback);
  }

  centerFrontWindow(showFeedback = false): boolean {
    if (this._state.settings.isPaused) return false;
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;
    const centered = centeredRect(
      { width: ctx.frame.width, height: ctx.frame.height },
      ctx.display.workArea,
      ctx.layout.outerMargin,
    );
    this.frameHistory.record(ctx.frame, ctx.window.id);
    this.snappedWindows.delete(ctx.window.id);
    const applied = this.adapter.setWindowFrame(ctx.window.id, centered, ctx.display.workArea);
    if (applied && showFeedback) {
      this.emitToast(ctx.display, t("Centered Window"), ctx.window.title || ctx.window.appID);
    }
    return applied;
  }

  toggleQuickSnapOverlay(): boolean {
    if (this._isQuickSnapOverlayOpen) {
      this.dismissQuickSnapOverlay();
      return false;
    }
    if (this._state.settings.isPaused || this._isGridEditorOpen) return false;
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;

    const initialTarget =
      this.resolveSnappedTarget(ctx.window.id, ctx.frame, ctx.display, ctx.spaceID, ctx.layout) ??
      nearestTarget(ctx.frame, ctx.layout, ctx.display.workArea);

    this._isQuickSnapOverlayOpen = true;
    this.quickSnapContext = {
      window: ctx.window,
      display: ctx.display,
      spaceID: ctx.spaceID,
      layout: ctx.layout,
    };
    this.adapter.showQuickSnapOverlay?.({
      display: ctx.display,
      layout: ctx.layout,
      highlightedTarget: initialTarget,
      workspaceName: this.activeWorkspaceDisplayName(ctx.display.id),
      windowAppName: ctx.window.title || ctx.window.appID,
      overlayOpacity: this._state.settings.overlayOpacity,
    });
    return true;
  }

  commitQuickSnapTarget(target: SnapTarget, showFeedback = true): boolean {
    const ctx = this.quickSnapContext;
    this.dismissQuickSnapOverlay();
    if (!ctx || this._state.settings.isPaused) return false;
    const clamped = clampTargetToLayout(ctx.layout, target);
    const ok = this.snapWindow(ctx.window, clamped, ctx.layout, ctx.display, ctx.spaceID);
    if (ok && showFeedback) {
      this.emitSnapFeedback(ctx.display, ctx.layout, clamped);
    }
    return ok;
  }

  dismissQuickSnapOverlay(): void {
    if (!this._isQuickSnapOverlayOpen && !this.quickSnapContext) return;
    this._isQuickSnapOverlayOpen = false;
    this.quickSnapContext = null;
    this.adapter.hideQuickSnapOverlay?.();
  }

  /**
   * Arranges all visible, resizable standard windows on the active display sequentially across
   * the current regular or dynamic mosaic grid (or a one-shot Dwindle mosaic layout when
   * `dwindle` is `true`), placing the focused window first when eligible.
   */
  tileAllOpenWindows(showFeedback = false, dwindle = false): number {
    if (this._state.settings.isPaused) return 0;
    const display = this.resolveActiveDisplay();
    if (!display) return 0;
    const spaceID = this.adapter.getActiveWorkspace(display.id)?.id ?? null;
    const activeLayout = resolveLayoutForWorkspace(this._state, display.id, spaceID);

    const visible = (this.adapter.getVisibleWindows?.(display.id) ?? []).filter(
      (w) => !this.isAppExcluded(w.appID) && w.isResizable !== false,
    );
    const subtitle = dwindle ? "Dwindle" : activeLayout.name;
    if (visible.length === 0) {
      if (showFeedback) {
        this.emitToast(display, t("No Windows to Tile"), subtitle);
      }
      return 0;
    }

    // Place the currently focused window first (Tile 1) if present
    const focused = this.focusedEligibleWindow();
    const ordered = [...visible];
    if (focused) {
      const idx = ordered.findIndex((w) => w.id === focused.id);
      if (idx > 0) {
        const [item] = ordered.splice(idx, 1);
        ordered.unshift(item!);
      }
    }

    let layout = activeLayout;
    if (dwindle) {
      const temporary = dwindleLayout(activeLayout, ordered.length, display.workArea);
      if (!temporary) {
        if (showFeedback) {
          this.emitToast(display, t("Too Many Windows for Dwindle"), "");
        }
        return 0;
      }
      layout = temporary;
    }

    const tiles = resolveTiles(layout, display.workArea);
    if (tiles.length === 0) return 0;

    let tiledCount = 0;
    for (let i = 0; i < ordered.length; i += 1) {
      const win = ordered[i]!;
      const tile = tiles[i % tiles.length]!;
      // Temporary Dwindle mosaic leaf IDs have no meaning in the saved grid.
      if (this.snapWindow(win, tileSnapTarget(tile), layout, display, spaceID, undefined, !dwindle)) {
        tiledCount += 1;
      }
    }

    if (showFeedback) {
      if (dwindle && tiledCount < ordered.length) {
        this.emitToast(
          display,
          t("Tiled {count} of {total} Windows", { count: tiledCount, total: ordered.length }),
          subtitle,
        );
        return tiledCount;
      }
      const heading =
        tiledCount === 0
          ? t("No Windows to Tile")
          : tiledCount === 1
            ? t("Tiled 1 Window")
            : t("Tiled {count} Windows", { count: tiledCount });
      this.emitToast(display, heading, subtitle);
    }
    return tiledCount;
  }

  /** Convenience helper arranging visible windows on the active display using a one-shot Dwindle split tree. */
  tileWindowsWithDwindle(showFeedback = false): number {
    return this.tileAllOpenWindows(showFeedback, true);
  }

  /**
   * Swaps the focused window's grid position with the adjacent window in `direction`,
   * preserving full undo history for both windows.
   */
  swapFrontWindow(direction: GridDirection, showFeedback = false): boolean {
    if (this._state.settings.isPaused) return false;
    const ctx = this.resolveFocusedContext();
    if (!ctx || ctx.window.isResizable === false) return false;

    const bounds = ctx.display.workArea;
    const primaryTarget =
      this.resolveSnappedTarget(ctx.window.id, ctx.frame, ctx.display, ctx.spaceID, ctx.layout) ??
      nearestTarget(ctx.frame, ctx.layout, bounds);
    const primaryRect = rectForTarget(primaryTarget, ctx.layout, bounds);
    const desiredNeighborTarget = movedTarget(primaryTarget, direction, ctx.layout, bounds);
    if (snapTargetsEqual(desiredNeighborTarget, primaryTarget)) return false;
    const desiredNeighborRect = rectForTarget(desiredNeighborTarget, ctx.layout, bounds);

    const candidates: Array<{ window: ManagedWindowInfo; target: SnapTarget; rect: Rect }> = [];
    const seenIDs = new Set<string>([ctx.window.id]);

    for (const entry of this.alignedSnappedWindows(
      ctx.display,
      ctx.spaceID,
      ctx.layout,
      ctx.window.id,
    )) {
      if (seenIDs.has(entry.windowID)) continue;
      seenIDs.add(entry.windowID);
      const clamped = clampTargetToLayout(ctx.layout, entry.target);
      if (snapTargetsEqual(clamped, primaryTarget)) continue;
      const frame = this.adapter.getWindowFrame(entry.windowID);
      if (!frame) continue;
      candidates.push({
        window: { id: entry.windowID, appID: entry.appID, title: entry.appID, frame, isResizable: true },
        target: clamped,
        rect: rectForTarget(clamped, ctx.layout, bounds),
      });
    }

    for (const visible of this.adapter.getVisibleWindows?.(ctx.display.id) ?? []) {
      if (seenIDs.has(visible.id)) continue;
      if (this.isAppExcluded(visible.appID) || visible.isResizable === false) continue;
      seenIDs.add(visible.id);
      const frame = this.adapter.getWindowFrame(visible.id) ?? visible.frame;
      const target = nearestTarget(frame, ctx.layout, bounds);
      if (snapTargetsEqual(target, primaryTarget)) continue;
      candidates.push({
        window: visible,
        target,
        rect: rectForTarget(target, ctx.layout, bounds),
      });
    }

    const isStrictlyInDirection = (rect: Rect): boolean => {
      switch (direction) {
        case "left":
          return rectMidX(rect) < rectMidX(primaryRect) - 2;
        case "right":
          return rectMidX(rect) > rectMidX(primaryRect) + 2;
        case "up":
          return rectMidY(rect) < rectMidY(primaryRect) - 2;
        case "down":
          return rectMidY(rect) > rectMidY(primaryRect) + 2;
      }
    };

    const desiredArea = Math.max(1, desiredNeighborRect.width * desiredNeighborRect.height);
    let chosen =
      candidates.find(
        (c) => snapTargetsEqual(c.target, desiredNeighborTarget) && isStrictlyInDirection(c.rect),
      ) ??
      candidates.find((c) => {
        if (!isStrictlyInDirection(c.rect)) return false;
        const inter = rectIntersection(c.rect, desiredNeighborRect);
        return inter !== null && (inter.width * inter.height) / desiredArea >= 0.4;
      });

    if (!chosen) {
      let bestScore = Number.POSITIVE_INFINITY;
      for (const c of candidates) {
        const beyondEdge =
          (direction === "left" && rectMidX(c.rect) < rectMinX(primaryRect) + 2) ||
          (direction === "right" && rectMidX(c.rect) > rectMaxX(primaryRect) - 2) ||
          (direction === "up" && rectMidY(c.rect) < rectMinY(primaryRect) + 2) ||
          (direction === "down" && rectMidY(c.rect) > rectMaxY(primaryRect) - 2);
        if (!beyondEdge) continue;
        const score = directionalSwapScore(primaryRect, c.rect, direction);
        if (score < bestScore) {
          bestScore = score;
          chosen = c;
        }
      }
    }

    if (!chosen || snapTargetsEqual(chosen.target, primaryTarget)) {
      if (showFeedback) {
        this.emitToast(ctx.display, t("No Adjacent Window"), ctx.layout.name);
      }
      return false;
    }

    const movedPrimary = this.snapWindow(
      ctx.window,
      chosen.target,
      ctx.layout,
      ctx.display,
      ctx.spaceID,
    );
    const movedNeighbor = this.snapWindow(
      chosen.window,
      primaryTarget,
      ctx.layout,
      ctx.display,
      ctx.spaceID,
    );
    const swapped = movedPrimary || movedNeighbor;
    if (swapped && showFeedback) {
      this.emitSnapFeedback(ctx.display, ctx.layout, chosen.target);
    }
    return swapped;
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
      const projected = projectFrameBetweenRects(
        currentFrame,
        sourceDisplay.workArea,
        destDisplay.workArea,
      );
      destTarget = nearestTarget(projected, destLayout, destDisplay.workArea);
    }

    const ok = this.snapWindow(focused, destTarget, destLayout, destDisplay, destSpaceID);
    if (ok) {
      this.resetAutomaticMembership();
    }
    if (ok && showFeedback) {
      this.emitSnapFeedback(destDisplay, destLayout, destTarget);
    }
    return ok;
  }

  undoLastSnap(showFeedback = false): boolean {
    if (this._state.settings.isPaused) return false;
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
        this.emitToast(display, t("Restored Window"), focused.title || focused.appID);
      }
    }
    return restored;
  }

  // MARK: - Layout & Settings Mutations

  cycleNextLayout(showFeedback = false): void {
    this.cycleLayout(1, showFeedback);
  }

  cyclePreviousLayout(showFeedback = false): void {
    this.cycleLayout(-1, showFeedback);
  }

  cycleLayout(step: number, showFeedback = false): void {
    if (this._state.settings.isPaused || this._isGridEditorOpen || this._state.layouts.length === 0) {
      return;
    }
    const targetDisplay = this.resolveActiveDisplay();
    if (!targetDisplay) return;
    const activeWorkspace = this.adapter.getActiveWorkspace(targetDisplay.id);
    const spaceID = activeWorkspace?.id ?? null;
    const current = resolveLayoutForWorkspace(this._state, targetDisplay.id, spaceID);
    const idx = this._state.layouts.findIndex((l) => l.id === current.id);
    const count = this._state.layouts.length;
    const nextIdx = (((Math.max(0, idx) + step) % count) + count) % count;
    const nextLayout = this._state.layouts[nextIdx]!;

    this.selectLayout(nextLayout.id, targetDisplay.id, spaceID);

    if (showFeedback) {
      const label = this.activeWorkspaceDisplayName(targetDisplay.id);
      const spacePrefix = label ? `${label} • ` : "";
      const summary = isMosaicLayout(nextLayout)
        ? `Dynamic Mosaic • ${getLayoutSummaryLabel(nextLayout)}`
        : `${getRowCount(nextLayout)} rows × ${getColumnCount(nextLayout)} columns`;
      this.emitToast(targetDisplay, nextLayout.name, `${spacePrefix}${summary}`);
    }
  }

  togglePause(showFeedback = false): boolean {
    const nextPaused = !this._state.settings.isPaused;
    if (nextPaused) {
      this.cancelAllFocusTasks();
      this.cancelDrag();
      this.dismissQuickSnapOverlay();
    }
    this._state = {
      ...this._state,
      settings: { ...this._state.settings, isPaused: nextPaused },
    };
    this.adapter.persistState(this._state);
    this.resetAutomaticMembership();

    if (showFeedback) {
      const display = this.resolveActiveDisplay();
      if (display) {
        this.emitToast(
          display,
          nextPaused ? t("TesserGrid Paused") : t("TesserGrid Resumed"),
          nextPaused
            ? t("Drag-to-snap, rules, and shortcuts suspended")
            : t("Window snapping and shortcuts active"),
        );
      }
    }
    return nextPaused;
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
        this.emitToast(
          display,
          nextLocked ? t("Grid Layout Locked") : t("Grid Layout Unlocked"),
          nextLocked
            ? t("Dividers protected from accidental resize")
            : t("Linked window resizing resumed"),
        );
      }
    }
    return nextLocked;
  }

  /** Realigns all tracked snapped windows on connected displays when display geometry changes. */
  realignAllDisplays(): void {
    if (this._state.settings.isPaused || !this._state.settings.autoRealignOnDisplayChange) {
      return;
    }
    for (const display of this.adapter.getDisplays()) {
      const spaceID = this.adapter.getActiveWorkspace(display.id)?.id ?? null;
      const layout = resolveLayoutForWorkspace(this._state, display.id, spaceID);
      for (const entry of Array.from(this.snappedWindows.values())) {
        if (entry.displayID !== display.id) continue;
        if (spaceID && entry.spaceID && entry.spaceID !== spaceID) continue;
        if (this.isAppExcluded(entry.appID)) continue;
        const liveFrame = this.adapter.getWindowFrame(entry.windowID);
        if (!liveFrame) {
          this.snappedWindows.delete(entry.windowID);
          continue;
        }
        const clamped = clampTargetToLayout(layout, entry.target);
        const targetFrame = rectForTarget(clamped, layout, display.workArea);
        this.adapter.setWindowFrame(entry.windowID, targetFrame, display.workArea);
        this.recordSnappedEntry({ ...entry, spaceID: spaceID ?? entry.spaceID, target: clamped });
      }
    }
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
    this.cancelAllFocusTasks();
    this._state = resetSettingsToDefaults(this._state);
    this.adapter.persistState(this._state);
    this.resetAutomaticMembership();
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

  beginMoveDrag(window: ManagedWindowInfo, nowMs: number = Date.now()): boolean {
    this.cancelDrag();
    const settings = this._state.settings;
    if (settings.isPaused || this.isAppExcluded(window.appID)) {
      return false;
    }
    if (
      !settings.enableDragToSnap &&
      !(settings.restoreSizeOnUnsnap && this.snappedWindows.has(window.id))
    ) {
      return false;
    }
    const initialFrame = this.adapter.getWindowFrame(window.id) ?? window.frame;
    this.moveDrag = {
      window,
      initialFrame,
      startedAtMs: nowMs,
      isOverlayShowing: false,
      isCancelled: false,
      isEdgeOverlayTriggered: false,
      edgeSnapDirection: null,
      activeDisplay: null,
      activeTarget: null,
      sweepAnchorTarget: null,
    };
    return true;
  }

  updateMoveDrag(
    pointer: Point,
    modifiers: ModifierState,
    nowMs: number = Date.now(),
  ): void {
    const session = this.moveDrag;
    if (!session || session.isCancelled) return;

    const settings = this._state.settings;
    if (settings.isPaused || !settings.enableDragToSnap) {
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

    const modifierTriggerActive = isTriggerModifierActive(settings.dragTrigger, modifiers);

    // Optional activation delay when dragTrigger == "none" so quick micro-drags don't flash the overlay
    if (
      modifierTriggerActive &&
      settings.dragTrigger === "none" &&
      settings.dragActivationDelayMs > 0 &&
      !session.isOverlayShowing &&
      nowMs - session.startedAtMs < settings.dragActivationDelayMs
    ) {
      return;
    }

    // Optional Drag-to-Edge Snapping when modifier trigger is not held
    let edgeTriggeredMode = false;
    let activeEdgeDirection: GridDirection | null = null;
    if (!modifierTriggerActive && settings.enableEdgeSnapping) {
      const edgeMargin = 8;
      const bounds = display.workArea;
      if (pointer.y <= bounds.y + edgeMargin) {
        session.isEdgeOverlayTriggered = true;
      }
      if (session.isEdgeOverlayTriggered) {
        edgeTriggeredMode = true;
      } else if (pointer.x <= bounds.x + edgeMargin) {
        activeEdgeDirection = "left";
      } else if (pointer.x >= bounds.x + bounds.width - edgeMargin) {
        activeEdgeDirection = "right";
      }
    } else if (modifierTriggerActive) {
      session.isEdgeOverlayTriggered = false;
    }
    session.edgeSnapDirection = activeEdgeDirection;

    if (!modifierTriggerActive && !edgeTriggeredMode && !activeEdgeDirection) {
      if (session.isOverlayShowing) {
        this.adapter.hideOverlay?.();
        session.isOverlayShowing = false;
        session.activeTarget = null;
        session.sweepAnchorTarget = null;
      }
      return;
    }

    const workspace = this.adapter.getActiveWorkspace(display.id);
    const layout = resolveLayoutForWorkspace(this._state, display.id, workspace?.id ?? null);
    if (session.activeDisplay?.id !== display.id) {
      session.sweepAnchorTarget = null;
      session.activeTarget = null;
    }

    const sweep = resolveSecondarySweepModifier(settings.dragTrigger, settings.sweepModifier);
    const isSweeping =
      (modifierTriggerActive || edgeTriggeredMode) && isModifierPressed(sweep.modifier, modifiers);

    let resolvedTarget: SnapTarget | null = null;
    if (activeEdgeDirection) {
      session.sweepAnchorTarget = null;
      resolvedTarget = halfTarget(activeEdgeDirection, layout, display.workArea);
    } else if (isSweeping) {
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
        triggerModifier:
          edgeTriggeredMode || activeEdgeDirection ? "none" : settings.dragTrigger,
        sweepModifierLabel: sweep.label,
        workspaceName: this.activeWorkspaceDisplayName(display.id),
        isGridLocked: settings.lockGridLayout,
        overlayOpacity: settings.overlayOpacity,
      });
    }
  }

  /**
   * Cancels an active snap overlay (e.g. Esc / right-click) while keeping the drag session alive
   * until drop so stale snapped state is cleared without triggering an unsnap resize.
   */
  cancelActiveDragOverlay(): void {
    const session = this.moveDrag;
    if (!session) return;
    session.isCancelled = true;
    session.isOverlayShowing = false;
    session.activeTarget = null;
    session.sweepAnchorTarget = null;
    session.isEdgeOverlayTriggered = false;
    session.edgeSnapDirection = null;
    this.adapter.hideOverlay?.();
  }

  endMoveDrag(modifiers: ModifierState, pointer?: Point): boolean {
    const session = this.moveDrag;
    this.moveDrag = null;
    this.adapter.hideOverlay?.();

    if (!session) return false;
    const settings = this._state.settings;
    const canCommitSnap =
      !settings.isPaused &&
      settings.enableDragToSnap &&
      !session.isCancelled &&
      session.isOverlayShowing &&
      (isTriggerModifierActive(settings.dragTrigger, modifiers) ||
        session.isEdgeOverlayTriggered ||
        session.edgeSnapDirection !== null) &&
      session.activeDisplay !== null &&
      session.activeTarget !== null;

    if (canCommitSnap) {
      const spaceID = this.adapter.getActiveWorkspace(session.activeDisplay!.id)?.id ?? null;
      const layout = resolveLayoutForWorkspace(this._state, session.activeDisplay!.id, spaceID);
      return this.snapWindow(
        session.window,
        session.activeTarget!,
        layout,
        session.activeDisplay!,
        spaceID,
        session.initialFrame,
      );
    }

    // Normal drag away from a snapped tile (unsnap): restore original pre-snap size unless cancelled via Esc
    const existing = this.snappedWindows.get(session.window.id);
    if (existing) {
      this.snappedWindows.delete(session.window.id);
      if (
        !session.isCancelled &&
        !settings.isPaused &&
        settings.restoreSizeOnUnsnap &&
        existing.originalSize &&
        session.window.isResizable !== false
      ) {
        this.restoreSizeOnUnsnap(session.window, existing.originalSize, pointer);
      }
    }
    return false;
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
      settings.isPaused ||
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

  private scheduleAutomaticTilingTimer(callback: () => void): void {
    if (this.adapter.scheduleTimer) {
      this.automaticTilingTimer = this.adapter.scheduleTimer(
        AUTOMATIC_TILING_DEBOUNCE_MS,
        callback,
      );
      return;
    }
    const g = globalThis as {
      setTimeout?: (cb: () => void, ms: number) => unknown;
    };
    if (typeof g.setTimeout === "function") {
      this.automaticTilingTimer = g.setTimeout(callback, AUTOMATIC_TILING_DEBOUNCE_MS);
    } else {
      callback();
    }
  }

  private cancelAutomaticTilingTimer(): void {
    if (this.automaticTilingTimer === null) return;
    const handle = this.automaticTilingTimer;
    this.automaticTilingTimer = null;
    if (this.adapter.cancelTimer) {
      this.adapter.cancelTimer(handle);
      return;
    }
    const g = globalThis as {
      clearTimeout?: (id: unknown) => void;
    };
    if (typeof g.clearTimeout === "function") {
      g.clearTimeout(handle);
    }
  }

  private reflowAutomaticWindows(
    candidates: readonly ManagedWindowInfo[],
    display: DisplayInfo,
    spaceID: string | null,
  ): void {
    const layout = resolveLayoutForWorkspace(this._state, display.id, spaceID);
    const reservedFrames: Rect[] = [];
    const windowsToTile: ManagedWindowInfo[] = [];

    for (const win of candidates) {
      if (
        this._state.windowRules.length > 0 &&
        matchingWindowRule(this._state, win.appID, win.title) !== null
      ) {
        reservedFrames.push(this.adapter.getWindowFrame(win.id) ?? win.frame);
      } else {
        windowsToTile.push(win);
      }
    }

    if (windowsToTile.length === 0) return;
    const tiles = availableTilesReservingFrames(
      resolveTiles(layout, display.workArea),
      reservedFrames,
    );
    if (tiles.length === 0) return;

    const count = Math.min(windowsToTile.length, tiles.length);
    for (let i = 0; i < count; i += 1) {
      const win = windowsToTile[i]!;
      const tile = tiles[i]!;
      this.snapWindow(win, tileSnapTarget(tile), layout, display, spaceID);
    }
  }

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

  private emitSnapFeedback(display: DisplayInfo, layout: GridLayout, target: SnapTarget): void {
    if (!this._state.settings.showVisualFeedback) return;
    this.adapter.flashSnapFeedback?.(display, layout, target);
  }

  private emitToast(display: DisplayInfo, title: string, subtitle: string): void {
    if (!this._state.settings.showVisualFeedback) return;
    this.adapter.flashToast?.(display, title, subtitle);
  }

  private recordSnappedEntry(entry: SnappedWindowEntry): void {
    if (this.snappedWindows.has(entry.windowID)) {
      this.snappedWindows.delete(entry.windowID);
    }
    this.snappedWindows.set(entry.windowID, entry);
    if (this.snappedWindows.size > MAX_SNAPPED_WINDOW_ENTRIES) {
      const oldestKey = this.snappedWindows.keys().next().value;
      if (oldestKey !== undefined) {
        this.snappedWindows.delete(oldestKey);
      }
    }
  }

  private recordRuleAppliedWindow(windowID: string): void {
    this.ruleAppliedWindowIDs.add(windowID);
    if (this.ruleAppliedWindowIDs.size > MAX_RULE_APPLIED_WINDOW_IDS) {
      const oldestKey = this.ruleAppliedWindowIDs.values().next().value;
      if (oldestKey !== undefined) {
        this.ruleAppliedWindowIDs.delete(oldestKey);
      }
    }
  }

  private restoreSizeOnUnsnap(
    window: ManagedWindowInfo,
    originalSize: Size,
    pointer?: Point,
  ): boolean {
    const liveFrame = this.adapter.getWindowFrame(window.id) ?? window.frame;
    const displays = this.adapter.getDisplays();
    const dropDisplay =
      (pointer ? displayContainingPoint(displays, pointer) : null) ??
      displayForWindowFrame(displays, liveFrame) ??
      primaryDisplay(displays);

    const bounds = dropDisplay?.workArea;
    const restoredWidth = bounds
      ? Math.min(originalSize.width, Math.max(1, bounds.width))
      : originalSize.width;
    const restoredHeight = bounds
      ? Math.min(originalSize.height, Math.max(1, bounds.height))
      : originalSize.height;

    const sizeDiffers =
      Math.abs(liveFrame.width - restoredWidth) > 4 ||
      Math.abs(liveFrame.height - restoredHeight) > 4;
    if (!sizeDiffers) return false;

    const ptrX = pointer?.x ?? rectMidX(liveFrame);
    const fractionX =
      liveFrame.width > 1
        ? Math.min(Math.max((ptrX - liveFrame.x) / liveFrame.width, 0.1), 0.9)
        : 0.5;
    let newX = roundCoord(ptrX - fractionX * restoredWidth);
    let newY = roundCoord(liveFrame.y);

    if (bounds) {
      newX = Math.min(Math.max(newX, bounds.x), Math.max(bounds.x, bounds.x + bounds.width - restoredWidth));
      newY = Math.min(Math.max(newY, bounds.y), Math.max(bounds.y, bounds.y + bounds.height - restoredHeight));
    }

    return this.adapter.setWindowFrame(
      window.id,
      { x: newX, y: newY, width: roundCoord(restoredWidth), height: roundCoord(restoredHeight) },
      bounds,
    );
  }

  private transformFrontWindowTarget(
    showFeedback: boolean,
    transform: (target: SnapTarget, layout: GridLayout, bounds: Rect) => SnapTarget,
  ): boolean {
    if (this._state.settings.isPaused) return false;
    const ctx = this.resolveFocusedContext();
    if (!ctx) return false;
    const currentTarget = nearestTarget(ctx.frame, ctx.layout, ctx.display.workArea);
    const nextTarget = transform(currentTarget, ctx.layout, ctx.display.workArea);
    const ok = this.snapWindow(ctx.window, nextTarget, ctx.layout, ctx.display, ctx.spaceID);
    if (ok && showFeedback) {
      this.emitSnapFeedback(ctx.display, ctx.layout, nextTarget);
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
      this.recordSnappedEntry({
        ...entry,
        spaceID: spaceID ?? entry.spaceID,
        target: mappedTarget,
      });
    }
  }
}
