import Clutter from "gi://Clutter";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import {
  type DisplayInfo,
  type GridLayout,
  type ResolvedMosaicDivider,
  type TrackAxis,
  addTrack,
  convertLayoutToMosaic,
  dividerPositions,
  equalizeLayout,
  getColumnCount,
  getLayoutSummaryLabel,
  getRowCount,
  isMosaicLayout,
  mosaicGeometry,
  moveDivider,
  moveMosaicDivider,
  normalizedFraction,
  normalizedMosaicRatio,
  removeMosaicTile,
  removeTrack,
  splitMosaicTile,
} from "@tessergrid/grid-core";

export interface GridEditorCallbacks {
  readonly onSave: (layout: GridLayout, display: DisplayInfo, spaceID: string | null) => void;
  readonly onClose: () => void;
}

type ActiveDrag =
  | { kind: "regular"; axis: TrackAxis; index: number }
  | { kind: "mosaic"; divider: ResolvedMosaicDivider };

/**
 * Fullscreen modal interactive Grid Layout Editor rendered directly inside GNOME Shell.
 * Supports dragging regular & dynamic mosaic dividers (with Shift 5% snap), splitting/removing
 * mosaic tiles, adjusting gaps/margins, equalizing, and saving back to `TesserGridController`.
 */
export class GnomeGridEditorController {
  private root: St.Widget | null = null;
  private modalGrab: unknown = null;
  private display: DisplayInfo | null = null;
  private spaceID: string | null = null;
  private draftLayout: GridLayout | null = null;
  private callbacks: GridEditorCallbacks | null = null;
  private activeDrag: ActiveDrag | null = null;

  get isOpen(): boolean {
    return this.root !== null;
  }

