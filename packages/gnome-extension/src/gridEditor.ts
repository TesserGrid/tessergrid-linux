import Clutter from "gi://Clutter";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import {
  ALL_NEW_LAYOUT_TEMPLATES,
  type DisplayInfo,
  GridEditorSession,
  type GridLayout,
  type NewLayoutTemplate,
  type ResolvedMosaicDivider,
  type TrackAxis,
  disambiguatedDisplayName,
  dividerPositions,
  editorDividersEqual,
  getColumnCount,
  getColumnFractions,
  getLayoutSummaryLabel,
  getRowCount,
  getRowFractions,
  isMosaicLayout,
  mosaicGeometry,
  newLayoutTemplateDisplayName,
} from "@tessergrid/grid-core";

export interface GnomeGridEditorOpenOptions {
  readonly displays: readonly DisplayInfo[];
  readonly targetDisplay: DisplayInfo;
  readonly spaceID: string | null;
  readonly workspaceLabel: string | null;
  readonly allLayouts: readonly GridLayout[];
  readonly initialLayout: GridLayout;
  readonly layoutForDisplay: (display: DisplayInfo) => {
    layout: GridLayout;
    spaceID: string | null;
    workspaceLabel: string | null;
  };
  readonly onSaveAndApply: (
    layout: GridLayout,
    display: DisplayInfo,
    spaceID: string | null,
  ) => void;
  readonly onSaveLayoutOnly: (
    layout: GridLayout,
    display: DisplayInfo,
    spaceID: string | null,
  ) => void;
  readonly onCreateLayout: (
    layout: GridLayout,
    display: DisplayInfo,
    spaceID: string | null,
  ) => void;
  readonly onDeleteLayout: (layoutID: string) => boolean;
  readonly onResetAllLayouts: () => readonly GridLayout[];
  readonly onClose: () => void;
}

type ActiveDrag =
  | { kind: "regular"; axis: TrackAxis; index: number }
  | { kind: "mosaic"; divider: ResolvedMosaicDivider };

type ActivePopover =
  | { kind: "presets" }
  | { kind: "newTemplate" }
  | { kind: "displays" }
  | { kind: "dividerMenu"; axis: TrackAxis; index: number | null; x: number; y: number }
  | null;

type ActiveConfirmation =
  | { kind: "delete" }
  | { kind: "resetAll" }
  | { kind: "externalApply"; layout: GridLayout; onConfirm: () => void }
  | null;

/**
 * Fullscreen modal interactive Grid Layout Editor rendered directly inside GNOME Shell.
 * Full feature parity with `tessergrid-macos` v0.1.6:
 * - 50-step Undo/Redo with coalesced divider drags & layout renames
 * - Inline layout rename, Default/Custom grouping & automatic Default → Custom forking
 * - Keyboard divider editing (Tab/Shift+Tab focus, Arrow 5% / Alt+Arrow 1%, Delete to remove)
 * - Live divider drag percentage readout pill & 5% Shift snap ruler guides
 * - Tile percentages & adjacent-tile highlighting, right-click divider context actions
 * - Top/Bottom toolbar anchor toggle, hover tooltips, and unsaved/destructive confirmations
 */
export class GnomeGridEditorController {
  private root: St.Widget | null = null;
  private tooltipActor: St.Label | null = null;
  private isEditingName = false;
  private modalGrab: unknown = null;
  private session: GridEditorSession | null = null;
  private spaceID: string | null = null;
  private openOptions: GnomeGridEditorOpenOptions | null = null;
  private activeDrag: ActiveDrag | null = null;
  private activePopover: ActivePopover = null;
  private activeConfirmation: ActiveConfirmation = null;

  get isOpen(): boolean {
    return this.root !== null;
  }

  get hasUnsavedChanges(): boolean {
    return this.isOpen && (this.session?.hasUnsavedChanges ?? false);
  }

  get unsavedLayoutName(): string | null {
    if (!this.hasUnsavedChanges || !this.session) return null;
    return this.session.draftLayout.name;
  }

