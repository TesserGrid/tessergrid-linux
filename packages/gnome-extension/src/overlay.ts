import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import {
  type DisplayInfo,
  type GridDirection,
  type GridLayout,
  type OverlayState,
  type QuickSnapOverlayState,
  type ResolvedTile,
  type SnapTarget,
  cellSpanColumnCount,
  cellSpanRowCount,
  expandedTarget,
  getFullGridTarget,
  isSingleCellSpan,
  movedTarget,
  oneBasedTileIndexForQuickSnapKey,
  quickSnapKeyLabel,
  rectForTarget,
  resolveTiles,
  snapTargetContainsTile,
  t,
  tileSnapTarget,
  tileTarget,
  unionTarget,
} from "@tessergrid/grid-core";

function targetTitle(target: SnapTarget, tiles: readonly ResolvedTile[]): string {
  if (target.kind === "regular") {
    const s = target.span;
    if (isSingleCellSpan(s)) {
      return `Row ${s.rowStart + 1} · Col ${s.colStart + 1}`;
    }
    return `${cellSpanRowCount(s)} × ${cellSpanColumnCount(s)} Span (R${s.rowStart + 1}–${s.rowEnd + 1} · C${s.colStart + 1}–${s.colEnd + 1})`;
  }
  if (target.leafIDs.length === 1) {
    const tile = tiles.find((tileItem) => tileItem.leafID === target.leafIDs[0]);
    if (tile) return `Tile ${tile.displayIndex}`;
  }
  return `Spanning ${target.leafIDs.length} Tiles`;
}

function overlayHintText(overlay: OverlayState): string {
  if (overlay.isSweepSpanning) {
    return "Sweep across tiles · Release mouse to snap";
  }
  const sweep = overlay.sweepModifierLabel;
  switch (overlay.triggerModifier) {
    case "none":
      return `Release to snap · Hold ${sweep} to sweep · Right-click to cancel`;
    case "shift":
      return `Release mouse to snap · Hold ${sweep} to sweep · Release Shift to cancel`;
    case "alt":
      return `Release mouse to snap · Hold ${sweep} to sweep · Release Alt to cancel`;
    case "control":
      return `Release mouse to snap · Hold ${sweep} to sweep · Release Ctrl to cancel`;
    case "super":
      return `Release mouse to snap · Hold ${sweep} to sweep · Release Super to cancel`;
  }
}

function resolveKeySymbolToQuickSnapKey(keyval: number): string | null {
  // Numpad KP_0..KP_9 (0xffb0..0xffb9)
  if (keyval >= 0xffb0 && keyval <= 0xffb9) {
    return String(keyval - 0xffb0);
  }
  // ASCII digits and letters (upper or lower)
  if (keyval >= 0x30 && keyval <= 0x39) {
    return String.fromCharCode(keyval);
  }
  if (keyval >= 0x41 && keyval <= 0x5a) {
    return String.fromCharCode(keyval);
  }
  if (keyval >= 0x61 && keyval <= 0x7a) {
    return String.fromCharCode(keyval - 32);
  }
  // Shifted top-row US digits (`!@#$%^&*()`) so Shift+1..0 spanning works smoothly
  const shiftedMap: Record<number, string> = {
    0x21: "1",
    0x40: "2",
    0x23: "3",
    0x24: "4",
    0x25: "5",
    0x5e: "6",
    0x26: "7",
    0x2a: "8",
    0x28: "9",
    0x29: "0",
  };
  if (keyval in shiftedMap) {
    return shiftedMap[keyval]!;
  }
  if (typeof Clutter.keyval_to_unicode === "function") {
    const ch = Clutter.keyval_to_unicode(keyval);
    if (ch > 0) {
      return String.fromCharCode(ch).toUpperCase();
    }
  }
  return null;
}

/**
 * Renders translucent drag-to-snap grid tiles, active drop-zone highlight cards,
 * interactive Quick Snap Overlay, brief keyboard snap flashes, and toast notifications
 * on GNOME Shell's `uiGroup`.
 */