  open(
    display: DisplayInfo,
    spaceID: string | null,
    initialLayout: GridLayout,
    callbacks: GridEditorCallbacks,
  ): void {
    this.close();
    this.display = display;
    this.spaceID = spaceID;
    this.draftLayout = initialLayout;
    this.callbacks = callbacks;
    this.activeDrag = null;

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
      const ev = event as Clutter.ClutterEvent;
      const sym = ev.get_key_symbol();
      if (sym === Clutter.KEY_Escape) {
        this.close();
        return Clutter.EVENT_STOP;
      }
      if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
        this.saveAndClose();
        return Clutter.EVENT_STOP;
      }
      return Clutter.EVENT_PROPAGATE;
    });

    root.connect("motion-event", (_actor: unknown, event: unknown) => {
      if (!this.activeDrag || !this.draftLayout || !this.display) {
        return Clutter.EVENT_PROPAGATE;
      }
      const ev = event as Clutter.ClutterEvent;
      const [stageX, stageY] = ev.get_coords();
      const localX = stageX - this.display.workArea.x;
      const localY = stageY - this.display.workArea.y;
      const mods = ev.get_state();
      const snapStep = (mods & Clutter.ModifierType.SHIFT_MASK) !== 0 ? 0.05 : undefined;
      const localBounds = {
        x: 0,
        y: 0,
        width: this.display.workArea.width,
        height: this.display.workArea.height,
      };

      if (this.activeDrag.kind === "regular") {
        const coord = this.activeDrag.axis === "column" ? localX : localY;
        const frac = normalizedFraction(coord, this.activeDrag.axis, this.draftLayout, localBounds);
        const moved = moveDivider(
          this.draftLayout,
          this.activeDrag.axis,
          this.activeDrag.index,
          frac,
          snapStep,
        );
        if (moved) {
          this.draftLayout = moved.layout;
          this.render();
        }
      } else {
        const coord = this.activeDrag.divider.axis === "column" ? localX : localY;
        const ratio = normalizedMosaicRatio(coord, this.activeDrag.divider);
        const moved = moveMosaicDivider(
          this.draftLayout,
          this.activeDrag.divider.id,
          ratio,
          snapStep,
        );
        if (moved) {
          this.draftLayout = moved;
          this.render();
        }
      }
      return Clutter.EVENT_STOP;
    });

    root.connect("button-release-event", () => {
      if (this.activeDrag) {
        this.activeDrag = null;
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

  close(): void {
    this.activeDrag = null;
    if (this.modalGrab) {
      Main.popModal(this.modalGrab);
      this.modalGrab = null;
    }
    if (this.root) {
      this.root.destroy();
      this.root = null;
    }
    const cb = this.callbacks;
    this.callbacks = null;
    this.display = null;
    this.draftLayout = null;
    cb?.onClose();
  }

  private saveAndClose(): void {
    if (this.draftLayout && this.display && this.callbacks) {
      this.callbacks.onSave(this.draftLayout, this.display, this.spaceID);
    }
    this.close();
  }

  private render(): void {
    if (!this.root || !this.draftLayout || !this.display) return;
    const layout = this.draftLayout;
    const localBounds = {
      x: 0,
      y: 0,
      width: this.display.workArea.width,
      height: this.display.workArea.height,
    };

    this.root.remove_all_children();

    const { tiles, dividers: mosaicDivs } = mosaicGeometry(layout, localBounds);

    // 1. Render Tiles
    for (const tile of tiles) {
      const tileBox = new St.BoxLayout({
        style_class: "tessergrid-editor-tile",
        vertical: true,
        x: tile.rect.x,
        y: tile.rect.y,
        width: tile.rect.width,
        height: tile.rect.height,
        reactive: false,
      });

      const info = new St.Label({
        style_class: "tessergrid-tile-label",
        text: `#${tile.displayIndex}  (${Math.round(tile.rect.width)}×${Math.round(tile.rect.height)})`,
        x_expand: true,
        y_expand: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
      });
      tileBox.add_child(info);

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
        splitColBtn.connect("clicked", () => {
          const next = splitMosaicTile(layout, leafID, "column");
          if (next) {
            this.draftLayout = next;
            this.render();
          }
        });
        controls.add_child(splitColBtn);

        const splitRowBtn = new St.Button({
          style_class: "tessergrid-editor-tile-btn",
          label: "Split —",
        });
        splitRowBtn.connect("clicked", () => {
          const next = splitMosaicTile(layout, leafID, "row");
          if (next) {
            this.draftLayout = next;
            this.render();
          }
        });
        controls.add_child(splitRowBtn);

        if (tiles.length > 1) {
          const removeBtn = new St.Button({
            style_class: "tessergrid-editor-tile-btn",
            label: "Merge ×",
          });
          removeBtn.connect("clicked", () => {
            const next = removeMosaicTile(layout, leafID);
            if (next) {
              this.draftLayout = next;
              this.render();
            }
          });
          controls.add_child(removeBtn);
        }

        tileBox.add_child(controls);
      }

      this.root.add_child(tileBox);
    }

    // 2. Render Draggable Dividers
    const handleThickness = 10;
    if (!isMosaicLayout(layout)) {
      const colPositions = dividerPositions("column", layout, localBounds);
      colPositions.forEach((pos, idx) => {
        const handle = new St.Widget({
          style_class:
            this.activeDrag?.kind === "regular" &&
            this.activeDrag.axis === "column" &&
            this.activeDrag.index === idx
              ? "tessergrid-editor-divider tessergrid-editor-divider-active"
              : "tessergrid-editor-divider",
          x: Math.round(pos - handleThickness / 2),
          y: layout.outerMargin,
          width: handleThickness,
          height: Math.max(1, localBounds.height - 2 * layout.outerMargin),
          reactive: true,
        });
        handle.connect("button-press-event", () => {
          this.activeDrag = { kind: "regular", axis: "column", index: idx };
          return Clutter.EVENT_STOP;
        });
        this.root!.add_child(handle);
      });

      const rowPositions = dividerPositions("row", layout, localBounds);
      rowPositions.forEach((pos, idx) => {
        const handle = new St.Widget({
          style_class:
            this.activeDrag?.kind === "regular" &&
            this.activeDrag.axis === "row" &&
            this.activeDrag.index === idx
              ? "tessergrid-editor-divider tessergrid-editor-divider-active"
              : "tessergrid-editor-divider",
          x: layout.outerMargin,
          y: Math.round(pos - handleThickness / 2),
          width: Math.max(1, localBounds.width - 2 * layout.outerMargin),
          height: handleThickness,
          reactive: true,
        });
        handle.connect("button-press-event", () => {
          this.activeDrag = { kind: "regular", axis: "row", index: idx };
          return Clutter.EVENT_STOP;
        });
        this.root!.add_child(handle);
      });
    } else {
      for (const div of mosaicDivs) {
        const isActive =
          this.activeDrag?.kind === "mosaic" && this.activeDrag.divider.id === div.id;
        const handle = new St.Widget({
          style_class: isActive
            ? "tessergrid-editor-divider tessergrid-editor-divider-active"
            : "tessergrid-editor-divider",
          x: div.axis === "column" ? Math.round(div.position - handleThickness / 2) : div.bounds.x,
          y: div.axis === "row" ? Math.round(div.position - handleThickness / 2) : div.bounds.y,
          width: div.axis === "column" ? handleThickness : div.bounds.width,
          height: div.axis === "row" ? handleThickness : div.bounds.height,
          reactive: true,
        });
        handle.connect("button-press-event", () => {
          this.activeDrag = { kind: "mosaic", divider: div };
          return Clutter.EVENT_STOP;
        });
        this.root!.add_child(handle);
      }
    }

    // 3. Render Floating HUD Toolbar
    const toolbar = new St.BoxLayout({
      style_class: "tessergrid-editor-toolbar",
      reactive: true,
    });

    toolbar.add_child(
      new St.Label({
        style_class: "tessergrid-hud-text",
        text: `${layout.name} (${getLayoutSummaryLabel(layout)})  ·  Gap ${Math.round(layout.cellGap)}px`,
        y_align: Clutter.ActorAlign.CENTER,
      }),
    );

    const addBtn = (label: string, onClick: () => void, primary = false) => {
      const btn = new St.Button({
        style_class: primary
          ? "tessergrid-editor-btn tessergrid-editor-btn-primary"
          : "tessergrid-editor-btn",
        label,
      });
      btn.connect("clicked", onClick);
      toolbar.add_child(btn);
    };

    if (!isMosaicLayout(layout)) {
      addBtn(`+ Col (${getColumnCount(layout)})`, () => {
        const next = addTrack(layout, "column");
        if (next) {
          this.draftLayout = next;
          this.render();
        }
      });
      addBtn("− Col", () => {
        const next = removeTrack(layout, "column");
        if (next) {
          this.draftLayout = next;
          this.render();
        }
      });
      addBtn(`+ Row (${getRowCount(layout)})`, () => {
        const next = addTrack(layout, "row");
        if (next) {
          this.draftLayout = next;
          this.render();
        }
      });
      addBtn("− Row", () => {
        const next = removeTrack(layout, "row");
        if (next) {
          this.draftLayout = next;
          this.render();
        }
      });
      addBtn("Convert to Mosaic", () => {
        this.draftLayout = convertLayoutToMosaic(layout);
        this.render();
      });
    }

    addBtn("Equalize", () => {
      this.draftLayout = equalizeLayout(layout);
      this.render();
    });
    addBtn("Gap −", () => {
      this.draftLayout = { ...layout, cellGap: Math.max(0, layout.cellGap - 2) };
      this.render();
    });
    addBtn("Gap +", () => {
      this.draftLayout = { ...layout, cellGap: Math.min(48, layout.cellGap + 2) };
      this.render();
    });
    addBtn("Cancel", () => this.close());
    addBtn("Save & Apply", () => this.saveAndClose(), true);

    const toolbarWidth = Math.min(localBounds.width - 32, 920);
    toolbar.set_size(toolbarWidth, 48);
    toolbar.set_position(
      Math.round((localBounds.width - toolbarWidth) / 2),
      Math.max(16, localBounds.height - 68),
    );
    this.root.add_child(toolbar);
  }
}
