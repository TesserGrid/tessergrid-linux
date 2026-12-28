import {
  ALL_NEW_LAYOUT_TEMPLATES,
  ALL_SHORTCUT_ACTIONS,
  type CompositorAdapter,
  type CreateLogicalWorkspaceInput,
  type DisplayInfo,
  GridEditorSession,
  type GridLayout,
  type LogicalWorkspace,
  type ManagedWindowInfo,
  type ModifierState,
  type NewLayoutTemplate,
  type OverlayState,
  type PendingActionSummary,
  type Rect,
  type ResolvedTile,
  SHORTCUT_ACTION_METADATA,
  type ShortcutAction,
  type SnapTarget,
  TesserGridController,
  type TrackAxis,
  type WorkspaceInfo,
  type WorkspaceState,
  cellSpanColumnCount,
  cellSpanRowCount,
  decodeLogicalWorkspace,
  defaultLinuxShortcuts,
  disambiguatedDisplayName,
  dividerPositions,
  editorDividersEqual,
  getColumnFractions,
  getLayoutSummaryLabel,
  getRowFractions,
  initialDefaultWorkspaceState,
  isMosaicLayout,
  isSingleCellSpan,
  mosaicGeometry,
  newLayoutTemplateDisplayName,
  normalizeDragTrigger,
  normalizeSweepModifier,
  parseWorkspaceStateJson,
  rectForTarget,
  resolveLayoutForWorkspace,
  resolveTiles,
  serializeWorkspaceStateJson,
  snapTargetContainsTile,
  toKdeShortcut,
} from "@tessergrid/grid-core";

