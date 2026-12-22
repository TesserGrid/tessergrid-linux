import {
  ALL_SHORTCUT_ACTIONS,
  type CompositorAdapter,
  type DisplayInfo,
  type GridLayout,
  type ManagedWindowInfo,
  type ModifierState,
  type OverlayState,
  type Rect,
  type ResolvedTile,
  SHORTCUT_ACTION_METADATA,
  type ShortcutAction,
  type SnapTarget,
  TesserGridController,
  type TrackAxis,
  type WorkspaceInfo,
  type WorkspaceState,
  addTrack,
  cellSpanColumnCount,
  cellSpanRowCount,
  convertLayoutToMosaic,
  defaultLinuxShortcuts,
  dividerPositions,
  equalizeLayout,
  getLayoutSummaryLabel,
  initialDefaultWorkspaceState,
  isMosaicLayout,
  isSingleCellSpan,
  mosaicGeometry,
  moveDivider,
  moveMosaicDivider,
  normalizeDragTrigger,
  normalizedFraction,
  normalizedMosaicRatio,
  parseWorkspaceStateJson,
  rectForTarget,
  removeMosaicTile,
  removeTrack,
  resolveTiles,
  serializeWorkspaceStateJson,
  snapTargetContainsTile,
  splitMosaicTile,
  toKdeShortcut,
} from "@tessergrid/grid-core";

export interface KWinHostBridge {
  getDisplays(): DisplayInfo[];
  getActiveWorkspace(displayID?: string): WorkspaceInfo | null;
  getFocusedWindow(): ManagedWindowInfo | null;
  getWindowFrame(windowID: string): Rect | null;
  setWindowFrame(windowID: string, frame: Rect): boolean;
  saveWorkspaceStateJson(json: string): void;
  onOverlayChanged(model: KWinOverlayViewModel | null): void;
  onToast(display: DisplayInfo, title: string, subtitle: string): void;
  onEditorChanged(model: KWinEditorViewModel | null): void;
}

export interface KWinOverlayTileVM {
  readonly id: string;
  readonly displayIndex: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly covered: boolean;
}

export interface KWinOverlayViewModel {
  readonly display: DisplayInfo;
  readonly layoutName: string;
  readonly workspaceName: string;
  readonly isSweepSpanning: boolean;
  readonly isGridLocked: boolean;
  readonly tiles: KWinOverlayTileVM[];
  readonly activeZone: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly title: string;
    readonly sizeText: string;
  } | null;
  readonly hintText: string;
}

export interface KWinEditorDividerVM {
  readonly kind: "regular" | "mosaic";
  readonly id: string;
  readonly axis: TrackAxis;
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly ratio: number;
  readonly bounds: Rect;
}

export interface KWinEditorViewModel {
  readonly display: DisplayInfo;
  readonly spaceID: string | null;
  readonly layout: GridLayout;
  readonly isMosaic: boolean;
  readonly summaryLabel: string;
  readonly tiles: readonly ResolvedTile[];
  readonly dividers: KWinEditorDividerVM[];
}

export interface KWinShortcutSpec {
  readonly action: ShortcutAction;
  readonly id: string;
  readonly title: string;
  readonly defaultKey: string;
}

export function getKWinShortcutSpecs(): KWinShortcutSpec[] {
  const defaults = defaultLinuxShortcuts();
  return ALL_SHORTCUT_ACTIONS.map((action) => ({
    action,
    id: `tessergrid_${SHORTCUT_ACTION_METADATA[action].schemaKey}`,
    title: `TesserGrid: ${SHORTCUT_ACTION_METADATA[action].title}`,
    defaultKey: toKdeShortcut(defaults[action]),
  }));
}

function formatTargetTitle(target: SnapTarget, tiles: readonly ResolvedTile[]): string {
  if (target.kind === "regular") {
    const s = target.span;
    if (isSingleCellSpan(s)) return `Row ${s.rowStart + 1} · Col ${s.colStart + 1}`;
    return `${cellSpanRowCount(s)} × ${cellSpanColumnCount(s)} Span`;
  }
  if (target.leafIDs.length === 1) {
    const t = tiles.find((tile) => tile.leafID === target.leafIDs[0]);
    if (t) return `Tile ${t.displayIndex}`;
  }
  return `Spanning ${target.leafIDs.length} Tiles`;
}