export class GnomeOverlayController {
  private container: St.Widget | null = null;
  private dismissTimerID: number | null = null;
  private quickSnapGrab: unknown = null;
  private quickSnapKeySignalID: number | null = null;
  private quickSnapState: QuickSnapOverlayState | null = null;
  private quickSnapHighlight: SnapTarget | null = null;
  private quickSnapIsShiftSpanning = false;
  private quickSnapOnSelect: ((target: SnapTarget) => void) | null = null;
  private quickSnapOnCancel: (() => void) | null = null;

  showDragOverlay(overlay: OverlayState): void {
    this.teardownQuickSnap(false);
    this.clearDismissTimer();
    const root = this.ensureContainer(overlay.display);
    root.reactive = false;
    root.opacity = Math.round(Math.min(Math.max(overlay.overlayOpacity, 0.4), 1.0) * 255);
    root.remove_all_children();

    const localBounds = {
      x: 0,
      y: 0,
      width: overlay.display.workArea.width,
      height: overlay.display.workArea.height,
    };
    const tiles = resolveTiles(overlay.layout, localBounds);

    for (const tile of tiles) {
      const covered = overlay.highlightedTarget
        ? snapTargetContainsTile(overlay.highlightedTarget, tile)
        : false;
      if (covered) continue;

      const tileActor = new St.BoxLayout({
        style_class: "tessergrid-tile",
        x: tile.rect.x,
        y: tile.rect.y,
        width: tile.rect.width,
        height: tile.rect.height,
        reactive: false,
      });
      const label = new St.Label({
        style_class: "tessergrid-tile-label",
        text: `${tile.displayIndex}`,
        x_expand: true,
        y_expand: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
      });
      tileActor.add_child(label);
      root.add_child(tileActor);
    }

    if (overlay.highlightedTarget) {
      const zoneRect = rectForTarget(overlay.highlightedTarget, overlay.layout, localBounds);
      root.add_child(this.createActiveZoneCard(overlay.highlightedTarget, tiles, zoneRect));
    }

    const pill = new St.BoxLayout({
      style_class: overlay.isSweepSpanning
        ? "tessergrid-hud-pill tessergrid-hud-pill-sweep"
        : "tessergrid-hud-pill",
      reactive: false,
    });
    const parts: string[] = [];
    if (overlay.isGridLocked) parts.push("Locked");
    if (overlay.workspaceName) parts.push(overlay.workspaceName);
    parts.push(overlay.layout.name);
    parts.push(overlayHintText(overlay));

    pill.add_child(
      new St.Label({
        style_class: "tessergrid-hud-text",
        text: parts.join("  •  "),
        x_expand: true,
        y_expand: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
      }),
    );

    const pillWidth = Math.min(localBounds.width - 32, 620);
    pill.set_size(pillWidth, 34);
    pill.set_position(
      Math.round((localBounds.width - pillWidth) / 2),
      Math.max(12, localBounds.height - 54),
    );
    root.add_child(pill);
    root.show();
  }

  /**
   * Presents the interactive Quick Snap Overlay where users can press `1`–`9`, `0`, `A`–`Z`,
   * Arrow keys + Enter (or `Shift` + Arrow/Key to span), or click any tile to snap.
   */
  showQuickSnapOverlay(
    overlay: QuickSnapOverlayState,
    onSelect: (target: SnapTarget) => void,
    onCancel: () => void,
  ): void {
    this.teardownQuickSnap(false);
    this.clearDismissTimer();

    this.quickSnapState = overlay;
    this.quickSnapHighlight = overlay.highlightedTarget;
    this.quickSnapIsShiftSpanning = false;
    this.quickSnapOnSelect = onSelect;
    this.quickSnapOnCancel = onCancel;

    const root = this.ensureContainer(overlay.display);
    root.reactive = true;
    root.opacity = Math.round(Math.min(Math.max(overlay.overlayOpacity, 0.4), 1.0) * 255);
    this.renderQuickSnapContents();
    root.show();

    try {
      this.quickSnapGrab = Main.pushModal(root);
    } catch {
      this.quickSnapGrab = null;
    }

    this.quickSnapKeySignalID = root.connect("key-press-event", (_actor, eventObj) => {
      return this.handleQuickSnapKeyPress(eventObj as Clutter.ClutterEvent);
    });
  }

