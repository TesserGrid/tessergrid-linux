import { type CellSpan, createCellSpan } from "../models/cellSpan.js";
import { type GridLayout, isMosaicLayout } from "../models/gridLayout.js";
import {
  type ResolvedTile,
  type SnapTarget,
  mosaicTarget,
  regularTarget,
} from "../models/gridTile.js";
import { dividerPositions, mosaicGeometry } from "./frameCalculator.js";
import {
  type Point,
  type Rect,
  rectContainsPoint,
  rectMaxX,
  rectMaxY,
  rectMidX,
  rectMidY,
  rectMinX,
  rectMinY,
  rectUnion,
  standardizeRect,
} from "./rect.js";

function distanceSquaredToRect(point: Point, rect: Rect): number {
  const clampedX = Math.min(Math.max(point.x, rectMinX(rect)), rectMaxX(rect));
  const clampedY = Math.min(Math.max(point.y, rectMinY(rect)), rectMaxY(rect));
  const dx = point.x - clampedX;
  const dy = point.y - clampedY;
  return dx * dx + dy * dy;
}

function nearestTile(point: Point, tiles: readonly ResolvedTile[]): ResolvedTile | null {
  const containing = tiles.find((t) => rectContainsPoint(t.rect, point));
  if (containing) return containing;

  let best: ResolvedTile | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const tile of tiles) {
    const dist = distanceSquaredToRect(point, tile.rect);
    if (dist < bestDist) {
      bestDist = dist;
      best = tile;
    }
  }
  return best;
}

function resolveAxisRange(
  coordinate: number,
  minEdge: number,
  maxEdge: number,
  dividers: readonly number[],
  threshold: number,
): [number, number] {
  if (dividers.length === 0) return [0, 0];

  if (threshold > 0) {
    const edges = [minEdge, ...dividers, maxEdge];
    let bestDividerIndex: number | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (let i = 0; i < dividers.length; i += 1) {
      const leftTrack = Math.max(0, edges[i + 1]! - edges[i]!);
      const rightTrack = Math.max(0, edges[i + 2]! - edges[i + 1]!);
      const effectiveThreshold = Math.min(threshold, Math.min(leftTrack, rightTrack) * 0.35);
      const distance = Math.abs(coordinate - dividers[i]!);
      if (distance <= effectiveThreshold && distance < bestDistance) {
        bestDistance = distance;
        bestDividerIndex = i;
      }
    }

    if (bestDividerIndex !== null) {
      return [bestDividerIndex, bestDividerIndex + 1];
    }
  }

  for (let i = 0; i < dividers.length; i += 1) {
    if (coordinate < dividers[i]!) {
      return [i, i];
    }
  }
  return [dividers.length, dividers.length];
}

/** Hit-tests `point` against a regular `layout` inside `containerRect` (top-left coordinates). */
export function hitTestRegular(
  point: Point,
  layout: GridLayout,
  containerRect: Rect,
  dividerSpanThreshold = 24,
  clampToBounds = false,
): CellSpan | null {
  const rect = standardizeRect(containerRect);
  if (rect.width <= 0 || rect.height <= 0) return null;

  let targetPoint: Point;
  if (rectContainsPoint(rect, point)) {
    targetPoint = point;
  } else if (clampToBounds) {
    targetPoint = {
      x: Math.min(Math.max(point.x, rect.x), rect.x + rect.width),
      y: Math.min(Math.max(point.y, rect.y), rect.y + rect.height),
    };
  } else {
    return null;
  }

  const margin = layout.outerMargin;
  const colDivs = dividerPositions("column", layout, rect);
  const rowDivs = dividerPositions("row", layout, rect);
  const safeThreshold = Math.max(0, dividerSpanThreshold);

  const [colStart, colEnd] = resolveAxisRange(
    targetPoint.x,
    rect.x + margin,
    rect.x + rect.width - margin,
    colDivs,
    safeThreshold,
  );
  const [rowStart, rowEnd] = resolveAxisRange(
    targetPoint.y,
    rect.y + margin,
    rect.y + rect.height - margin,
    rowDivs,
    safeThreshold,
  );

  return createCellSpan(rowStart, rowEnd, colStart, colEnd);
}