export interface KWinHostBridge {
  getDisplays(): DisplayInfo[];
  getActiveWorkspace(displayID?: string): WorkspaceInfo | null;
  getWorkspaces?(displayID?: string): WorkspaceInfo[];
  getFocusedWindow(): ManagedWindowInfo | null;
  getWindowFrame(windowID: string): Rect | null;
  setWindowFrame(windowID: string, frame: Rect): boolean;
  switchToWorkspace?(spaceID: string): boolean;
  applyWorkspaceAppVisibility?(
    assignedAppIDs: ReadonlySet<string>,
    hideOtherApps: boolean,
    excludedAppIDs: ReadonlySet<string>,
  ): void;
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
  readonly isFlashMode: boolean;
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

export interface KWinEditorTileVM {
  readonly id: string;
  readonly displayIndex: number;
  readonly title: string;
  readonly widthPct: number;
  readonly heightPct: number;
  readonly rect: Rect;
  readonly leafID: string | null;
  readonly isAdjacent: boolean;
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
  readonly isDragging: boolean;
  readonly isFocused: boolean;
  readonly firstPercent: number;
  readonly secondPercent: number;
}

export interface KWinEditorSnapTickVM {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly isMajor: boolean;
}

export interface KWinEditorLayoutOption {
  readonly id: string;
  readonly name: string;
  readonly summaryLabel: string;
  readonly isDefault: boolean;
}

export interface KWinEditorDisplayOption {
  readonly id: string;
  readonly label: string;
}

export interface KWinEditorTemplateOption {
  readonly id: NewLayoutTemplate;
  readonly label: string;
}

export interface KWinEditorViewModel {
  readonly display: DisplayInfo;
  readonly displays: KWinEditorDisplayOption[];
  readonly spaceID: string | null;
  readonly workspaceLabel: string;
  readonly layout: GridLayout;
  readonly isMosaic: boolean;
  readonly summaryLabel: string;
  readonly tiles: KWinEditorTileVM[];
  readonly dividers: KWinEditorDividerVM[];
  readonly snapRulerTicks: KWinEditorSnapTickVM[];
  readonly activeReadout: { readonly text: string; readonly x: number; readonly y: number } | null;
  readonly hudAtTop: boolean;
  readonly isShiftSnapActive: boolean;
  readonly defaultLayouts: KWinEditorLayoutOption[];
  readonly customLayouts: KWinEditorLayoutOption[];
  readonly templates: KWinEditorTemplateOption[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly hasUnsavedChanges: boolean;
  readonly willForkDefaultOnSave: boolean;
  readonly canDeleteCurrentLayout: boolean;
  readonly pendingUnsaved: PendingActionSummary | null;
}

export interface KWinShortcutSpec {
  readonly action: ShortcutAction;
  readonly id: string;
  readonly title: string;
  readonly defaultKey: string;
}

export interface KWinWorkspaceShortcutSpec {
  readonly kind: "workspace" | "clearWorkspace" | "desktop";
  readonly index: number;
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

export function getKWinWorkspaceShortcutSpecs(slotCount = 8): KWinWorkspaceShortcutSpec[] {
  const specs: KWinWorkspaceShortcutSpec[] = [];
  for (let i = 0; i < slotCount; i += 1) {
    specs.push({
      kind: "workspace",
      index: i,
      id: `tessergrid_workspace_${i + 1}`,
      title: `TesserGrid: Activate App Workspace ${i + 1}`,
      defaultKey: "",
    });
  }
  specs.push({
    kind: "clearWorkspace",
    index: -1,
    id: "tessergrid_workspace_clear",
    title: "TesserGrid: Clear Active App Workspace",
    defaultKey: "",
  });
  for (let i = 0; i < slotCount; i += 1) {
    specs.push({
      kind: "desktop",
      index: i,
      id: `tessergrid_desktop_${i + 1}`,
      title: `TesserGrid: Switch to Desktop ${i + 1}`,
      defaultKey: "",
    });
  }
  return specs;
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

function buildOverlayViewModel(
  overlay: OverlayState,
  isFlashMode = false,
): KWinOverlayViewModel {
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
    isFlashMode,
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
  session: GridEditorSession,
  spaceID: string | null,
): KWinEditorViewModel {
  const display = session.targetDisplay;
  const layout = session.draftLayout;
  const local = {
    x: 0,
    y: 0,
    width: display.workArea.width,
    height: display.workArea.height,
  };
  const { tiles: rawTiles, dividers: mosaicDivs } = mosaicGeometry(layout, local);
  const colFractions = getColumnFractions(layout);
  const rowFractions = getRowFractions(layout);
  const usableW = Math.max(1, local.width - layout.outerMargin * 2);
  const usableH = Math.max(1, local.height - layout.outerMargin * 2);

  const tiles: KWinEditorTileVM[] = rawTiles.map((tile) => {
    const isAdjacent = tile.leafID
      ? session.isMosaicTileAdjacentToActiveDivider(tile.leafID)
      : tile.cellSpan
        ? session.isCellAdjacentToActiveDivider(tile.cellSpan.rowStart, tile.cellSpan.colStart)
        : false;
    return {
      id: tile.id,
      displayIndex: tile.displayIndex,
      title: tile.cellSpan
        ? `R${tile.cellSpan.rowStart + 1} · C${tile.cellSpan.colStart + 1}`
        : `Tile ${tile.displayIndex}`,
      widthPct: tile.cellSpan
        ? Math.round((colFractions[tile.cellSpan.colStart] ?? 0) * 100)
        : Math.round((tile.rect.width / usableW) * 100),
      heightPct: tile.cellSpan
        ? Math.round((rowFractions[tile.cellSpan.rowStart] ?? 0) * 100)
        : Math.round((tile.rect.height / usableH) * 100),
      rect: tile.rect,
      leafID: tile.leafID,
      isAdjacent,
    };
  });

  const dividers: KWinEditorDividerVM[] = [];
  const thickness = 10;
  let activeReadout: { text: string; x: number; y: number } | null = null;

  if (!isMosaicLayout(layout)) {
    dividerPositions("column", layout, local).forEach((pos, idx) => {
      const ref = { kind: "regular" as const, axis: "column" as const, index: idx };
      const isDragging = editorDividersEqual(session.activeDivider, ref);
      const isFocused = editorDividersEqual(session.focusedDivider, ref);
      const firstPercent = Math.round((colFractions[idx] ?? 0) * 100);
      const secondPercent = Math.round((colFractions[idx + 1] ?? 0) * 100);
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
        isDragging,
        isFocused,
        firstPercent,
        secondPercent,
      });
      if (isDragging) {
        activeReadout = {
          text: session.isShiftSnapActive
            ? `${firstPercent}% | ${secondPercent}%  ·  5% SNAP`
            : `${firstPercent}% | ${secondPercent}%`,
          x: Math.round(pos),
          y: Math.round(local.height / 2 - 44),
        };
      }
    });
    dividerPositions("row", layout, local).forEach((pos, idx) => {
      const ref = { kind: "regular" as const, axis: "row" as const, index: idx };
      const isDragging = editorDividersEqual(session.activeDivider, ref);
      const isFocused = editorDividersEqual(session.focusedDivider, ref);
      const firstPercent = Math.round((rowFractions[idx] ?? 0) * 100);
      const secondPercent = Math.round((rowFractions[idx + 1] ?? 0) * 100);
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
        isDragging,
        isFocused,
        firstPercent,
        secondPercent,
      });
      if (isDragging) {
        activeReadout = {
          text: session.isShiftSnapActive
            ? `${firstPercent}% / ${secondPercent}%  ·  5% SNAP`
            : `${firstPercent}% / ${secondPercent}%`,
          x: Math.round(local.width / 2),
          y: Math.round(pos - 36),
        };
      }
    });
  } else {
    for (const d of mosaicDivs) {
      const ref = { kind: "mosaic" as const, splitID: d.id };
      const isDragging = editorDividersEqual(session.activeDivider, ref);
      const isFocused = editorDividersEqual(session.focusedDivider, ref);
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
        isDragging,
        isFocused,
        firstPercent: d.firstPercent,
        secondPercent: d.secondPercent,
      });
      if (isDragging) {
        const sep = d.axis === "column" ? "|" : "/";
        activeReadout = {
          text: session.isShiftSnapActive
            ? `${d.firstPercent}% ${sep} ${d.secondPercent}%  ·  5% SNAP`
            : `${d.firstPercent}% ${sep} ${d.secondPercent}%`,
          x:
            d.axis === "column"
              ? Math.round(d.position)
              : Math.round(d.bounds.x + d.bounds.width / 2),
          y:
            d.axis === "column"
              ? Math.round(d.bounds.y + d.bounds.height / 2 - 44)
              : Math.round(d.position - 36),
        };
      }
    }
  }

  const snapRulerTicks: KWinEditorSnapTickVM[] = [];
  if (session.activeDivider?.kind === "regular" && session.isShiftSnapActive) {
    const axis = session.activeDivider.axis;
    const margin = layout.outerMargin;
    for (let step = 1; step < 20; step += 1) {
      const frac = step * 0.05;
      const isMajor = step % 5 === 0;
      if (axis === "column") {
        snapRulerTicks.push({
          x: Math.round(margin + frac * usableW),
          y: margin + 4,
          width: isMajor ? 2 : 1,
          height: isMajor ? 22 : 12,
          isMajor,
        });
      } else {
        snapRulerTicks.push({
          x: margin + 4,
          y: Math.round(margin + frac * usableH),
          width: isMajor ? 22 : 12,
          height: isMajor ? 2 : 1,
          isMajor,
        });
      }
    }
  }

  const toOption = (l: GridLayout): KWinEditorLayoutOption => ({
    id: l.id,
    name: l.name,
    summaryLabel: getLayoutSummaryLabel(l),
    isDefault: l.isDefault,
  });

  return {
    display,
    displays: session.displays.map((d) => ({
      id: d.id,
      label: disambiguatedDisplayName(d, session.displays),
    })),
    spaceID,
    workspaceLabel: session.workspaceLabel ?? "",
    layout,
    isMosaic: isMosaicLayout(layout),
    summaryLabel: getLayoutSummaryLabel(layout),
    tiles,
    dividers,
    snapRulerTicks,
    activeReadout,
    hudAtTop: session.hudAtTop,
    isShiftSnapActive: session.isShiftSnapActive,
    defaultLayouts: session.defaultLayouts.map(toOption),
    customLayouts: session.customLayouts.map(toOption),
    templates: ALL_NEW_LAYOUT_TEMPLATES.map((t) => ({
      id: t,
      label: newLayoutTemplateDisplayName(t),
    })),
    canUndo: session.canUndo,
    canRedo: session.canRedo,
    hasUnsavedChanges: session.hasUnsavedChanges,
    willForkDefaultOnSave: session.willForkDefaultOnSave,
    canDeleteCurrentLayout: session.canDeleteCurrentLayout,
    pendingUnsaved: session.pendingUnsavedAction
      ? session.pendingActionSummary(session.pendingUnsavedAction)
      : null,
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

  let editorSession: GridEditorSession | null = null;
  let editorSpaceID: string | null = null;
  let controller: TesserGridController;

  function emitEditor(): void {
    if (editorSession) {
      host.onEditorChanged(buildEditorViewModel(editorSession, editorSpaceID));
    } else {
      host.onEditorChanged(null);
    }
  }

  function closeEditorImmediate(): void {
    editorSession = null;
    editorSpaceID = null;
    controller.setGridEditorOpen(false);
    host.onEditorChanged(null);
  }

  const adapter: CompositorAdapter = {
    getDisplays: () => host.getDisplays(),
    getActiveWorkspace: (displayID) => host.getActiveWorkspace(displayID),
    getWorkspaces: (displayID) => host.getWorkspaces?.(displayID) ?? [],
    getFocusedWindow: () => host.getFocusedWindow(),
    getWindowFrame: (windowID) => host.getWindowFrame(windowID),
    setWindowFrame: (windowID, frame) => host.setWindowFrame(windowID, frame),
    switchToWorkspace: (spaceID) => host.switchToWorkspace?.(spaceID) ?? false,
    applyWorkspaceAppVisibility: (assignedAppIDs, hideOtherApps, excludedAppIDs) =>
      host.applyWorkspaceAppVisibility?.(assignedAppIDs, hideOtherApps, excludedAppIDs),
    persistState: (state) => host.saveWorkspaceStateJson(serializeWorkspaceStateJson(state)),
    showDragOverlay: (overlay) =>
      host.onOverlayChanged(
        buildOverlayViewModel(
          controller.state.settings.showWorkspaceNameInMenuBar
            ? overlay
            : { ...overlay, workspaceName: null },
          false,
        ),
      ),
    hideOverlay: () => host.onOverlayChanged(null),
    flashSnapFeedback: (display, layout, target) => {
      host.onOverlayChanged(
        buildOverlayViewModel(
          {
            display,
            layout,
            highlightedTarget: target,
            isSweepSpanning: false,
            triggerModifier: "none",
            sweepModifierLabel: "Alt",
            workspaceName: controller.state.settings.showWorkspaceNameInMenuBar
              ? controller.activeWorkspaceDisplayName(display.id)
              : null,
            isGridLocked: controller.state.settings.lockGridLayout,
          },
          true,
        ),
      );
    },
    flashToast: (display, title, subtitle) => host.onToast(display, title, subtitle),
    toggleGridEditor: (display, spaceID) => {
      if (editorSession) {
        editorSession.requestCancel();
        if (editorSession) emitEditor();
        return;
      }
      const displays = host.getDisplays();
      const ws = host.getActiveWorkspace(display.id);
      const initialLayout = controller.activeLayoutForDisplay(display.id);
      editorSpaceID = spaceID;
      controller.setGridEditorOpen(true);
      host.onOverlayChanged(null);

      editorSession = new GridEditorSession({
        displays: displays.length > 0 ? displays : [display],
        targetDisplay: display,
        workspaceLabel: ws ? controller.displayNameForWorkspace(ws) : null,
        allLayouts: controller.state.layouts,
        initialLayout,
        callbacks: {
          onSelectDisplay: (nextDisplay) => {
            const nextWS = host.getActiveWorkspace(nextDisplay.id);
            editorSpaceID = nextWS?.id ?? null;
            const nextLayout = resolveLayoutForWorkspace(
              controller.state,
              nextDisplay.id,
              editorSpaceID,
            );
            editorSession?.loadDisplay(
              nextDisplay,
              nextLayout,
              nextWS ? controller.displayNameForWorkspace(nextWS) : null,
            );
            emitEditor();
          },
          onSaveAndApply: (saved, targetDisplay) => {
            const targetSpace = editorSpaceID;
            closeEditorImmediate();
            controller.saveLayout(saved, targetDisplay.id, targetSpace);
          },
          onSaveLayoutOnly: (saved, targetDisplay) => {
            controller.saveLayoutOnly(saved, targetDisplay.id, editorSpaceID);
          },
          onCreateLayout: (created, targetDisplay) => {
            controller.saveLayout(created, targetDisplay.id, editorSpaceID);
          },
          onDeleteLayout: (layoutID) => controller.removeLayout(layoutID),
          onResetAllLayouts: () => controller.resetAllLayoutsToDefaults(),
          onCancel: () => closeEditorImmediate(),
        },
      });
      emitEditor();
    },
  };

  controller = new TesserGridController(initialState, adapter);

  return {
    getState(): WorkspaceState {
      return controller.state;
    },
    handleShortcut(action: ShortcutAction): void {
      controller.handleShortcutAction(action);
    },
    applyKConfigOverrides(cfg: {
      enableDragToSnap?: boolean;
      dragTrigger?: string;
      sweepModifier?: string;
      enableDividerAutoSpan?: boolean;
      dividerSpanThreshold?: number;
      enableLinkedWindowResizing?: boolean;
      lockGridLayout?: boolean;
      showWorkspaceNameInMenuBar?: boolean;
      excludedAppIdentifiers?: string;
      spaceNamesJson?: string;
      logicalWorkspacesJson?: string;
    }): void {
      const current = controller.state;
      const excluded =
        typeof cfg.excludedAppIdentifiers === "string"
          ? cfg.excludedAppIdentifiers
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : current.settings.excludedAppIdentifiers;

      let spaceNames = current.spaceNames;
      if (typeof cfg.spaceNamesJson === "string") {
        const trimmed = cfg.spaceNamesJson.trim();
        if (trimmed.length === 0) {
          spaceNames = {};
        } else {
          try {
            const parsed = JSON.parse(trimmed) as Record<string, unknown>;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              const nextNames: Record<string, string> = {};
              for (const [k, v] of Object.entries(parsed)) {
                if (typeof v === "string" && v.trim().length > 0 && k.trim().length > 0) {
                  nextNames[k.trim()] = v.trim();
                }
              }
              spaceNames = nextNames;
            }
          } catch {
            // Ignore malformed JSON in KConfig
          }
        }
      }

      let logicalWorkspaces = current.logicalWorkspaces;
      if (typeof cfg.logicalWorkspacesJson === "string") {
        const trimmed = cfg.logicalWorkspacesJson.trim();
        if (trimmed.length === 0) {
          logicalWorkspaces = [];
        } else {
          try {
            const parsed = JSON.parse(trimmed) as unknown;
            if (Array.isArray(parsed)) {
              const decoded: LogicalWorkspace[] = [];
              for (const item of parsed) {
                const ws = decodeLogicalWorkspace(item);
                if (ws) decoded.push(ws);
              }
              logicalWorkspaces = decoded;
            }
          } catch {
            // Ignore malformed JSON in KConfig
          }
        }
      }

      const activeLogicalWorkspaceID =
        current.activeLogicalWorkspaceID &&
        logicalWorkspaces.some((w) => w.id === current.activeLogicalWorkspaceID)
          ? current.activeLogicalWorkspaceID
          : null;

      controller.replaceState(
        {
          ...current,
          spaceNames,
          logicalWorkspaces,
          activeLogicalWorkspaceID,
          settings: {
            ...current.settings,
            enableDragToSnap: cfg.enableDragToSnap ?? current.settings.enableDragToSnap,
            dragTrigger:
              cfg.dragTrigger !== undefined
                ? normalizeDragTrigger(cfg.dragTrigger)
                : current.settings.dragTrigger,
            sweepModifier:
              cfg.sweepModifier !== undefined
                ? normalizeSweepModifier(cfg.sweepModifier)
                : current.settings.sweepModifier,
            enableDividerAutoSpan:
              cfg.enableDividerAutoSpan ?? current.settings.enableDividerAutoSpan,
            dividerSpanThreshold:
              typeof cfg.dividerSpanThreshold === "number"
                ? Math.max(0, cfg.dividerSpanThreshold)
                : current.settings.dividerSpanThreshold,
            enableLinkedWindowResizing:
              cfg.enableLinkedWindowResizing ?? current.settings.enableLinkedWindowResizing,
            lockGridLayout: cfg.lockGridLayout ?? current.settings.lockGridLayout,
            showWorkspaceNameInMenuBar:
              cfg.showWorkspaceNameInMenuBar ?? current.settings.showWorkspaceNameInMenuBar,
            excludedAppIdentifiers: excluded,
          },
        },
        false,
      );
    },
    getMenuBarWorkspaceLabel(): string | null {
      return controller.menuBarWorkspaceLabel();
    },
    createLogicalWorkspace(input: CreateLogicalWorkspaceInput): LogicalWorkspace {
      return controller.createLogicalWorkspace(input);
    },
    deleteLogicalWorkspace(id: string): boolean {
      return controller.deleteLogicalWorkspace(id);
    },
    activateLogicalWorkspace(id: string, showFeedback = true): boolean {
      return controller.activateLogicalWorkspace(id, showFeedback);
    },
    activateLogicalWorkspaceByIndex(index: number, showFeedback = true): boolean {
      const ws = controller.logicalWorkspaces[index];
      if (!ws) return false;
      return controller.activateLogicalWorkspace(ws.id, showFeedback);
    },
    clearActiveLogicalWorkspace(): void {
      controller.clearActiveLogicalWorkspace();
    },
    setCustomSpaceName(spaceID: string, name: string | null): void {
      controller.setCustomSpaceName(spaceID, name);
    },
    switchToDesktopWorkspace(spaceID: string, showFeedback = true): boolean {
      return controller.switchToDesktopWorkspace(spaceID, showFeedback);
    },
    switchToDesktopByIndex(index: number, showFeedback = true): boolean {
      const all = host.getWorkspaces?.() ?? [];
      const target = all[index];
      if (!target) return false;
      return controller.switchToDesktopWorkspace(target.id, showFeedback);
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
      if (!editorSession) return;
      const snapStep = snapToFivePercent ? 0.05 : undefined;
      const localBounds = {
        x: 0,
        y: 0,
        width: editorSession.targetDisplay.workArea.width,
        height: editorSession.targetDisplay.workArea.height,
      };
      if (divider.kind === "regular") {
        const coord = divider.axis === "column" ? localX : localY;
        if (editorSession.dragDivider(divider.axis, divider.index, coord, localBounds, snapStep)) {
          emitEditor();
        }
      } else {
        const coord = divider.axis === "column" ? localX : localY;
        const ok = editorSession.dragMosaicDivider(
          {
            id: divider.id,
            axis: divider.axis,
            position: 0,
            bounds: divider.bounds,
            ratio: divider.ratio,
            firstPercent: divider.firstPercent,
            secondPercent: divider.secondPercent,
          },
          coord,
          snapStep,
        );
        if (ok) emitEditor();
      }
    },
    editorEndDividerDrag(): void {
      if (!editorSession) return;
      editorSession.endDividerDrag();
      emitEditor();
    },
    editorToggleHudPosition(): void {
      if (!editorSession) return;
      editorSession.toggleHudPosition();
      emitEditor();
    },
    editorSetName(name: string, continuous = true): void {
      if (!editorSession) return;
      if (editorSession.setName(name, continuous)) emitEditor();
    },
    editorEndContinuousEdit(): void {
      if (!editorSession) return;
      editorSession.endContinuousEdit();
      emitEditor();
    },
    editorCycleFocusedDivider(direction: 1 | -1): void {
      if (!editorSession) return;
      editorSession.cycleFocusedDivider(direction);
      emitEditor();
    },
    editorNudgeFocusedDivider(
      direction: "left" | "right" | "up" | "down",
      finePrecision: boolean,
    ): void {
      if (!editorSession) return;
      if (editorSession.nudgeFocusedDivider(direction, finePrecision)) emitEditor();
    },
    editorRemoveFocusedDivider(): void {
      if (!editorSession) return;
      if (editorSession.removeFocusedDivider()) emitEditor();
    },
    editorRemoveDivider(axis: TrackAxis, index: number): void {
      if (!editorSession) return;
      if (editorSession.removeDivider(axis, index)) emitEditor();
    },
    editorEqualizeAxis(axis?: TrackAxis): void {
      if (!editorSession) return;
      if (editorSession.equalize(axis)) emitEditor();
    },
    editorUndo(): void {
      if (!editorSession) return;
      if (editorSession.undo()) emitEditor();
    },
    editorRedo(): void {
      if (!editorSession) return;
      if (editorSession.redo()) emitEditor();
    },
    editorSelectPreset(layoutID: string): void {
      if (!editorSession) return;
      editorSession.requestSelectPreset(layoutID);
      emitEditor();
    },
    editorSelectDisplay(displayID: string): void {
      if (!editorSession) return;
      const target = editorSession.displays.find((d) => d.id === displayID);
      if (!target) return;
      editorSession.requestSelectDisplay(target);
      emitEditor();
    },
    editorCreateNewPreset(template: NewLayoutTemplate): void {
      if (!editorSession) return;
      editorSession.requestCreateNewPreset(template);
      emitEditor();
    },
    editorDuplicatePreset(): void {
      if (!editorSession) return;
      editorSession.duplicateCurrentPreset();
      emitEditor();
    },
    editorDeletePreset(): void {
      if (!editorSession) return;
      if (editorSession.deleteCurrentPreset()) emitEditor();
    },
    editorResetAllLayouts(): void {
      if (!editorSession) return;
      editorSession.resetAllLayouts();
      emitEditor();
    },
    editorAddTrack(axis: TrackAxis): void {
      if (!editorSession) return;
      if (editorSession.addTrack(axis)) emitEditor();
    },
    editorRemoveTrack(axis: TrackAxis): void {
      if (!editorSession) return;
      if (editorSession.removeTrack(axis)) emitEditor();
    },
    editorConvertToMosaic(): void {
      if (!editorSession) return;
      if (editorSession.convertToDynamicMosaic()) emitEditor();
    },
    editorSplitTile(leafID: string, axis: TrackAxis): void {
      if (!editorSession) return;
      if (editorSession.splitMosaicTile(leafID, axis)) emitEditor();
    },
    editorRemoveTile(leafID: string): void {
      if (!editorSession) return;
      if (editorSession.removeMosaicTile(leafID)) emitEditor();
    },
    editorEqualize(): void {
      if (!editorSession) return;
      if (editorSession.equalize()) emitEditor();
    },
    editorAdjustGap(delta: number): void {
      if (!editorSession) return;
      if (editorSession.adjustWindowGap(delta)) emitEditor();
    },
    editorAdjustMargin(delta: number): void {
      if (!editorSession) return;
      if (editorSession.adjustOuterMargin(delta)) emitEditor();
    },
    editorSaveAndClose(): void {
      if (!editorSession) return;
      editorSession.saveAndClose();
    },
    editorRequestClose(): void {
      if (!editorSession) return;
      editorSession.requestCancel();
      if (editorSession) emitEditor();
    },
    editorConfirmPendingAction(saveFirst: boolean): void {
      if (!editorSession) return;
      editorSession.confirmPendingAction(saveFirst);
      if (editorSession) emitEditor();
    },
    editorCancelPendingAction(): void {
      if (!editorSession) return;
      editorSession.cancelPendingAction();
      emitEditor();
    },
    editorClose(): void {
      closeEditorImmediate();
    },
  };
}