  open(options: GnomeGridEditorOpenOptions): void {
    this.close();
    this.openOptions = options;
    this.spaceID = options.spaceID;
    this.activeDrag = null;
    this.activePopover = null;
    this.activeConfirmation = null;
    this.isEditingName = false;

    this.session = new GridEditorSession({
      displays: options.displays,
      targetDisplay: options.targetDisplay,
      workspaceLabel: options.workspaceLabel,
      allLayouts: options.allLayouts,
      initialLayout: options.initialLayout,
      callbacks: {
        onSelectDisplay: (nextDisplay) => {
          this.switchDisplay(nextDisplay);
        },
        onSaveAndApply: (saved, targetDisplay) => {
          const currentSpace = this.spaceID;
          const opts = this.openOptions;
          this.close();
          opts?.onSaveAndApply(saved, targetDisplay, currentSpace);
        },
        onSaveLayoutOnly: (saved, targetDisplay) => {
          this.openOptions?.onSaveLayoutOnly(saved, targetDisplay, this.spaceID);
        },
        onCreateLayout: (created, targetDisplay) => {
          this.openOptions?.onCreateLayout(created, targetDisplay, this.spaceID);
        },
        onDeleteLayout: (layoutID) => {
          return this.openOptions?.onDeleteLayout(layoutID) ?? false;
        },
        onResetAllLayouts: () => {
          return this.openOptions?.onResetAllLayouts() ?? [];
        },
        onCancel: () => {
          this.close();
        },
      },
    });

    const display = options.targetDisplay;
    const root = new St.Widget({
      style_class: "tessergrid-editor-backdrop",
      x: display.workArea.x,
      y: display.workArea.y,
      width: display.workArea.width,
      height: display.workArea.height,
      reactive: true,
      can_focus: true,
    });

    root.connect("key-press-event", (_actor: unknown, event: unknown) => {
      if (!this.session) return Clutter.EVENT_PROPAGATE;
      const ev = event as Clutter.ClutterEvent;
      const sym = ev.get_key_symbol();
      const mods = ev.get_state();
      const ctrl = (mods & Clutter.ModifierType.CONTROL_MASK) !== 0;
      const shift = (mods & Clutter.ModifierType.SHIFT_MASK) !== 0;
      const alt = (mods & Clutter.ModifierType.MOD1_MASK) !== 0;

      if (sym === Clutter.KEY_Escape) {
        if (this.isEditingName) {
          this.isEditingName = false;
          this.session.endContinuousEdit();
          this.render();
          return Clutter.EVENT_STOP;
        }
        if (this.activeConfirmation) {
          this.activeConfirmation = null;
          this.render();
          return Clutter.EVENT_STOP;
        }
        if (this.session.pendingUnsavedAction) {
          this.session.cancelPendingAction();
          this.render();
          return Clutter.EVENT_STOP;
        }
        if (this.activePopover) {
          this.activePopover = null;
          this.render();
          return Clutter.EVENT_STOP;
        }
        this.requestCancel();
        return Clutter.EVENT_STOP;
      }

      if (this.activeConfirmation || this.session.pendingUnsavedAction) {
        return Clutter.EVENT_STOP;
      }

      // While typing into the inline layout name field, only intercept Ctrl+Enter / Ctrl+Z
      if (this.isEditingName) {
        if (ctrl && (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter)) {
          this.session.endContinuousEdit();
          this.session.saveAndClose();
          return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
      }

      if (ctrl && (sym === Clutter.KEY_z || sym === Clutter.KEY_Z)) {
        if (shift) {
          if (this.session.redo()) this.render();
        } else {
          if (this.session.undo()) this.render();
        }
        return Clutter.EVENT_STOP;
      }
      if (ctrl && (sym === Clutter.KEY_y || sym === Clutter.KEY_Y)) {
        if (this.session.redo()) this.render();
        return Clutter.EVENT_STOP;
      }

      // Tab / Shift+Tab cycles keyboard-focused divider
      if (sym === Clutter.KEY_Tab || sym === Clutter.KEY_ISO_Left_Tab) {
        this.session.cycleFocusedDivider(shift || sym === Clutter.KEY_ISO_Left_Tab ? -1 : 1);
        this.render();
        return Clutter.EVENT_STOP;
      }

      // Arrow keys nudge the focused divider (5%, or 1% with Alt)
      if (sym === Clutter.KEY_Left && this.session.nudgeFocusedDivider("left", alt)) {
        this.render();
        return Clutter.EVENT_STOP;
      }
      if (sym === Clutter.KEY_Right && this.session.nudgeFocusedDivider("right", alt)) {
        this.render();
        return Clutter.EVENT_STOP;
      }
      if (sym === Clutter.KEY_Up && this.session.nudgeFocusedDivider("up", alt)) {
        this.render();
        return Clutter.EVENT_STOP;
      }
      if (sym === Clutter.KEY_Down && this.session.nudgeFocusedDivider("down", alt)) {
        this.render();
        return Clutter.EVENT_STOP;
      }

      // Delete / BackSpace removes focused regular divider
      if (
        (sym === Clutter.KEY_Delete || sym === Clutter.KEY_BackSpace) &&
        this.session.removeFocusedDivider()
      ) {
        this.render();
        return Clutter.EVENT_STOP;
      }

      if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
        this.session.saveAndClose();
        return Clutter.EVENT_STOP;
      }
      return Clutter.EVENT_PROPAGATE;
    });

    root.connect("motion-event", (_actor: unknown, event: unknown) => {
      if (!this.activeDrag || !this.session) {
        return Clutter.EVENT_PROPAGATE;
      }
      const displayArea = this.session.targetDisplay.workArea;
      const ev = event as Clutter.ClutterEvent;
      const [stageX, stageY] = ev.get_coords();
      const localX = stageX - displayArea.x;
      const localY = stageY - displayArea.y;
      const mods = ev.get_state();
      const snapStep = (mods & Clutter.ModifierType.SHIFT_MASK) !== 0 ? 0.05 : undefined;
      const localBounds = {
        x: 0,
        y: 0,
        width: displayArea.width,
        height: displayArea.height,
      };

      if (this.activeDrag.kind === "regular") {
        const coord = this.activeDrag.axis === "column" ? localX : localY;
        if (
          this.session.dragDivider(
            this.activeDrag.axis,
            this.activeDrag.index,
            coord,
            localBounds,
            snapStep,
          )
        ) {
          this.render();
        }
      } else {
        const coord = this.activeDrag.divider.axis === "column" ? localX : localY;
        if (this.session.dragMosaicDivider(this.activeDrag.divider, coord, snapStep)) {
          this.render();
        }
      }
      return Clutter.EVENT_STOP;
    });

    root.connect("button-release-event", () => {
      if (this.activeDrag && this.session) {
        this.activeDrag = null;
        this.session.endDividerDrag();
        this.render();
        return Clutter.EVENT_STOP;
      }
      return Clutter.EVENT_PROPAGATE;
    });

    this.root = root;
    Main.layoutManager.uiGroup.add_child(root);
    this.modalGrab = Main.pushModal(root);
    this.render();
  }

  requestCancel(): void {
    if (!this.session) {
      this.close();
      return;
    }
    this.isEditingName = false;
    this.activePopover = null;
    this.activeConfirmation = null;
    this.session.requestCancel();
    if (this.isOpen) {
      this.render();
    }
  }

  requestExternalLayoutApply(layout: GridLayout, onConfirm: () => void): void {
    if (!this.hasUnsavedChanges) {
      onConfirm();
      return;
    }
    this.activePopover = null;
    this.activeConfirmation = { kind: "externalApply", layout, onConfirm };
    this.render();
  }