/** Mode-agnostic hit-testing returning a `SnapTarget` for either regular or dynamic mosaic layouts. */
export function hitTestTarget(
  point: Point,
  layout: GridLayout,
  containerRect: Rect,
  dividerSpanThreshold = 24,
  clampToBounds = false,
): SnapTarget | null {
  if (!isMosaicLayout(layout)) {
    const span = hitTestRegular(
      point,
      layout,
      containerRect,
      dividerSpanThreshold,
      clampToBounds,
    );
    return span ? regularTarget(span) : null;
  }

  const rect = standardizeRect(containerRect);
  if (rect.width <= 0 || rect.height <= 0) return null;

  let targetPoint: Point;
  if (rectContainsPoint(rect, point)) {
    targetPoint = point;
  } else if (clampToBounds) {
    targetPoint = {
      x: Math.min(Math.max(point.x, rect.x), rect.x + rect.width),
      y: Math.min(Math.max(point.y, rect.y), rect.y + rect.height),
    };
  } else {
    return null;
  }

  const { tiles, dividers } = mosaicGeometry(layout, rect);
  if (tiles.length === 0) return null;

  if (dividerSpanThreshold > 0) {
    const gapHalf = layout.cellGap / 2.0;
    const spannedIDs = new Set<string>();

    for (const divider of dividers) {
      if (divider.axis === "column") {
        if (
          targetPoint.y < rectMinY(divider.bounds) - dividerSpanThreshold ||
          targetPoint.y > rectMaxY(divider.bounds) + dividerSpanThreshold
        ) {
          continue;
        }
        const leftWidth = Math.max(0, divider.position - rectMinX(divider.bounds));
        const rightWidth = Math.max(0, rectMaxX(divider.bounds) - divider.position);
        const effectiveThreshold = Math.min(
          dividerSpanThreshold,
          Math.min(leftWidth, rightWidth) * 0.35,
        );
        if (Math.abs(targetPoint.x - divider.position) <= effectiveThreshold) {
          const sampleOffset = Math.max(gapHalf + 6, effectiveThreshold + 4);
          const leftID = nearestTile(
            { x: divider.position - sampleOffset, y: targetPoint.y },
            tiles,
          )?.leafID;
          const rightID = nearestTile(
            { x: divider.position + sampleOffset, y: targetPoint.y },
            tiles,
          )?.leafID;
          if (leftID) spannedIDs.add(leftID);
          if (rightID) spannedIDs.add(rightID);
        }
      } else {
        if (
          targetPoint.x < rectMinX(divider.bounds) - dividerSpanThreshold ||
          targetPoint.x > rectMaxX(divider.bounds) + dividerSpanThreshold
        ) {
          continue;
        }
        const topHeight = Math.max(0, divider.position - rectMinY(divider.bounds));
        const bottomHeight = Math.max(0, rectMaxY(divider.bounds) - divider.position);
        const effectiveThreshold = Math.min(
          dividerSpanThreshold,
          Math.min(topHeight, bottomHeight) * 0.35,
        );
        if (Math.abs(targetPoint.y - divider.position) <= effectiveThreshold) {
          const sampleOffset = Math.max(gapHalf + 6, effectiveThreshold + 4);
          const topID = nearestTile(
            { x: targetPoint.x, y: divider.position - sampleOffset },
            tiles,
          )?.leafID;
          const bottomID = nearestTile(
            { x: targetPoint.x, y: divider.position + sampleOffset },
            tiles,
          )?.leafID;
          if (topID) spannedIDs.add(topID);
          if (bottomID) spannedIDs.add(bottomID);
        }
      }
    }

    if (spannedIDs.size >= 2) {
      const matchedTiles = tiles.filter(
        (t) => t.leafID !== null && spannedIDs.has(t.leafID),
      );
      if (matchedTiles.length > 0) {
        let bounding = matchedTiles[0]!.rect;
        for (let i = 1; i < matchedTiles.length; i += 1) {
          bounding = rectUnion(bounding, matchedTiles[i]!.rect);
        }
        for (const tile of tiles) {
          if (
            tile.leafID !== null &&
            rectContainsPoint(bounding, { x: rectMidX(tile.rect), y: rectMidY(tile.rect) })
          ) {
            spannedIDs.add(tile.leafID);
          }
        }
      }
      return mosaicTarget(spannedIDs);
    }
  }

  const direct = tiles.find((t) => rectContainsPoint(t.rect, targetPoint));
  if (direct?.leafID) return mosaicTarget([direct.leafID]);

  const nearest = nearestTile(targetPoint, tiles);
  if (nearest?.leafID) return mosaicTarget([nearest.leafID]);
  return null;
}
