import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import {
  type DisplayInfo,
  type GridLayout,
  type OverlayState,
  type ResolvedTile,
  type SnapTarget,
  cellSpanColumnCount,
  cellSpanRowCount,
  isSingleCellSpan,
  rectForTarget,
  resolveTiles,
  snapTargetContainsTile,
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
    const tile = tiles.find((t) => t.leafID === target.leafIDs[0]);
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

/**
 * Renders translucent drag-to-snap grid tiles, active drop-zone highlight cards,
 * brief keyboard snap flashes, and toast notifications on GNOME Shell's `uiGroup`.
 */
export class GnomeOverlayController {
  private container: St.Widget | null = null;
  private dismissTimerID: number | null = null;

  showDragOverlay(overlay: OverlayState): void {
    this.clearDismissTimer();
    const root = this.ensureContainer(overlay.display);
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

    // Compact bottom HUD hint pill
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

  flashSnapFeedback(display: DisplayInfo, layout: GridLayout, target: SnapTarget): void {
    this.clearDismissTimer();
    const root = this.ensureContainer(display);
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
    this.clearDismissTimer();
    const root = this.ensureContainer(display);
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
    this.clearDismissTimer();
    if (this.container) {
      this.container.remove_all_children();
      this.container.hide();
    }
  }

  destroy(): void {
    this.clearDismissTimer();
    if (this.container) {
      this.container.destroy();
      this.container = null;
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