  syncExternalLayoutSelection(
    layout: GridLayout,
    displayID: string,
    allLayouts: readonly GridLayout[],
  ): void {
    if (!this.session) return;
    if (this.session.targetDisplay.id === displayID) {
      this.session.syncExternalSelection(layout, allLayouts);
      this.activeConfirmation = null;
      this.activePopover = null;
    } else {
      this.session.allLayouts = [...allLayouts];
    }
    this.render();
  }

  close(): void {
    this.activeDrag = null;
    this.activePopover = null;
    this.activeConfirmation = null;
    this.tooltipActor = null;
    this.isEditingName = false;
    if (this.modalGrab) {
      Main.popModal(this.modalGrab);
      this.modalGrab = null;
    }
    if (this.root) {
      this.root.destroy();
      this.root = null;
    }
    const cb = this.openOptions;
    this.openOptions = null;
    this.session = null;
    this.spaceID = null;
    cb?.onClose();
  }

  private switchDisplay(nextDisplay: DisplayInfo): void {
    if (!this.session || !this.openOptions || !this.root) return;
    const resolved = this.openOptions.layoutForDisplay(nextDisplay);
    this.spaceID = resolved.spaceID;
    this.session.loadDisplay(nextDisplay, resolved.layout, resolved.workspaceLabel);
    this.activePopover = null;
    this.activeConfirmation = null;
    this.root.set_position(nextDisplay.workArea.x, nextDisplay.workArea.y);
    this.root.set_size(nextDisplay.workArea.width, nextDisplay.workArea.height);
    this.render();
  }

  private hideTooltip(): void {
    if (this.tooltipActor) {
      this.tooltipActor.hide();
    }
  }

  private showTooltipForActor(actor: St.Widget, text: string): void {
    if (
      !this.root ||
      !this.session ||
      !text ||
      this.activeDrag ||
      this.activePopover ||
      this.activeConfirmation ||
      this.session.pendingUnsavedAction
    ) {
      return;
    }
    if (!this.tooltipActor) {
      this.tooltipActor = new St.Label({
        style_class: "tessergrid-editor-tooltip",
        reactive: false,
      });
      this.root.add_child(this.tooltipActor);
    }
    this.tooltipActor.text = text;
    this.tooltipActor.show();

    const [rootX, rootY] = this.root.get_transformed_position();
    const [actorX, actorY] = actor.get_transformed_position();
    const [actorW, actorH] = actor.get_transformed_size();
    const localW = this.session.targetDisplay.workArea.width;
    const estW = Math.min(localW - 24, Math.max(90, Math.round(text.length * 6.8 + 22)));
    const estH = 28;
    const centerX = actorX - rootX + actorW / 2;
    const clampedX = Math.max(12, Math.min(localW - estW - 12, Math.round(centerX - estW / 2)));
    const relY = actorY - rootY;
    const posY =
      relY - estH - 8 >= 12 ? Math.round(relY - estH - 8) : Math.round(relY + actorH + 8);
    this.tooltipActor.set_position(clampedX, posY);
  }

  private attachTooltip(actor: St.Widget, text: string): void {
    actor.connect("enter-event", () => {
      this.showTooltipForActor(actor, text);
      return Clutter.EVENT_PROPAGATE;
    });
    actor.connect("leave-event", () => {
      this.hideTooltip();
      return Clutter.EVENT_PROPAGATE;
    });
  }