function buildOverlayViewModel(overlay: OverlayState): KWinOverlayViewModel {
  const local = {
    x: 0,
    y: 0,
    width: overlay.display.workArea.width,
    height: overlay.display.workArea.height,
  };
  const tiles = resolveTiles(overlay.layout, local);
  const activeRect = overlay.highlightedTarget
    ? rectForTarget(overlay.highlightedTarget, overlay.layout, local)
    : null;

  return {
    display: overlay.display,
    layoutName: overlay.layout.name,
    workspaceName: overlay.workspaceName ?? "",
    isSweepSpanning: overlay.isSweepSpanning,
    isGridLocked: overlay.isGridLocked,
    tiles: tiles.map((tile) => ({
      id: tile.id,
      displayIndex: tile.displayIndex,
      x: tile.rect.x,
      y: tile.rect.y,
      width: tile.rect.width,
      height: tile.rect.height,
      covered: overlay.highlightedTarget
        ? snapTargetContainsTile(overlay.highlightedTarget, tile)
        : false,
    })),
    activeZone:
      overlay.highlightedTarget && activeRect
        ? {
            x: activeRect.x,
            y: activeRect.y,
            width: activeRect.width,
            height: activeRect.height,
            title: formatTargetTitle(overlay.highlightedTarget, tiles),
            sizeText: `${Math.round(activeRect.width)} × ${Math.round(activeRect.height)} px`,
          }
        : null,
    hintText: overlay.isSweepSpanning
      ? "Sweep across tiles · Release mouse to snap"
      : `Release to snap · Hold ${overlay.sweepModifierLabel} to sweep`,
  };
}

function buildEditorViewModel(
  display: DisplayInfo,
  spaceID: string | null,
  layout: GridLayout,
): KWinEditorViewModel {
  const local = {
    x: 0,
    y: 0,
    width: display.workArea.width,
    height: display.workArea.height,
  };
  const { tiles, dividers: mosaicDivs } = mosaicGeometry(layout, local);
  const dividers: KWinEditorDividerVM[] = [];
  const thickness = 10;

  if (!isMosaicLayout(layout)) {
    dividerPositions("column", layout, local).forEach((pos, idx) => {
      dividers.push({
        kind: "regular",
        id: `col-${idx}`,
        axis: "column",
        index: idx,
        x: Math.round(pos - thickness / 2),
        y: layout.outerMargin,
        width: thickness,
        height: Math.max(1, local.height - 2 * layout.outerMargin),
        ratio: layout.columnDividers[idx] ?? 0.5,
        bounds: local,
      });
    });
    dividerPositions("row", layout, local).forEach((pos, idx) => {
      dividers.push({
        kind: "regular",
        id: `row-${idx}`,
        axis: "row",
        index: idx,
        x: layout.outerMargin,
        y: Math.round(pos - thickness / 2),
        width: Math.max(1, local.width - 2 * layout.outerMargin),
        height: thickness,
        ratio: layout.rowDividers[idx] ?? 0.5,
        bounds: local,
      });
    });
  } else {
    for (const d of mosaicDivs) {
      dividers.push({
        kind: "mosaic",
        id: d.id,
        axis: d.axis,
        index: 0,
        x: d.axis === "column" ? Math.round(d.position - thickness / 2) : d.bounds.x,
        y: d.axis === "row" ? Math.round(d.position - thickness / 2) : d.bounds.y,
        width: d.axis === "column" ? thickness : d.bounds.width,
        height: d.axis === "row" ? thickness : d.bounds.height,
        ratio: d.ratio,
        bounds: d.bounds,
      });
    }
  }

  return {
    display,
    spaceID,
    layout,
    isMosaic: isMosaicLayout(layout),
    summaryLabel: getLayoutSummaryLabel(layout),
    tiles,
    dividers,
  };
}