  hideQuickSnapOverlay(): void {
    this.teardownQuickSnap(false);
    this.hide();
  }

  flashSnapFeedback(display: DisplayInfo, layout: GridLayout, target: SnapTarget): void {
    this.teardownQuickSnap(false);
    this.clearDismissTimer();
    const root = this.ensureContainer(display);
    root.reactive = false;
    root.opacity = 255;
    root.remove_all_children();

    const localBounds = {
      x: 0,
      y: 0,
      width: display.workArea.width,
      height: display.workArea.height,
    };
    const tiles = resolveTiles(layout, localBounds);
    for (const tile of tiles) {
      if (snapTargetContainsTile(target, tile)) continue;
      root.add_child(
        new St.Widget({
          style_class: "tessergrid-tile-outline",
          x: tile.rect.x,
          y: tile.rect.y,
          width: tile.rect.width,
          height: tile.rect.height,
          reactive: false,
        }),
      );
    }
    const zoneRect = rectForTarget(target, layout, localBounds);
    root.add_child(this.createActiveZoneCard(target, tiles, zoneRect));
    root.show();

    this.dismissTimerID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 420, () => {
      this.dismissTimerID = null;
      this.hide();
      return GLib.SOURCE_REMOVE;
    });
  }

  flashToast(display: DisplayInfo, title: string, subtitle: string): void {
    this.teardownQuickSnap(false);
    this.clearDismissTimer();
    const root = this.ensureContainer(display);
    root.reactive = false;
    root.opacity = 255;
    root.remove_all_children();

    const toast = new St.BoxLayout({
      style_class: "tessergrid-toast",
      vertical: true,
      reactive: false,
    });
    toast.add_child(
      new St.Label({
        style_class: "tessergrid-toast-title",
        text: title,
        x_align: Clutter.ActorAlign.CENTER,
      }),
    );
    if (subtitle) {
      toast.add_child(
        new St.Label({
          style_class: "tessergrid-toast-subtitle",
          text: subtitle,
          x_align: Clutter.ActorAlign.CENTER,
        }),
      );
    }

    const toastWidth = Math.min(display.workArea.width - 40, 380);
    const toastHeight = subtitle ? 56 : 38;
    toast.set_size(toastWidth, toastHeight);
    toast.set_position(
      Math.round((display.workArea.width - toastWidth) / 2),
      Math.max(16, display.workArea.height - toastHeight - 40),
    );
    root.add_child(toast);
    root.show();

    this.dismissTimerID = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1100, () => {
      this.dismissTimerID = null;
      this.hide();
      return GLib.SOURCE_REMOVE;
    });
  }

  hide(): void {
    this.teardownQuickSnap(false);
    this.clearDismissTimer();
    if (this.container) {
      this.container.remove_all_children();
      this.container.hide();
    }
  }

  destroy(): void {
    this.teardownQuickSnap(false);
    this.clearDismissTimer();
    if (this.container) {
      this.container.destroy();
      this.container = null;
    }
  }

  private renderQuickSnapContents(): void {
    const state = this.quickSnapState;
    const root = this.container;
    if (!state || !root) return;
    root.remove_all_children();

    const localBounds = {
      x: 0,
      y: 0,
      width: state.display.workArea.width,
      height: state.display.workArea.height,
    };
    const tiles = resolveTiles(state.layout, localBounds);

    for (const tile of tiles) {
      const target = tileSnapTarget(tile);
      const isHighlighted = this.quickSnapHighlight
        ? snapTargetContainsTile(this.quickSnapHighlight, tile)
        : false;
      const keyLabel = quickSnapKeyLabel(tile.displayIndex) ?? String(tile.displayIndex);

      const tileActor = new St.BoxLayout({
        style_class: isHighlighted ? "tessergrid-active-zone" : "tessergrid-tile",
        x: tile.rect.x,
        y: tile.rect.y,
        width: tile.rect.width,
        height: tile.rect.height,
        reactive: true,
      });
      const label = new St.Label({
        style_class: "tessergrid-tile-label",
        text: keyLabel,
        x_expand: true,
        y_expand: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
      });
      tileActor.add_child(label);
      tileActor.connect("enter-event", () => {
        if (!this.quickSnapIsShiftSpanning) {
          this.quickSnapHighlight = target;
          this.renderQuickSnapContents();
        }
        return Clutter.EVENT_PROPAGATE;
      });
      tileActor.connect("button-press-event", (_actor, eventObj) => {
        const evt = eventObj as Clutter.ClutterEvent;
        if (evt.get_button() === 3) {
          this.teardownQuickSnap(true);
          this.hide();
          return Clutter.EVENT_STOP;
        }
        const shiftHeld = (evt.get_state() & Clutter.ModifierType.SHIFT_MASK) !== 0;
        if (shiftHeld && this.quickSnapHighlight) {
          this.quickSnapIsShiftSpanning = true;
          this.quickSnapHighlight = unionTarget(
            this.quickSnapHighlight,
            target,
            state.layout,
            localBounds,
          );
          this.renderQuickSnapContents();
        } else {
          this.commitQuickSnap(target);
        }
        return Clutter.EVENT_STOP;
      });
      root.add_child(tileActor);
    }

    const pill = new St.BoxLayout({
      style_class: "tessergrid-hud-pill",
      reactive: false,
    });
    const parts: string[] = [];
    if (state.windowAppName) parts.push(state.windowAppName);
    if (state.workspaceName) parts.push(state.workspaceName);
    parts.push(state.layout.name);
    parts.push(t("Quick Snap — Press 1–9, 0, A–Z, Arrows (Shift to span), Enter, or Esc"));

    pill.add_child(
      new St.Label({
        style_class: "tessergrid-hud-text",
        text: parts.join("  •  "),
        x_expand: true,
        y_expand: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
      }),
    );

    const pillWidth = Math.min(localBounds.width - 32, 760);
    pill.set_size(pillWidth, 34);
    pill.set_position(
      Math.round((localBounds.width - pillWidth) / 2),
      Math.max(12, localBounds.height - 54),
    );
    root.add_child(pill);
  }

  private handleQuickSnapKeyPress(event: Clutter.ClutterEvent): boolean {
    const state = this.quickSnapState;
    if (!state) return Clutter.EVENT_PROPAGATE;
    const keyval = event.get_key_symbol();
    const mods = event.get_state();
    const shiftHeld = (mods & Clutter.ModifierType.SHIFT_MASK) !== 0;
    const otherMods =
      (mods &
        (Clutter.ModifierType.CONTROL_MASK |
          Clutter.ModifierType.MOD1_MASK |
          Clutter.ModifierType.SUPER_MASK |
          Clutter.ModifierType.MOD4_MASK)) !==
      0;

    if (keyval === Clutter.KEY_Escape) {
      this.teardownQuickSnap(true);
      this.hide();
      return Clutter.EVENT_STOP;
    }

    const bounds = {
      x: 0,
      y: 0,
      width: state.display.workArea.width,
      height: state.display.workArea.height,
    };

    if (
      keyval === Clutter.KEY_Return ||
      keyval === Clutter.KEY_KP_Enter ||
      (keyval === Clutter.KEY_space && !otherMods && !shiftHeld)
    ) {
      const chosen =
        this.quickSnapHighlight ?? tileTarget(1, state.layout, bounds);
      if (chosen) {
        this.commitQuickSnap(chosen);
      } else {
        this.teardownQuickSnap(true);
        this.hide();
      }
      return Clutter.EVENT_STOP;
    }

    let arrowDir: GridDirection | null = null;
    if (keyval === Clutter.KEY_Left) arrowDir = "left";
    else if (keyval === Clutter.KEY_Right) arrowDir = "right";
    else if (keyval === Clutter.KEY_Up) arrowDir = "up";
    else if (keyval === Clutter.KEY_Down) arrowDir = "down";

    if (arrowDir) {
      const current =
        this.quickSnapHighlight ??
        tileTarget(1, state.layout, bounds) ??
        getFullGridTarget(state.layout);
      if (shiftHeld) {
        this.quickSnapIsShiftSpanning = true;
        this.quickSnapHighlight = expandedTarget(current, arrowDir, state.layout, bounds);
      } else {
        this.quickSnapIsShiftSpanning = false;
        this.quickSnapHighlight = movedTarget(current, arrowDir, state.layout, bounds);
      }
      this.renderQuickSnapContents();
      return Clutter.EVENT_STOP;
    }

    if (!otherMods) {
      const keyStr = resolveKeySymbolToQuickSnapKey(keyval);
      const tileIdx = keyStr ? oneBasedTileIndexForQuickSnapKey(keyStr) : null;
      if (tileIdx !== null) {
        const target = tileTarget(tileIdx, state.layout, bounds);
        if (target) {
          if (shiftHeld && this.quickSnapHighlight) {
            this.quickSnapIsShiftSpanning = true;
            this.quickSnapHighlight = unionTarget(
              this.quickSnapHighlight,
              target,
              state.layout,
              bounds,
            );
            this.renderQuickSnapContents();
          } else {
            this.commitQuickSnap(target);
          }
          return Clutter.EVENT_STOP;
        }
      }
    }

    return Clutter.EVENT_STOP;
  }

  private commitQuickSnap(target: SnapTarget): void {
    const handler = this.quickSnapOnSelect;
    this.teardownQuickSnap(false);
    this.hide();
    handler?.(target);
  }

  private teardownQuickSnap(invokeCancel: boolean): void {
    const cancelHandler = this.quickSnapOnCancel;
    if (this.quickSnapKeySignalID !== null && this.container) {
      try {
        this.container.disconnect(this.quickSnapKeySignalID);
      } catch {
        // Already disconnected
      }
      this.quickSnapKeySignalID = null;
    }
    if (this.quickSnapGrab !== null) {
      try {
        Main.popModal(this.quickSnapGrab);
      } catch {
        // Ignore popModal error
      }
      this.quickSnapGrab = null;
    }
    this.quickSnapState = null;
    this.quickSnapHighlight = null;
    this.quickSnapIsShiftSpanning = false;
    this.quickSnapOnSelect = null;
    this.quickSnapOnCancel = null;
    if (this.container) {
      this.container.reactive = false;
    }
    if (invokeCancel) {
      cancelHandler?.();
    }
  }

  private createActiveZoneCard(
    target: SnapTarget,
    tiles: readonly ResolvedTile[],
    zoneRect: { x: number; y: number; width: number; height: number },
  ): St.Widget {
    const card = new St.BoxLayout({
      style_class: "tessergrid-active-zone",
      x: zoneRect.x,
      y: zoneRect.y,
      width: zoneRect.width,
      height: zoneRect.height,
      reactive: false,
    });

    const badge = new St.BoxLayout({
      style_class: "tessergrid-badge",
      vertical: true,
      x_expand: true,
      y_expand: true,
      x_align: Clutter.ActorAlign.CENTER,
      y_align: Clutter.ActorAlign.CENTER,
    });
    badge.add_child(
      new St.Label({
        style_class: "tessergrid-badge-title",
        text: targetTitle(target, tiles),
        x_align: Clutter.ActorAlign.CENTER,
      }),
    );
    badge.add_child(
      new St.Label({
        style_class: "tessergrid-badge-size",
        text: `${Math.round(zoneRect.width)} × ${Math.round(zoneRect.height)} px`,
        x_align: Clutter.ActorAlign.CENTER,
      }),
    );
    card.add_child(badge);
    return card;
  }

  private ensureContainer(display: DisplayInfo): St.Widget {
    if (!this.container) {
      this.container = new St.Widget({
        reactive: false,
        can_focus: true,
        x: display.workArea.x,
        y: display.workArea.y,
        width: display.workArea.width,
        height: display.workArea.height,
      });
      Main.layoutManager.uiGroup.add_child(this.container);
    } else {
      this.container.set_position(display.workArea.x, display.workArea.y);
      this.container.set_size(display.workArea.width, display.workArea.height);
    }
    return this.container;
  }

  private clearDismissTimer(): void {
    if (this.dismissTimerID !== null) {
      GLib.Source.remove(this.dismissTimerID);
      this.dismissTimerID = null;
    }
  }
}