  private render(): void {
    if (!this.root || !this.session) return;
    const session = this.session;
    const layout = session.draftLayout;
    const display = session.targetDisplay;
    const localBounds = {
      x: 0,
      y: 0,
      width: display.workArea.width,
      height: display.workArea.height,
    };

    this.tooltipActor = null;
    this.root.remove_all_children();

    const { tiles, dividers: mosaicDivs } = mosaicGeometry(layout, localBounds);
    const colFractions = getColumnFractions(layout);
    const rowFractions = getRowFractions(layout);
    const usableW = Math.max(1, localBounds.width - layout.outerMargin * 2);
    const usableH = Math.max(1, localBounds.height - layout.outerMargin * 2);

    // 1. Render Tiles with Percentage Labels & Adjacent-Divider Highlighting
    for (const tile of tiles) {
      const isAdjacent = tile.leafID
        ? session.isMosaicTileAdjacentToActiveDivider(tile.leafID)
        : tile.cellSpan
          ? session.isCellAdjacentToActiveDivider(tile.cellSpan.rowStart, tile.cellSpan.colStart)
          : false;

      const tileBox = new St.BoxLayout({
        style_class: isAdjacent
          ? "tessergrid-editor-tile tessergrid-editor-tile-adjacent"
          : "tessergrid-editor-tile",
        vertical: true,
        x: tile.rect.x,
        y: tile.rect.y,
        width: tile.rect.width,
        height: tile.rect.height,
        reactive: false,
      });

      const titleText = tile.cellSpan
        ? `R${tile.cellSpan.rowStart + 1} · C${tile.cellSpan.colStart + 1}`
        : `Tile ${tile.displayIndex}`;
      const widthPct = tile.cellSpan
        ? Math.round((colFractions[tile.cellSpan.colStart] ?? 0) * 100)
        : Math.round((tile.rect.width / usableW) * 100);
      const heightPct = tile.cellSpan
        ? Math.round((rowFractions[tile.cellSpan.rowStart] ?? 0) * 100)
        : Math.round((tile.rect.height / usableH) * 100);

      const centerCol = new St.BoxLayout({
        vertical: true,
        x_expand: true,
        y_expand: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
        style: "spacing: 3px;",
      });

      centerCol.add_child(
        new St.Label({
          style_class: "tessergrid-tile-label",
          text: titleText,
          x_align: Clutter.ActorAlign.CENTER,
        }),
      );
      centerCol.add_child(
        new St.Label({
          style_class: "tessergrid-editor-tile-pct",
          text: `${widthPct}% × ${heightPct}%`,
          x_align: Clutter.ActorAlign.CENTER,
        }),
      );
      centerCol.add_child(
        new St.Label({
          style_class: "tessergrid-editor-tile-px",
          text: `${Math.round(tile.rect.width)} × ${Math.round(tile.rect.height)} px`,
          x_align: Clutter.ActorAlign.CENTER,
        }),
      );

      tileBox.add_child(centerCol);

      if (isMosaicLayout(layout) && tile.leafID) {
        const leafID = tile.leafID;
        const controls = new St.BoxLayout({
          x_align: Clutter.ActorAlign.CENTER,
          style: "spacing: 6px; padding-bottom: 10px;",
        });

        const splitColBtn = new St.Button({
          style_class: "tessergrid-editor-tile-btn",
          label: "Split |",
        });
        this.attachTooltip(splitColBtn, "Split tile into left and right columns");
        splitColBtn.connect("clicked", () => {
          if (session.splitMosaicTile(leafID, "column")) this.render();
        });
        controls.add_child(splitColBtn);

        const splitRowBtn = new St.Button({
          style_class: "tessergrid-editor-tile-btn",
          label: "Split —",
        });
        this.attachTooltip(splitRowBtn, "Split tile into top and bottom rows");
        splitRowBtn.connect("clicked", () => {
          if (session.splitMosaicTile(leafID, "row")) this.render();
        });
        controls.add_child(splitRowBtn);

        if (tiles.length > 1) {
          const removeBtn = new St.Button({
            style_class: "tessergrid-editor-tile-btn",
            label: "Merge ×",
          });
          this.attachTooltip(removeBtn, "Remove tile and expand adjacent tile");
          removeBtn.connect("clicked", () => {
            if (session.removeMosaicTile(leafID)) this.render();
          });
          controls.add_child(removeBtn);
        }

        tileBox.add_child(controls);
      }

      this.root.add_child(tileBox);
    }

    // 2. Render 5% Snap Ruler Guides when Shift-dragging a regular divider
    if (
      session.activeDivider?.kind === "regular" &&
      session.isShiftSnapActive
    ) {
      const axis = session.activeDivider.axis;
      const margin = layout.outerMargin;
      for (let step = 1; step < 20; step += 1) {
        const frac = step * 0.05;
        const isMajor = step % 5 === 0;
        if (axis === "column") {
          const x = Math.round(margin + frac * usableW);
          this.root.add_child(
            new St.Widget({
              style_class: isMajor
                ? "tessergrid-editor-snap-tick-major"
                : "tessergrid-editor-snap-tick",
              x,
              y: margin + 4,
              width: isMajor ? 2 : 1,
              height: isMajor ? 22 : 12,
              reactive: false,
            }),
          );
        } else {
          const y = Math.round(margin + frac * usableH);
          this.root.add_child(
            new St.Widget({
              style_class: isMajor
                ? "tessergrid-editor-snap-tick-major"
                : "tessergrid-editor-snap-tick",
              x: margin + 4,
              y,
              width: isMajor ? 22 : 12,
              height: isMajor ? 2 : 1,
              reactive: false,
            }),
          );
        }
      }
    }

    // 3. Render Draggable & Keyboard-Focusable Dividers + Live Drag Readout Pill
    const handleThickness = 10;
    let readoutPill: { text: string; x: number; y: number } | null = null;

    if (!isMosaicLayout(layout)) {
      const colPositions = dividerPositions("column", layout, localBounds);
      colPositions.forEach((pos, idx) => {
        const ref = { kind: "regular" as const, axis: "column" as const, index: idx };
        const isDragging = editorDividersEqual(session.activeDivider, ref);
        const isFocused = editorDividersEqual(session.focusedDivider, ref);
        const cls = isDragging
          ? "tessergrid-editor-divider tessergrid-editor-divider-active"
          : isFocused
            ? "tessergrid-editor-divider tessergrid-editor-divider-focused"
            : "tessergrid-editor-divider";
        const handle = new St.Widget({
          style_class: cls,
          x: Math.round(pos - handleThickness / 2),
          y: layout.outerMargin,
          width: handleThickness,
          height: Math.max(1, localBounds.height - 2 * layout.outerMargin),
          reactive: true,
        });
        handle.connect("button-press-event", (_a: unknown, event: unknown) => {
          const ev = event as Clutter.ClutterEvent;
          this.hideTooltip();
          if (ev.get_button() === 3) {
            const [sx, sy] = ev.get_coords();
            this.activePopover = {
              kind: "dividerMenu",
              axis: "column",
              index: idx,
              x: sx - display.workArea.x,
              y: sy - display.workArea.y,
            };
            this.render();
            return Clutter.EVENT_STOP;
          }
          this.activePopover = null;
          this.activeDrag = { kind: "regular", axis: "column", index: idx };
          session.activeDivider = ref;
          session.focusedDivider = ref;
          return Clutter.EVENT_STOP;
        });
        this.root!.add_child(handle);

        if (isDragging) {
          const leftPct = Math.round((colFractions[idx] ?? 0) * 100);
          const rightPct = Math.round((colFractions[idx + 1] ?? 0) * 100);
          readoutPill = {
            text: session.isShiftSnapActive
              ? `${leftPct}% | ${rightPct}%  ·  5% SNAP`
              : `${leftPct}% | ${rightPct}%`,
            x: Math.round(pos),
            y: Math.round(localBounds.height / 2 - 44),
          };
        }
      });

      const rowPositions = dividerPositions("row", layout, localBounds);
      rowPositions.forEach((pos, idx) => {
        const ref = { kind: "regular" as const, axis: "row" as const, index: idx };
        const isDragging = editorDividersEqual(session.activeDivider, ref);
        const isFocused = editorDividersEqual(session.focusedDivider, ref);
        const cls = isDragging
          ? "tessergrid-editor-divider tessergrid-editor-divider-active"
          : isFocused
            ? "tessergrid-editor-divider tessergrid-editor-divider-focused"
            : "tessergrid-editor-divider";
        const handle = new St.Widget({
          style_class: cls,
          x: layout.outerMargin,
          y: Math.round(pos - handleThickness / 2),
          width: Math.max(1, localBounds.width - 2 * layout.outerMargin),
          height: handleThickness,
          reactive: true,
        });
        handle.connect("button-press-event", (_a: unknown, event: unknown) => {
          const ev = event as Clutter.ClutterEvent;
          this.hideTooltip();
          if (ev.get_button() === 3) {
            const [sx, sy] = ev.get_coords();
            this.activePopover = {
              kind: "dividerMenu",
              axis: "row",
              index: idx,
              x: sx - display.workArea.x,
              y: sy - display.workArea.y,
            };
            this.render();
            return Clutter.EVENT_STOP;
          }
          this.activePopover = null;
          this.activeDrag = { kind: "regular", axis: "row", index: idx };
          session.activeDivider = ref;
          session.focusedDivider = ref;
          return Clutter.EVENT_STOP;
        });
        this.root!.add_child(handle);

        if (isDragging) {
          const topPct = Math.round((rowFractions[idx] ?? 0) * 100);
          const bottomPct = Math.round((rowFractions[idx + 1] ?? 0) * 100);
          readoutPill = {
            text: session.isShiftSnapActive
              ? `${topPct}% / ${bottomPct}%  ·  5% SNAP`
              : `${topPct}% / ${bottomPct}%`,
            x: Math.round(localBounds.width / 2),
            y: Math.round(pos - 36),
          };
        }
      });
    } else {
      for (const div of mosaicDivs) {
        const ref = { kind: "mosaic" as const, splitID: div.id };
        const isDragging = editorDividersEqual(session.activeDivider, ref);
        const isFocused = editorDividersEqual(session.focusedDivider, ref);
        const cls = isDragging
          ? "tessergrid-editor-divider tessergrid-editor-divider-active"
          : isFocused
            ? "tessergrid-editor-divider tessergrid-editor-divider-focused"
            : "tessergrid-editor-divider";
        const handle = new St.Widget({
          style_class: cls,
          x: div.axis === "column" ? Math.round(div.position - handleThickness / 2) : div.bounds.x,
          y: div.axis === "row" ? Math.round(div.position - handleThickness / 2) : div.bounds.y,
          width: div.axis === "column" ? handleThickness : div.bounds.width,
          height: div.axis === "row" ? handleThickness : div.bounds.height,
          reactive: true,
        });
        handle.connect("button-press-event", (_a: unknown, event: unknown) => {
          const ev = event as Clutter.ClutterEvent;
          this.hideTooltip();
          if (ev.get_button() === 3) {
            const [sx, sy] = ev.get_coords();
            this.activePopover = {
              kind: "dividerMenu",
              axis: div.axis,
              index: null,
              x: sx - display.workArea.x,
              y: sy - display.workArea.y,
            };
            this.render();
            return Clutter.EVENT_STOP;
          }
          this.activePopover = null;
          this.activeDrag = { kind: "mosaic", divider: div };
          session.activeDivider = ref;
          session.focusedDivider = ref;
          return Clutter.EVENT_STOP;
        });
        this.root!.add_child(handle);

        if (isDragging) {
          const sep = div.axis === "column" ? "|" : "/";
          readoutPill = {
            text: session.isShiftSnapActive
              ? `${div.firstPercent}% ${sep} ${div.secondPercent}%  ·  5% SNAP`
              : `${div.firstPercent}% ${sep} ${div.secondPercent}%`,
            x:
              div.axis === "column"
                ? Math.round(div.position)
                : Math.round(div.bounds.x + div.bounds.width / 2),
            y:
              div.axis === "column"
                ? Math.round(div.bounds.y + div.bounds.height / 2 - 44)
                : Math.round(div.position - 36),
          };
        }
      }
    }

    if (readoutPill) {
      const pillLabel = new St.Label({
        style_class: "tessergrid-editor-readout",
        text: readoutPill.text,
        reactive: false,
      });
      const estW = Math.max(96, readoutPill.text.length * 8 + 24);
      const px = Math.max(16, Math.min(localBounds.width - estW - 16, Math.round(readoutPill.x - estW / 2)));
      const py = Math.max(16, Math.min(localBounds.height - 46, readoutPill.y));
      pillLabel.set_position(px, py);
      this.root.add_child(pillLabel);
    }

    // 4. Render Floating 2-Row HUD Toolbar (Top or Bottom anchor)
    const toolbar = new St.BoxLayout({
      style_class: "tessergrid-editor-toolbar",
      vertical: true,
      reactive: true,
    });

    const addBtn = (
      parent: St.BoxLayout,
      label: string,
      tooltip: string,
      onClick: () => void,
      opts: { primary?: boolean; danger?: boolean; disabled?: boolean } = {},
    ) => {
      const classes = ["tessergrid-editor-btn"];
      if (opts.disabled) classes.push("tessergrid-editor-btn-disabled");
      else if (opts.primary) classes.push("tessergrid-editor-btn-primary");
      else if (opts.danger) classes.push("tessergrid-editor-btn-danger");

      const btn = new St.Button({
        style_class: classes.join(" "),
        label,
        reactive: !opts.disabled,
      });
      this.attachTooltip(btn, tooltip);
      if (!opts.disabled) {
        btn.connect("clicked", () => {
          this.hideTooltip();
          if (this.isEditingName) {
            this.isEditingName = false;
            session.endContinuousEdit();
          }
          onClick();
        });
      }
      parent.add_child(btn);
      return btn;
    };

    // Row 1: Preset selector, inline rename, preset actions, Undo/Redo, display switcher, HUD top/bottom toggle
    const row1 = new St.BoxLayout({
      style_class: "tessergrid-editor-toolbar-row",
      x_align: Clutter.ActorAlign.CENTER,
    });

    addBtn(
      row1,
      `${layout.name} (${getLayoutSummaryLabel(layout)}) ▾`,
      "Switch between Default and Custom grid presets",
      () => {
        this.activePopover = this.activePopover?.kind === "presets" ? null : { kind: "presets" };
        this.render();
      },
    );

    const nameEntry = new St.Entry({
      style_class: "tessergrid-editor-name-entry",
      text: layout.name,
      hint_text: "Layout Name",
      can_focus: true,
      reactive: true,
    });
    this.attachTooltip(nameEntry, "Rename the current grid layout");
    nameEntry.clutter_text.connect("key-focus-in", () => {
      this.isEditingName = true;
      session.beginContinuousEdit();
    });
    nameEntry.clutter_text.connect("key-focus-out", () => {
      this.isEditingName = false;
      session.endContinuousEdit();
    });
    nameEntry.clutter_text.connect("text-changed", () => {
      session.setName(nameEntry.clutter_text.get_text(), true);
    });
    nameEntry.clutter_text.connect("activate", () => {
      this.isEditingName = false;
      session.endContinuousEdit();
      this.render();
    });
    row1.add_child(nameEntry);

    if (session.displays.length > 1) {
      const dispName = disambiguatedDisplayName(display, session.displays);
      addBtn(
        row1,
        `${dispName} ▾`,
        "Switch monitor being edited",
        () => {
          this.activePopover =
            this.activePopover?.kind === "displays" ? null : { kind: "displays" };
          this.render();
        },
      );
    }

    if (session.workspaceLabel) {
      row1.add_child(
        new St.Label({
          style_class: "tessergrid-editor-hint",
          text: session.workspaceLabel,
          y_align: Clutter.ActorAlign.CENTER,
        }),
      );
    }

    addBtn(
      row1,
      "New ▾",
      "Create a new custom grid from a starter template",
      () => {
        this.activePopover =
          this.activePopover?.kind === "newTemplate" ? null : { kind: "newTemplate" };
        this.render();
      },
    );

    addBtn(row1, "Duplicate", "Duplicate the current grid as a new Custom grid", () => {
      this.activePopover = null;
      session.duplicateCurrentPreset();
      this.render();
    });

    addBtn(
      row1,
      "Delete",
      session.canDeleteCurrentLayout
        ? "Delete the current grid layout (asks confirmation)"
        : "Cannot delete the last remaining grid",
      () => {
        this.activePopover = null;
        this.activeConfirmation = { kind: "delete" };
        this.render();
      },
      { disabled: !session.canDeleteCurrentLayout },
    );

    addBtn(
      row1,
      "Reset All",
      "Restore all factory default grids and clear custom grids (keeps preferences)",
      () => {
        this.activePopover = null;
        this.activeConfirmation = { kind: "resetAll" };
        this.render();
      },
    );

    addBtn(
      row1,
      "↶ Undo",
      session.canUndo ? "Undo last grid edit (Ctrl+Z)" : "Nothing to undo",
      () => {
        if (session.undo()) this.render();
      },
      { disabled: !session.canUndo },
    );

    addBtn(
      row1,
      "↷ Redo",
      session.canRedo ? "Redo undone edit (Ctrl+Shift+Z)" : "Nothing to redo",
      () => {
        if (session.redo()) this.render();
      },
      { disabled: !session.canRedo },
    );

    addBtn(
      row1,
      session.hudAtTop ? "↓ Bottom" : "↑ Top",
      session.hudAtTop
        ? "Move toolbar to bottom of screen"
        : "Move toolbar to top of screen",
      () => {
        this.activePopover = null;
        session.toggleHudPosition();
        this.render();
      },
    );

    if (session.hasUnsavedChanges) {
      row1.add_child(
        new St.Label({
          style_class: "tessergrid-editor-dirty-badge",
          text: session.willForkDefaultOnSave ? "Will save as Custom" : "Unsaved",
          y_align: Clutter.ActorAlign.CENTER,
        }),
      );
    }

    toolbar.add_child(row1);

    // Row 2: Grid structure, spacing, Cancel & Save
    const row2 = new St.BoxLayout({
      style_class: "tessergrid-editor-toolbar-row",
      x_align: Clutter.ActorAlign.CENTER,
    });

    if (!isMosaicLayout(layout)) {
      const colCount = getColumnCount(layout);
      const rowCount = getRowCount(layout);
      addBtn(row2, `+ Col (${colCount})`, "Add a column to this regular grid", () => {
        if (session.addTrack("column")) this.render();
      });
      addBtn(
        row2,
        "− Col",
        colCount <= 1 ? "Minimum 1 column" : "Remove a column",
        () => {
          if (session.removeTrack("column")) this.render();
        },
        { disabled: colCount <= 1 },
      );
      addBtn(row2, `+ Row (${rowCount})`, "Add a row to this regular grid", () => {
        if (session.addTrack("row")) this.render();
      });
      addBtn(
        row2,
        "− Row",
        rowCount <= 1 ? "Minimum 1 row" : "Remove a row",
        () => {
          if (session.removeTrack("row")) this.render();
        },
        { disabled: rowCount <= 1 },
      );
      addBtn(
        row2,
        "Make Dynamic",
        "Convert this regular grid into an asymmetric Dynamic Mosaic bento grid",
        () => {
          if (session.convertToDynamicMosaic()) this.render();
        },
      );
    }

    addBtn(
      row2,
      "Equalize",
      isMosaicLayout(layout)
        ? "Reset all mosaic split ratios to 50/50"
        : "Reset all column and row sizes to equal widths and heights",
      () => {
        if (session.equalize()) this.render();
      },
    );

    addBtn(row2, "Gap −", "Decrease space between adjacent snapped windows", () => {
      if (session.adjustWindowGap(-2)) this.render();
    });
    row2.add_child(
      new St.Label({
        style_class: "tessergrid-hud-text",
        text: `Gap ${Math.round(layout.cellGap)}px`,
        y_align: Clutter.ActorAlign.CENTER,
      }),
    );
    addBtn(row2, "Gap +", "Increase space between adjacent snapped windows", () => {
      if (session.adjustWindowGap(2)) this.render();
    });

    addBtn(row2, "Margin −", "Decrease margin between the grid and screen edges", () => {
      if (session.adjustOuterMargin(-2)) this.render();
    });
    row2.add_child(
      new St.Label({
        style_class: "tessergrid-hud-text",
        text: `Margin ${Math.round(layout.outerMargin)}px`,
        y_align: Clutter.ActorAlign.CENTER,
      }),
    );
    addBtn(row2, "Margin +", "Increase margin between the grid and screen edges", () => {
      if (session.adjustOuterMargin(2)) this.render();
    });

    addBtn(
      row2,
      "Cancel",
      session.hasUnsavedChanges
        ? "Close editor (prompts to save or discard unsaved changes, Esc)"
        : "Close editor (Esc)",
      () => this.requestCancel(),
    );

    addBtn(
      row2,
      "Save & Apply",
      session.willForkDefaultOnSave
        ? "Save as a new Custom grid and apply (Enter)"
        : "Save changes and apply this grid (Enter)",
      () => session.saveAndClose(),
      { primary: true },
    );

    toolbar.add_child(row2);

    toolbar.add_child(
      new St.Label({
        style_class: "tessergrid-editor-hint",
        text: isMosaicLayout(layout)
          ? "Drag or Tab + Arrows (Alt = 1%) on dividers • Shift = 5% snap • Ctrl+Z undo • Ctrl+Shift+Z redo • Enter save"
          : "Drag or Tab + Arrows (Alt = 1%, Del = remove) on dividers • Shift = 5% snap • Ctrl+Z undo • Enter save",
        x_align: Clutter.ActorAlign.CENTER,
      }),
    );

    const toolbarWidth = Math.min(localBounds.width - 32, 1180);
    const toolbarHeight = 114;
    const toolbarX = Math.round((localBounds.width - toolbarWidth) / 2);
    const toolbarY = session.hudAtTop
      ? 18
      : Math.max(16, localBounds.height - toolbarHeight - 18);
    toolbar.set_size(toolbarWidth, toolbarHeight);
    toolbar.set_position(toolbarX, toolbarY);
    this.root.add_child(toolbar);

    // 5. Optional Popover (Default/Custom Preset Picker, New Template Picker, Display Switcher, Divider Context Menu)
    if (this.activePopover) {
      this.renderPopover(localBounds, toolbarY, toolbarHeight);
    }

    // 6. Optional Confirmation Modal (Unsaved Edits, Delete, Reset All, External Switch)
    if (session.pendingUnsavedAction || this.activeConfirmation) {
      this.renderConfirmationModal(localBounds);
    }
  }

