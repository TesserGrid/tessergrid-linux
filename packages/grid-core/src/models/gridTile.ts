import type { Rect } from "../geometry/rect.js";
import {
  type CellSpan,
  cellSpanCellCount,
  cellSpanContains,
  cellSpansEqual,
  singleCellSpan,
} from "./cellSpan.js";
import type { TrackAxis } from "./splitNode.js";

/** Distinguishes classic uniform/non-uniform `Row × Column` grids from asymmetric Dynamic Mosaic grids. */
export type GridKind = "regular" | "mosaic";

/** Concrete resolved geometry for a single tile in either a regular or dynamic mosaic grid. */
export interface ResolvedTile {
  readonly id: string;
  /** 1-based display number shown in overlays and editors. */
  readonly displayIndex: number;
  readonly rect: Rect;
  /** Non-null for regular `Row × Column` grids. */
  readonly cellSpan: CellSpan | null;
  /** Non-null for dynamic mosaic grids. */
  readonly leafID: string | null;
}

/** Concrete resolved geometry for an interior split divider bar in a dynamic mosaic grid. */
export interface ResolvedMosaicDivider {
  /** Matches the `.split` node's `id`. */
  readonly id: string;
  /** `"column"` = vertical bar dividing left | right; `"row"` = horizontal bar dividing top / bottom. */
  readonly axis: TrackAxis;
  /** X coordinate (for `"column"`) or Y coordinate (for `"row"`) of the divider center. */
  readonly position: number;
  /** Parent subtree bounding rect along which this divider spans. */
  readonly bounds: Rect;
  /** Normalized ratio `[0, 1]` belonging to the `first` child of this split. */
  readonly ratio: number;
  readonly firstPercent: number;
  readonly secondPercent: number;
}

export type SnapTarget =
  | { readonly kind: "regular"; readonly span: CellSpan }
  | { readonly kind: "mosaic"; readonly leafIDs: readonly string[] };

export function regularTarget(span: CellSpan): SnapTarget {
  return { kind: "regular", span };
}

export function mosaicTarget(leafIDs: Iterable<string>): SnapTarget {
  const uniqueSorted = Array.from(new Set(leafIDs)).sort();
  return { kind: "mosaic", leafIDs: uniqueSorted };
}

export function tileSnapTarget(tile: ResolvedTile): SnapTarget {
  if (tile.leafID !== null) {
    return mosaicTarget([tile.leafID]);
  }
  return regularTarget(tile.cellSpan ?? singleCellSpan(0, 0));
}

export function snapTargetTileCount(target: SnapTarget): number {
  return target.kind === "regular"
    ? cellSpanCellCount(target.span)
    : target.leafIDs.length;
}

export function isSingleTileTarget(target: SnapTarget): boolean {
  return snapTargetTileCount(target) === 1;
}

export function snapTargetContainsTile(target: SnapTarget, tile: ResolvedTile): boolean {
  if (target.kind === "regular") {
    if (!tile.cellSpan) return false;
    return cellSpanContains(target.span, tile.cellSpan.rowStart, tile.cellSpan.colStart);
  }
  if (!tile.leafID) return false;
  return target.leafIDs.includes(tile.leafID);
}

export function snapTargetsEqual(a: SnapTarget | null | undefined, b: SnapTarget | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === "regular" && b.kind === "regular") {
    return cellSpansEqual(a.span, b.span);
  }
  if (a.kind === "mosaic" && b.kind === "mosaic") {
    if (a.leafIDs.length !== b.leafIDs.length) return false;
    const setA = new Set(a.leafIDs);
    return b.leafIDs.every((id) => setA.has(id));
  }
  return false;
}