/** Creates the KWin 6 script engine instance driven by QML signals in `contents/ui/main.qml`. */
export function createKWinEngine(
  initialStateJson: string,
  host: KWinHostBridge,
) {
  let initialState: WorkspaceState;
  try {
    initialState = initialStateJson.trim()
      ? parseWorkspaceStateJson(initialStateJson)
      : initialDefaultWorkspaceState();
  } catch {
    initialState = initialDefaultWorkspaceState();
  }

  let editorDisplay: DisplayInfo | null = null;
  let editorSpaceID: string | null = null;
  let editorDraft: GridLayout | null = null;
  let controller: TesserGridController;

  const adapter: CompositorAdapter = {
    getDisplays: () => host.getDisplays(),
    getActiveWorkspace: (displayID) => host.getActiveWorkspace(displayID),
    getFocusedWindow: () => host.getFocusedWindow(),
    getWindowFrame: (windowID) => host.getWindowFrame(windowID),
    setWindowFrame: (windowID, frame) => host.setWindowFrame(windowID, frame),
    persistState: (state) => host.saveWorkspaceStateJson(serializeWorkspaceStateJson(state)),
    showDragOverlay: (overlay) => host.onOverlayChanged(buildOverlayViewModel(overlay)),
    hideOverlay: () => host.onOverlayChanged(null),
    flashSnapFeedback: (display, layout, target) => {
      host.onOverlayChanged(
        buildOverlayViewModel({
          display,
          layout,
          highlightedTarget: target,
          isSweepSpanning: false,
          triggerModifier: "none",
          sweepModifierLabel: "Alt",
          workspaceName: host.getActiveWorkspace(display.id)?.name ?? null,
          isGridLocked: controller.state.settings.lockGridLayout,
        }),
      );
    },
    flashToast: (display, title, subtitle) => host.onToast(display, title, subtitle),
    toggleGridEditor: (display, spaceID) => {
      if (editorDraft) {
        editorDisplay = null;
        editorSpaceID = null;
        editorDraft = null;
        host.onEditorChanged(null);
        return;
      }
      editorDisplay = display;
      editorSpaceID = spaceID;
      editorDraft = controller.activeLayoutForDisplay(display.id);
      host.onOverlayChanged(null);
      host.onEditorChanged(buildEditorViewModel(display, spaceID, editorDraft));
    },
  };

  controller = new TesserGridController(initialState, adapter);

  function emitEditor(): void {
    if (editorDisplay && editorDraft) {
      host.onEditorChanged(buildEditorViewModel(editorDisplay, editorSpaceID, editorDraft));
    }
  }

  return {
    handleShortcut(action: ShortcutAction): void {
      controller.handleShortcutAction(action);
    },
    applyKConfigOverrides(cfg: {
      enableDragToSnap?: boolean;
      dragTrigger?: string;
      enableDividerAutoSpan?: boolean;
      dividerSpanThreshold?: number;
      enableLinkedWindowResizing?: boolean;
      lockGridLayout?: boolean;
      excludedAppIdentifiers?: string;
    }): void {
      const current = controller.state;
      const excluded =
        typeof cfg.excludedAppIdentifiers === "string"
          ? cfg.excludedAppIdentifiers
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : current.settings.excludedAppIdentifiers;

      controller.replaceState(
        {
          ...current,
          settings: {
            ...current.settings,
            enableDragToSnap: cfg.enableDragToSnap ?? current.settings.enableDragToSnap,
            dragTrigger:
              cfg.dragTrigger !== undefined
                ? normalizeDragTrigger(cfg.dragTrigger)
                : current.settings.dragTrigger,
            enableDividerAutoSpan:
              cfg.enableDividerAutoSpan ?? current.settings.enableDividerAutoSpan,
            dividerSpanThreshold:
              typeof cfg.dividerSpanThreshold === "number"
                ? Math.max(0, cfg.dividerSpanThreshold)
                : current.settings.dividerSpanThreshold,
            enableLinkedWindowResizing:
              cfg.enableLinkedWindowResizing ?? current.settings.enableLinkedWindowResizing,
            lockGridLayout: cfg.lockGridLayout ?? current.settings.lockGridLayout,
            excludedAppIdentifiers: excluded,
          },
        },
        false,
      );
    },
    beginMoveDrag(win: ManagedWindowInfo): boolean {
      return controller.beginMoveDrag(win);
    },
    updateMoveDrag(x: number, y: number, modifiers: ModifierState): void {
      controller.updateMoveDrag({ x, y }, modifiers);
    },
    endMoveDrag(modifiers: ModifierState): boolean {
      return controller.endMoveDrag(modifiers);
    },
    beginResizeDrag(win: ManagedWindowInfo, modifiers: ModifierState): boolean {
      return controller.beginResizeDrag(win, modifiers);
    },
    updateResizeDrag(liveFrame: Rect, modifiers: ModifierState): boolean {
      return controller.updateResizeDrag(liveFrame, modifiers);
    },
    endResizeDrag(finalFrame: Rect, modifiers: ModifierState): boolean {
      return controller.endResizeDrag(finalFrame, modifiers);
    },
    onWindowClosed(windowID: string): void {
      controller.onWindowClosed(windowID);
    },
    // Grid Editor actions invoked from QML
    editorDragDivider(
      divider: KWinEditorDividerVM,
      localX: number,
      localY: number,
      snapToFivePercent: boolean,
    ): void {
      if (!editorDraft || !editorDisplay) return;
      const snapStep = snapToFivePercent ? 0.05 : undefined;
      const localBounds = {
        x: 0,
        y: 0,
        width: editorDisplay.workArea.width,
        height: editorDisplay.workArea.height,
      };
      if (divider.kind === "regular") {
        const coord = divider.axis === "column" ? localX : localY;
        const frac = normalizedFraction(coord, divider.axis, editorDraft, localBounds);
        const res = moveDivider(editorDraft, divider.axis, divider.index, frac, snapStep);
        if (res) {
          editorDraft = res.layout;
          emitEditor();
        }
      } else {
        const coord = divider.axis === "column" ? localX : localY;
        const ratio = normalizedMosaicRatio(coord, {
          id: divider.id,
          axis: divider.axis,
          position: 0,
          bounds: divider.bounds,
          ratio: divider.ratio,
          firstPercent: 50,
          secondPercent: 50,
        });
        const next = moveMosaicDivider(editorDraft, divider.id, ratio, snapStep);
        if (next) {
          editorDraft = next;
          emitEditor();
        }
      }
    },
    editorAddTrack(axis: TrackAxis): void {
      if (!editorDraft) return;
      const next = addTrack(editorDraft, axis);
      if (next) {
        editorDraft = next;
        emitEditor();
      }
    },
    editorRemoveTrack(axis: TrackAxis): void {
      if (!editorDraft) return;
      const next = removeTrack(editorDraft, axis);
      if (next) {
        editorDraft = next;
        emitEditor();
      }
    },
    editorConvertToMosaic(): void {
      if (!editorDraft) return;
      editorDraft = convertLayoutToMosaic(editorDraft);
      emitEditor();
    },
    editorSplitTile(leafID: string, axis: TrackAxis): void {
      if (!editorDraft) return;
      const next = splitMosaicTile(editorDraft, leafID, axis);
      if (next) {
        editorDraft = next;
        emitEditor();
      }
    },
    editorRemoveTile(leafID: string): void {
      if (!editorDraft) return;
      const next = removeMosaicTile(editorDraft, leafID);
      if (next) {
        editorDraft = next;
        emitEditor();
      }
    },
    editorEqualize(): void {
      if (!editorDraft) return;
      editorDraft = equalizeLayout(editorDraft);
      emitEditor();
    },
    editorAdjustGap(delta: number): void {
      if (!editorDraft) return;
      editorDraft = {
        ...editorDraft,
        cellGap: Math.min(48, Math.max(0, editorDraft.cellGap + delta)),
      };
      emitEditor();
    },
    editorSaveAndClose(): void {
      if (editorDraft && editorDisplay) {
        controller.saveLayout(editorDraft, editorDisplay.id, editorSpaceID);
      }
      editorDisplay = null;
      editorSpaceID = null;
      editorDraft = null;
      host.onEditorChanged(null);
    },
    editorClose(): void {
      editorDisplay = null;
      editorSpaceID = null;
      editorDraft = null;
      host.onEditorChanged(null);
    },
  };
}