  private renderPopover(
    localBounds: { width: number; height: number },
    toolbarY: number,
    toolbarHeight: number,
  ): void {
    if (!this.root || !this.session || !this.activePopover) return;
    const session = this.session;
    const popover = new St.BoxLayout({
      style_class: "tessergrid-editor-popover",
      vertical: true,
      reactive: true,
    });

    const addSection = (title: string) => {
      popover.add_child(
        new St.Label({
          style_class: "tessergrid-editor-popover-section",
          text: title,
        }),
      );
    };

    const addItem = (label: string, active: boolean, onClick: () => void) => {
      const item = new St.Button({
        style_class: active
          ? "tessergrid-editor-popover-item tessergrid-editor-popover-item-active"
          : "tessergrid-editor-popover-item",
        label: active ? `✓  ${label}` : `    ${label}`,
      });
      item.connect("clicked", () => {
        this.activePopover = null;
        onClick();
      });
      popover.add_child(item);
    };

    if (this.activePopover.kind === "presets") {
      const defaults = session.defaultLayouts;
      const customs = session.customLayouts;
      if (defaults.length > 0) {
        addSection("DEFAULT");
        for (const preset of defaults) {
          addItem(
            `${preset.name} (${getLayoutSummaryLabel(preset)})`,
            preset.id === session.draftLayout.id,
            () => {
              session.requestSelectPreset(preset.id);
              this.render();
            },
          );
        }
      }
      if (customs.length > 0) {
        addSection("CUSTOM");
        for (const preset of customs) {
          addItem(
            `${preset.name} (${getLayoutSummaryLabel(preset)})`,
            preset.id === session.draftLayout.id,
            () => {
              session.requestSelectPreset(preset.id);
              this.render();
            },
          );
        }
      }
    } else if (this.activePopover.kind === "newTemplate") {
      addSection("NEW GRID TEMPLATE");
      for (const template of ALL_NEW_LAYOUT_TEMPLATES) {
        addItem(newLayoutTemplateDisplayName(template), false, () => {
          session.requestCreateNewPreset(template as NewLayoutTemplate);
          this.render();
        });
      }
    } else if (this.activePopover.kind === "displays") {
      addSection("MONITORS");
      for (const disp of session.displays) {
        addItem(
          disambiguatedDisplayName(disp, session.displays),
          disp.id === session.targetDisplay.id,
          () => {
            session.requestSelectDisplay(disp);
            this.render();
          },
        );
      }
    } else if (this.activePopover.kind === "dividerMenu") {
      const menu = this.activePopover;
      if (menu.index !== null) {
        const axisLabel = menu.axis === "column" ? "Column" : "Row";
        addSection(`${axisLabel.toUpperCase()} DIVIDER`);
        addItem(`Remove ${axisLabel} Divider`, false, () => {
          session.removeDivider(menu.axis, menu.index!);
          this.render();
        });
        addItem(`Equalize ${axisLabel}s`, false, () => {
          session.equalize(menu.axis);
          this.render();
        });
      } else {
        addSection("MOSAIC SPLIT");
        addItem("Equalize All Splits", false, () => {
          session.equalize();
          this.render();
        });
      }
    }

    const popW = Math.min(localBounds.width - 40, 320);
    popover.set_size(popW, -1);

    let popX: number;
    let popY: number;
    if (this.activePopover.kind === "dividerMenu") {
      popX = Math.max(16, Math.min(localBounds.width - popW - 16, Math.round(this.activePopover.x)));
      popY = Math.max(16, Math.min(localBounds.height - 140, Math.round(this.activePopover.y)));
    } else {
      popX = Math.round((localBounds.width - popW) / 2);
      popY = session.hudAtTop
        ? toolbarY + toolbarHeight + 10
        : Math.max(24, toolbarY - 260);
    }
    popover.set_position(popX, popY);
    this.root.add_child(popover);
  }

  private renderConfirmationModal(localBounds: { width: number; height: number }): void {
    if (!this.root || !this.session) return;
    const session = this.session;

    const backdrop = new St.Widget({
      style_class: "tessergrid-editor-modal-backdrop",
      x: 0,
      y: 0,
      width: localBounds.width,
      height: localBounds.height,
      reactive: true,
    });

    const modal = new St.BoxLayout({
      style_class: "tessergrid-editor-modal",
      vertical: true,
      reactive: true,
    });

    let title = "";
    let body = "";
    const actionsRow = new St.BoxLayout({
      style_class: "tessergrid-editor-toolbar-row",
      x_align: Clutter.ActorAlign.END,
    });

    const addModalBtn = (
      label: string,
      onClick: () => void,
      variant: "normal" | "primary" | "danger" = "normal",
    ) => {
      const cls =
        variant === "primary"
          ? "tessergrid-editor-btn tessergrid-editor-btn-primary"
          : variant === "danger"
            ? "tessergrid-editor-btn tessergrid-editor-btn-danger"
            : "tessergrid-editor-btn";
      const btn = new St.Button({ style_class: cls, label });
      btn.connect("clicked", onClick);
      actionsRow.add_child(btn);
    };

    if (session.pendingUnsavedAction) {
      const summary = session.pendingActionSummary(session.pendingUnsavedAction);
      title = summary.title;
      body = summary.message;
      addModalBtn("Cancel", () => {
        session.cancelPendingAction();
        this.render();
      });
      addModalBtn(
        summary.discardButtonTitle,
        () => {
          session.confirmPendingAction(false);
          if (this.isOpen) this.render();
        },
        "danger",
      );
      addModalBtn(
        summary.saveButtonTitle,
        () => {
          session.confirmPendingAction(true);
          if (this.isOpen) this.render();
        },
        "primary",
      );
    } else if (this.activeConfirmation?.kind === "delete") {
      const name = session.draftLayout.name.trim();
      title = name ? `Delete “${name}”?` : "Delete Grid?";
      body =
        "This grid layout will be permanently deleted. Monitors or workspaces using it will revert to the default grid.";
      addModalBtn("Cancel", () => {
        this.activeConfirmation = null;
        this.render();
      });
      addModalBtn(
        "Delete",
        () => {
          this.activeConfirmation = null;
          session.deleteCurrentPreset();
          this.render();
        },
        "danger",
      );
    } else if (this.activeConfirmation?.kind === "resetAll") {
      title = "Reset All Grids to Defaults?";
      body =
        "This will remove all custom grids, restore all default grids to their factory layouts, and reset monitor and workspace grid assignments. Your preferences will not be affected.";
      addModalBtn("Cancel", () => {
        this.activeConfirmation = null;
        this.render();
      });
      addModalBtn(
        "Reset All Grids",
        () => {
          this.activeConfirmation = null;
          session.resetAllLayouts();
          this.render();
        },
        "danger",
      );
    } else if (this.activeConfirmation?.kind === "externalApply") {
      const pending = this.activeConfirmation;
      const currentName = session.draftLayout.name.trim() || "the current grid";
      title = "Unsaved Grid Editor Changes";
      body = `“${currentName}” has unsaved edits in the Interactive Grid Editor. Switching to “${pending.layout.name}” will discard those unsaved changes.`;
      addModalBtn("Cancel", () => {
        this.activeConfirmation = null;
        this.render();
      });
      addModalBtn(
        "Discard & Apply",
        () => {
          this.activeConfirmation = null;
          pending.onConfirm();
        },
        "danger",
      );
    }

    modal.add_child(
      new St.Label({
        style_class: "tessergrid-editor-modal-title",
        text: title,
      }),
    );
    modal.add_child(
      new St.Label({
        style_class: "tessergrid-editor-modal-body",
        text: body,
      }),
    );
    modal.add_child(actionsRow);

    const modalW = Math.min(localBounds.width - 48, 480);
    const modalH = 165;
    modal.set_size(modalW, modalH);
    modal.set_position(
      Math.round((localBounds.width - modalW) / 2),
      Math.round((localBounds.height - modalH) / 2),
    );

    backdrop.add_child(modal);
    this.root.add_child(backdrop);
  }
}
