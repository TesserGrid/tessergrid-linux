import {
  type CellSpan,
  type GridDirection,
  expandCellSpan,
  moveCellSpan,
  shrinkCellSpan,
  singleCellSpan,
  unionCellSpans,
} from "../models/cellSpan.js";
import {
  type GridLayout,
  clampSpanToLayout,
  clampTargetToLayout,
  createMosaicLayout,
  getColumnCount,
  getFullGridTarget,
  getRowCount,
  isMosaicLayout,
} from "../models/gridLayout.js";
import {
  type ResolvedMosaicDivider,
  type ResolvedTile,
  type SnapTarget,
  mosaicTarget,
  regularTarget,
  snapTargetContainsTile,
} from "../models/gridTile.js";
import {
  MAX_SPLIT_TREE_DEPTH,
  type SplitNode,
  type TrackAxis,
  isLeafNode,
  leafNode,
  splitNode,
} from "../models/splitNode.js";
import {
  type Rect,
  type Size,
  rectContainsPoint,
  rectIntersection,
  rectMaxX,
  rectMaxY,
  rectMidX,
  rectMidY,
  rectMinX,
  rectMinY,
  rectUnion,
  roundCoord,
  standardizeRect,
} from "./rect.js";
import { hitTestRegular, hitTestTarget } from "./zoneHitTester.js";

/**
 * Returns the center coordinate along `axis` for every interior divider of a regular `layout`.
 */
export function dividerPositions(
  axis: TrackAxis,
  layout: GridLayout,
  containerRect: Rect,
): number[] {
  const rect = standardizeRect(containerRect);
  const margin = layout.outerMargin;
  if (axis === "column") {
    const usableWidth = Math.max(0, rect.width - 2 * margin);
    const start = rect.x + margin;
    return layout.columnDividers.map((fraction) =>
      roundCoord(start + fraction * usableWidth),
    );
  }
  const usableHeight = Math.max(0, rect.height - 2 * margin);
  const start = rect.y + margin;
  return layout.rowDividers.map((fraction) =>
    roundCoord(start + fraction * usableHeight),
  );
}

/** Returns the coordinate of a single divider if `index` is valid. */
export function dividerPosition(
  axis: TrackAxis,
  index: number,
  layout: GridLayout,
  containerRect: Rect,
): number | null {
  const positions = dividerPositions(axis, layout, containerRect);
  return index >= 0 && index < positions.length ? positions[index]! : null;
}

/** Computes the target frame for a single cell or multi-cell `CellSpan` on a regular grid. */
export function rectForSpan(
  span: CellSpan,
  layout: GridLayout,
  containerRect: Rect,
): Rect {
  const rect = standardizeRect(containerRect);
  const clamped = clampSpanToLayout(layout, span);
  const margin = layout.outerMargin;
  const halfGap = layout.cellGap / 2.0;

  const colDivs = dividerPositions("column", layout, rect);
  const rowDivs = dividerPositions("row", layout, rect);
  const colCount = getColumnCount(layout);
  const rowCount = getRowCount(layout);

  const minX =
    clamped.colStart === 0
      ? roundCoord(rect.x + margin)
      : roundCoord(colDivs[clamped.colStart - 1]! + halfGap);

  const maxX =
    clamped.colEnd === colCount - 1
      ? roundCoord(rect.x + rect.width - margin)
      : roundCoord(colDivs[clamped.colEnd]! - halfGap);

  const minY =
    clamped.rowStart === 0
      ? roundCoord(rect.y + margin)
      : roundCoord(rowDivs[clamped.rowStart - 1]! + halfGap);

  const maxY =
    clamped.rowEnd === rowCount - 1
      ? roundCoord(rect.y + rect.height - margin)
      : roundCoord(rowDivs[clamped.rowEnd]! - halfGap);

  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/** Returns all single-cell rectangles of a regular grid in row-major order (`result[row][col]`). */
export function cellRects(layout: GridLayout, containerRect: Rect): Rect[][] {
  const rows = getRowCount(layout);
  const cols = getColumnCount(layout);
  const matrix: Rect[][] = [];
  for (let r = 0; r < rows; r += 1) {
    const rowArr: Rect[] = [];
    for (let c = 0; c < cols; c += 1) {
      rowArr.push(rectForSpan(singleCellSpan(r, c), layout, containerRect));
    }
    matrix.push(rowArr);
  }
  return matrix;
}

/** Converts a container coordinate along `axis` back into a normalized divider fraction in `[0, 1]`. */
export function normalizedFraction(
  coordinate: number,
  axis: TrackAxis,
  layout: GridLayout,
  containerRect: Rect,
): number {
  const rect = standardizeRect(containerRect);
  const margin = layout.outerMargin;
  if (axis === "column") {
    const usable = rect.width - 2 * margin;
    if (usable <= 0) return 0.5;
    return (coordinate - (rect.x + margin)) / usable;
  }
  const usable = rect.height - 2 * margin;
  if (usable <= 0) return 0.5;
  return (coordinate - (rect.y + margin)) / usable;
}

function resolveMosaicTree(
  node: SplitNode,
  bounds: Rect,
  gap: number,
  leaves: Array<{ id: string; rect: Rect }>,
  dividers: ResolvedMosaicDivider[],
): void {
  if (isLeafNode(node)) {
    leaves.push({
      id: node.leaf.id,
      rect: {
        x: roundCoord(bounds.x),
        y: roundCoord(bounds.y),
        width: Math.max(1, roundCoord(bounds.width)),
        height: Math.max(1, roundCoord(bounds.height)),
      },
    });
    return;
  }

  const { id, axis, ratio, first, second } = node.split;
  const clampedRatio = Math.min(Math.max(ratio, 0.05), 0.95);
  const halfGap = gap / 2.0;
  const firstPercent = roundCoord(clampedRatio * 100);
  const secondPercent = Math.max(0, 100 - firstPercent);

  if (axis === "column") {
    const dividerX = roundCoord(bounds.x + clampedRatio * bounds.width);
    dividers.push({
      id,
      axis: "column",
      position: dividerX,
      bounds,
      ratio: clampedRatio,
      firstPercent,
      secondPercent,
    });
    const firstMaxX = roundCoord(dividerX - halfGap);
    const secondMinX = roundCoord(dividerX + halfGap);
    const firstBounds: Rect = {
      x: bounds.x,
      y: bounds.y,
      width: Math.max(1, firstMaxX - bounds.x),
      height: bounds.height,
    };
    const secondBounds: Rect = {
      x: secondMinX,
      y: bounds.y,
      width: Math.max(1, bounds.x + bounds.width - secondMinX),
      height: bounds.height,
    };
    resolveMosaicTree(first, firstBounds, gap, leaves, dividers);
    resolveMosaicTree(second, secondBounds, gap, leaves, dividers);
  } else {
    const dividerY = roundCoord(bounds.y + clampedRatio * bounds.height);
    dividers.push({
      id,
      axis: "row",
      position: dividerY,
      bounds,
      ratio: clampedRatio,
      firstPercent,
      secondPercent,
    });
    const firstMaxY = roundCoord(dividerY - halfGap);
    const secondMinY = roundCoord(dividerY + halfGap);
    const firstBounds: Rect = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: Math.max(1, firstMaxY - bounds.y),
    };
    const secondBounds: Rect = {
      x: bounds.x,
      y: secondMinY,
      width: bounds.width,
      height: Math.max(1, bounds.y + bounds.height - secondMinY),
    };
    resolveMosaicTree(first, firstBounds, gap, leaves, dividers);
    resolveMosaicTree(second, secondBounds, gap, leaves, dividers);
  }
}

/**
 * Resolves both tiles and interior split dividers for a layout in a single pass.
 * For regular layouts, returns the resolved cells with an empty dividers array.
 */
export function mosaicGeometry(
  layout: GridLayout,
  containerRect: Rect,
): { tiles: ResolvedTile[]; dividers: ResolvedMosaicDivider[] } {
  const rect = standardizeRect(containerRect);
  if (layout.mosaicRoot) {
    const margin = layout.outerMargin;
    const usable: Rect = {
      x: roundCoord(rect.x + margin),
      y: roundCoord(rect.y + margin),
      width: Math.max(1, roundCoord(rect.width - 2 * margin)),
      height: Math.max(1, roundCoord(rect.height - 2 * margin)),
    };
    const leaves: Array<{ id: string; rect: Rect }> = [];
    const dividers: ResolvedMosaicDivider[] = [];
    resolveMosaicTree(layout.mosaicRoot, usable, layout.cellGap, leaves, dividers);
    const tiles: ResolvedTile[] = leaves.map((item, idx) => ({
      id: item.id,
      displayIndex: idx + 1,
      rect: item.rect,
      cellSpan: null,
      leafID: item.id,
    }));
    return { tiles, dividers };
  }

  const matrix = cellRects(layout, rect);
  const tiles: ResolvedTile[] = [];
  let counter = 1;
  const rows = getRowCount(layout);
  const cols = getColumnCount(layout);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      tiles.push({
        id: `r${r}c${c}`,
        displayIndex: counter,
        rect: matrix[r]![c]!,
        cellSpan: singleCellSpan(r, c),
        leafID: null,
      });
      counter += 1;
    }
  }
  return { tiles, dividers: [] };
}

export function resolveTiles(layout: GridLayout, containerRect: Rect): ResolvedTile[] {
  return mosaicGeometry(layout, containerRect).tiles;
}

export function resolveMosaicDividers(
  layout: GridLayout,
  containerRect: Rect,
): ResolvedMosaicDivider[] {
  if (!layout.mosaicRoot) return [];
  return mosaicGeometry(layout, containerRect).dividers;
}

/** Converts a drag coordinate into a normalized split ratio within `divider.bounds`. */
export function normalizedMosaicRatio(
  coordinate: number,
  divider: ResolvedMosaicDivider,
): number {
  if (divider.axis === "column") {
    if (divider.bounds.width <= 0) return 0.5;
    return (coordinate - divider.bounds.x) / divider.bounds.width;
  }
  if (divider.bounds.height <= 0) return 0.5;
  return (coordinate - divider.bounds.y) / divider.bounds.height;
}

/** Computes the target frame for any `SnapTarget` (regular or dynamic mosaic). */
export function rectForTarget(
  target: SnapTarget,
  layout: GridLayout,
  containerRect: Rect,
): Rect {
  const clamped = clampTargetToLayout(layout, target);
  if (clamped.kind === "regular") {
    return rectForSpan(clamped.span, layout, containerRect);
  }

  const resolved = resolveTiles(layout, containerRect);
  const idSet = new Set(clamped.leafIDs);
  const matched = resolved.filter((t) => t.leafID !== null && idSet.has(t.leafID));
  if (matched.length === 0) {
    return resolved[0]?.rect ?? standardizeRect(containerRect);
  }
  let combined = matched[0]!.rect;
  for (let i = 1; i < matched.length; i += 1) {
    combined = rectUnion(combined, matched[i]!.rect);
  }
  return combined;
}

/** Combines two targets (e.g. anchor + current during sweep spanning). */
export function unionTarget(
  first: SnapTarget,
  second: SnapTarget,
  layout: GridLayout,
  containerRect: Rect,
): SnapTarget {
  if (!isMosaicLayout(layout) && first.kind === "regular" && second.kind === "regular") {
    return regularTarget(unionCellSpans(first.span, second.span));
  }

  const r1 = rectForTarget(first, layout, containerRect);
  const r2 = rectForTarget(second, layout, containerRect);
  const bounding = rectUnion(r1, r2);
  const allTiles = resolveTiles(layout, containerRect);
  const coveredIDs: string[] = [];
  for (const tile of allTiles) {
    if (tile.leafID === null) continue;
    if (rectContainsPoint(bounding, { x: rectMidX(tile.rect), y: rectMidY(tile.rect) })) {
      coveredIDs.push(tile.leafID);
    }
  }
  if (coveredIDs.length > 0) {
    return mosaicTarget(coveredIDs);
  }
  return clampTargetToLayout(layout, second);
}

/** Estimates the regular `CellSpan` currently occupied by `windowRect`. */
export function nearestSpan(
  windowRect: Rect,
  layout: GridLayout,
  containerRect: Rect,
  coverageThreshold = 0.35,
): CellSpan {
  const cells = cellRects(layout, containerRect);
  const win = standardizeRect(windowRect);
  const rows = getRowCount(layout);
  const cols = getColumnCount(layout);

  let minR = Number.POSITIVE_INFINITY;
  let maxR = Number.NEGATIVE_INFINITY;
  let minC = Number.POSITIVE_INFINITY;
  let maxC = Number.NEGATIVE_INFINITY;

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const cell = cells[r]![c]!;
      const cellArea = cell.width * cell.height;
      if (cellArea <= 0) continue;
      const inter = rectIntersection(cell, win);
      if (inter) {
        const coverage = (inter.width * inter.height) / cellArea;
        if (coverage >= coverageThreshold) {
          if (r < minR) minR = r;
          if (r > maxR) maxR = r;
          if (c < minC) minC = c;
          if (c > maxC) maxC = c;
        }
      }
    }
  }

  if (Number.isFinite(minR)) {
    return { rowStart: minR, rowEnd: maxR, colStart: minC, colEnd: maxC };
  }

  const center = { x: rectMidX(win), y: rectMidY(win) };
  return (
    hitTestRegular(center, layout, containerRect, 0, true) ?? singleCellSpan(0, 0)
  );
}

/** Estimates the `SnapTarget` currently occupied by `windowRect` in regular or mosaic layouts. */
export function nearestTarget(
  windowRect: Rect,
  layout: GridLayout,
  containerRect: Rect,
  coverageThreshold = 0.35,
): SnapTarget {
  if (!isMosaicLayout(layout)) {
    return regularTarget(nearestSpan(windowRect, layout, containerRect, coverageThreshold));
  }

  const allTiles = resolveTiles(layout, containerRect);
  const win = standardizeRect(windowRect);
  const matched: string[] = [];

  for (const tile of allTiles) {
    if (tile.leafID === null) continue;
    const area = tile.rect.width * tile.rect.height;
    if (area <= 0) continue;
    const inter = rectIntersection(tile.rect, win);
    if (inter && (inter.width * inter.height) / area >= coverageThreshold) {
      matched.push(tile.leafID);
    }
  }

  if (matched.length > 0) {
    return mosaicTarget(matched);
  }

  const center = { x: rectMidX(win), y: rectMidY(win) };
  return (
    hitTestTarget(center, layout, containerRect, 0, true) ?? getFullGridTarget(layout)
  );
}

function directionalScore(origin: Rect, candidate: Rect, direction: GridDirection): number {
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

function significantlyOverlaps(lhs: Rect, rhs: Rect, tolerance = 4.0): boolean {
  const inter = rectIntersection(lhs, rhs);
  return inter !== null && inter.width > tolerance && inter.height > tolerance;
}

/**
 * Selects the best neighbor frame index in `direction` from `origin`.
 * Expects frames in front-to-back z-order to break ties.
 * Separates meaningfully overlapping background windows from adjacent/separate windows
 * while tolerating minor edge rounding overlaps (<= 4 px/pt).
 */
export function neighborIndex(
  origin: Rect,
  direction: GridDirection,
  frames: readonly Rect[],
): number | null {
  const originRect = standardizeRect(origin);
  const standardizedFrames = frames.map(standardizeRect);

  let bestIndex: number | null = null;
  let bestOverlaps = true;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 0; i < standardizedFrames.length; i += 1) {
    const frame = standardizedFrames[i]!;
    const inDirection =
      (direction === "left" && rectMidX(frame) < rectMinX(originRect) + 2) ||
      (direction === "right" && rectMidX(frame) > rectMaxX(originRect) - 2) ||
      (direction === "up" && rectMidY(frame) < rectMinY(originRect) + 2) ||
      (direction === "down" && rectMidY(frame) > rectMaxY(originRect) - 2);
    if (!inDirection) continue;

    const overlaps = significantlyOverlaps(originRect, frame);
    const score = directionalScore(originRect, frame, direction);

    if (bestIndex === null) {
      bestIndex = i;
      bestOverlaps = overlaps;
      bestScore = score;
    } else if (overlaps !== bestOverlaps) {
      if (!overlaps) {
        bestIndex = i;
        bestOverlaps = overlaps;
        bestScore = score;
      }
    } else if (score < bestScore) {
      bestIndex = i;
      bestOverlaps = overlaps;
      bestScore = score;
    }
  }

  return bestIndex;
}

/**
 * Builds a one-shot Dwindle mosaic layout alternating half-splits starting from `bounds`' longer axis
 * (vertical column split on landscape, horizontal row split on portrait), preserving `layout`'s
 * `outerMargin` and `cellGap` without mutating `layout`.
 * Returns `null` when `windowCount` is `< 1`, exceeds `MAX_SPLIT_TREE_DEPTH + 1` (13), or any
 * resulting tile would be smaller than `80 × 80`.
 */
export function dwindleLayout(
  layout: GridLayout,
  windowCount: number,
  bounds: Rect,
): GridLayout | null {
  if (!Number.isInteger(windowCount) || windowCount < 1 || windowCount > MAX_SPLIT_TREE_DEPTH + 1) {
    return null;
  }
  const rect = standardizeRect(bounds);
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }

  const startWithRow = rect.height > rect.width;
  let root: SplitNode = leafNode();
  for (let depth = windowCount - 2; depth >= 0; depth -= 1) {
    const axis: TrackAxis = (depth % 2 === 0) !== startWithRow ? "column" : "row";
    root = splitNode(axis, 0.5, leafNode(), root);
  }

  const candidate = createMosaicLayout({
    name: "Dwindle",
    root,
    outerMargin: layout.outerMargin,
    cellGap: layout.cellGap,
  });
  const tiles = resolveTiles(candidate, rect);
  if (
    tiles.length !== windowCount ||
    !tiles.every((tile) => tile.rect.width >= 80 && tile.rect.height >= 80)
  ) {
    return null;
  }
  return candidate;
}

function bestDirectionalTile(
  origin: Rect,
  direction: GridDirection,
  tiles: readonly ResolvedTile[],
  excluding: SnapTarget,
): ResolvedTile | null {
  let best: ResolvedTile | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const tile of tiles) {
    if (snapTargetContainsTile(excluding, tile)) continue;
    const isInDirection =
      (direction === "left" && rectMidX(tile.rect) < rectMinX(origin) + 2) ||
      (direction === "right" && rectMidX(tile.rect) > rectMaxX(origin) - 2) ||
      (direction === "up" && rectMidY(tile.rect) < rectMinY(origin) + 2) ||
      (direction === "down" && rectMidY(tile.rect) > rectMaxY(origin) - 2);
    if (!isInDirection) continue;

    const score = directionalScore(origin, tile.rect, direction);
    if (score < bestScore) {
      bestScore = score;
      best = tile;
    }
  }
  return best;
}

/** Moves `target` by one step in `direction` (supports regular and mosaic layouts). */
export function movedTarget(
  target: SnapTarget,
  direction: GridDirection,
  layout: GridLayout,
  containerRect: Rect,
): SnapTarget {
  const clamped = clampTargetToLayout(layout, target);
  if (clamped.kind === "regular") {
    return regularTarget(
      moveCellSpan(clamped.span, direction, getRowCount(layout), getColumnCount(layout)),
    );
  }
  const currentRect = rectForTarget(clamped, layout, containerRect);
  const allTiles = resolveTiles(layout, containerRect);
  const neighbor = bestDirectionalTile(currentRect, direction, allTiles, clamped);
  if (neighbor?.leafID) {
    return mosaicTarget([neighbor.leafID]);
  }
  return clamped;
}

/** Expands `target` by adding an adjacent neighbor in `direction`. */
export function expandedTarget(
  target: SnapTarget,
  direction: GridDirection,
  layout: GridLayout,
  containerRect: Rect,
): SnapTarget {
  const clamped = clampTargetToLayout(layout, target);
  if (clamped.kind === "regular") {
    return regularTarget(
      expandCellSpan(clamped.span, direction, getRowCount(layout), getColumnCount(layout)),
    );
  }
  const currentRect = rectForTarget(clamped, layout, containerRect);
  const allTiles = resolveTiles(layout, containerRect);
  const neighbor = bestDirectionalTile(currentRect, direction, allTiles, clamped);
  if (!neighbor?.leafID) return clamped;
  return unionTarget(clamped, mosaicTarget([neighbor.leafID]), layout, containerRect);
}

/** Shrinks `target` if it spans multiple cells/tiles. */
export function shrunkTarget(
  target: SnapTarget,
  direction: GridDirection,
  layout: GridLayout,
  containerRect: Rect,
): SnapTarget {
  const clamped = clampTargetToLayout(layout, target);
  if (clamped.kind === "regular") {
    return regularTarget(shrinkCellSpan(clamped.span, direction));
  }
  if (clamped.leafIDs.length <= 1) return clamped;

  const idSet = new Set(clamped.leafIDs);
  const matched = resolveTiles(layout, containerRect).filter(
    (t) => t.leafID !== null && idSet.has(t.leafID),
  );
  if (matched.length <= 1) return clamped;

  const tolerance = 4.0;
  let remaining: ResolvedTile[];
  switch (direction) {
    case "left": {
      const maxEdge = Math.max(...matched.map((t) => rectMaxX(t.rect)));
      remaining = matched.filter((t) => Math.abs(rectMaxX(t.rect) - maxEdge) > tolerance);
      break;
    }
    case "right": {
      const minEdge = Math.min(...matched.map((t) => rectMinX(t.rect)));
      remaining = matched.filter((t) => Math.abs(rectMinX(t.rect) - minEdge) > tolerance);
      break;
    }
    case "up": {
      const maxEdge = Math.max(...matched.map((t) => rectMaxY(t.rect)));
      remaining = matched.filter((t) => Math.abs(rectMaxY(t.rect) - maxEdge) > tolerance);
      break;
    }
    case "down": {
      const minEdge = Math.min(...matched.map((t) => rectMinY(t.rect)));
      remaining = matched.filter((t) => Math.abs(rectMinY(t.rect) - minEdge) > tolerance);
      break;
    }
  }

  const nextIDs = remaining
    .map((t) => t.leafID)
    .filter((id): id is string => id !== null);
  return nextIDs.length === 0 ? clamped : mosaicTarget(nextIDs);
}

// MARK: - Quick Snap Targets (Halves, Quarters, Direct Tile Index, Center)

const QUICK_SNAP_KEYS: readonly string[] = [
  "1", "2", "3", "4", "5", "6", "7", "8", "9", "0",
  "A", "B", "C", "D", "E", "F", "G", "H", "I", "J",
  "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T",
  "U", "V", "W", "X", "Y", "Z",
];

/**
 * Returns the single-key jump label (`1`–`9`, `0`, `A`–`Z`) for a 1-based tile index (`1...36`),
 * or `null` beyond 36 tiles.
 */
export function quickSnapKeyLabel(oneBasedIndex: number): string | null {
  if (!Number.isFinite(oneBasedIndex)) return null;
  const idx = Math.trunc(oneBasedIndex);
  if (idx < 1 || idx > QUICK_SNAP_KEYS.length) return null;
  return QUICK_SNAP_KEYS[idx - 1]!;
}

/**
 * Resolves a typed Quick Snap key (`1`–`9`, `0`, `A`–`Z`, case-insensitive) to a 1-based tile index (`1...36`).
 */
export function oneBasedTileIndexForQuickSnapKey(key: string): number | null {
  const normalized = key.trim().toUpperCase();
  if (!normalized) return null;
  const idx = QUICK_SNAP_KEYS.indexOf(normalized);
  return idx >= 0 ? idx + 1 : null;
}

/**
 * Returns the `SnapTarget` for the 1-based tile number shown in the overlay (`1...tileCount`),
 * or `null` if `oneBasedIndex` is out of range.
 */
export function tileTarget(
  oneBasedIndex: number,
  layout: GridLayout,
  containerRect: Rect,
): SnapTarget | null {
  if (!Number.isFinite(oneBasedIndex) || oneBasedIndex < 1) return null;
  const idx = Math.trunc(oneBasedIndex);
  const resolved = resolveTiles(layout, containerRect);
  if (idx > resolved.length) return null;
  const tile = resolved[idx - 1]!;
  if (tile.leafID !== null) {
    return mosaicTarget([tile.leafID]);
  }
  if (tile.cellSpan !== null) {
    return regularTarget(tile.cellSpan);
  }
  return null;
}

/**
 * Computes a half-screen `SnapTarget` along `edge` (`"left"`, `"right"`, `"up"`, `"down"`)
 * for either a regular or dynamic mosaic layout.
 */
export function halfTarget(
  edge: GridDirection,
  layout: GridLayout,
  containerRect: Rect,
): SnapTarget {
  if (!isMosaicLayout(layout)) {
    const rowCount = getRowCount(layout);
    const colCount = getColumnCount(layout);
    const maxRow = Math.max(0, rowCount - 1);
    const maxCol = Math.max(0, colCount - 1);
    const midCol = Math.max(0, Math.floor(colCount / 2) - 1);
    const midRow = Math.max(0, Math.floor(rowCount / 2) - 1);
    switch (edge) {
      case "left":
        return regularTarget({ rowStart: 0, rowEnd: maxRow, colStart: 0, colEnd: midCol });
      case "right": {
        const startCol = colCount >= 2 ? Math.min(maxCol, midCol + 1) : 0;
        return regularTarget({ rowStart: 0, rowEnd: maxRow, colStart: startCol, colEnd: maxCol });
      }
      case "up":
        return regularTarget({ rowStart: 0, rowEnd: midRow, colStart: 0, colEnd: maxCol });
      case "down": {
        const startRow = rowCount >= 2 ? Math.min(maxRow, midRow + 1) : 0;
        return regularTarget({ rowStart: startRow, rowEnd: maxRow, colStart: 0, colEnd: maxCol });
      }
    }
  }

  const rect = standardizeRect(containerRect);
  let halfRect: Rect;
  switch (edge) {
    case "left":
      halfRect = { x: rect.x, y: rect.y, width: rect.width / 2, height: rect.height };
      break;
    case "right":
      halfRect = { x: rectMidX(rect), y: rect.y, width: rect.width / 2, height: rect.height };
      break;
    case "up":
      halfRect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height / 2 };
      break;
    case "down":
      halfRect = { x: rect.x, y: rectMidY(rect), width: rect.width, height: rect.height / 2 };
      break;
  }
  return nearestTarget(halfRect, layout, rect, 0.45);
}

/**
 * Computes a quarter-screen `SnapTarget` (`horizontal`: `"left"`/`"right"`, `vertical`: `"up"`/`"down"`).
 */
export function quarterTarget(
  horizontal: "left" | "right",
  vertical: "up" | "down",
  layout: GridLayout,
  containerRect: Rect,
): SnapTarget {
  if (!isMosaicLayout(layout)) {
    const rowCount = getRowCount(layout);
    const colCount = getColumnCount(layout);
    const maxRow = Math.max(0, rowCount - 1);
    const maxCol = Math.max(0, colCount - 1);
    const midCol = Math.max(0, Math.floor(colCount / 2) - 1);
    const midRow = Math.max(0, Math.floor(rowCount / 2) - 1);
    const colStart = horizontal === "right" && colCount >= 2 ? Math.min(maxCol, midCol + 1) : 0;
    const colEnd = horizontal === "right" ? maxCol : midCol;
    const rowStart = vertical === "down" && rowCount >= 2 ? Math.min(maxRow, midRow + 1) : 0;
    const rowEnd = vertical === "down" ? maxRow : midRow;
    return regularTarget({ rowStart, rowEnd, colStart, colEnd });
  }

  const rect = standardizeRect(containerRect);
  const qX = horizontal === "right" ? rectMidX(rect) : rect.x;
  const qY = vertical === "down" ? rectMidY(rect) : rect.y;
  const quarterRect: Rect = {
    x: qX,
    y: qY,
    width: rect.width / 2,
    height: rect.height / 2,
  };
  return nearestTarget(quarterRect, layout, rect, 0.45);
}

/**
 * Computes a centered frame for `windowSize` inside `containerRect` respecting `outerMargin`,
 * shrinking only if the window exceeds the usable area.
 */
export function centeredRect(
  windowSize: Size,
  containerRect: Rect,
  outerMargin = 0,
): Rect {
  const rect = standardizeRect(containerRect);
  const safeMargin = Number.isFinite(outerMargin) ? Math.max(0, outerMargin) : 0;
  const usableWidth = Math.max(1, rect.width - 2 * safeMargin);
  const usableHeight = Math.max(1, rect.height - 2 * safeMargin);
  const width =
    Number.isFinite(windowSize.width) && windowSize.width > 0
      ? Math.min(windowSize.width, usableWidth)
      : usableWidth;
  const height =
    Number.isFinite(windowSize.height) && windowSize.height > 0
      ? Math.min(windowSize.height, usableHeight)
      : usableHeight;
  const x = roundCoord(rect.x + safeMargin + (usableWidth - width) / 2.0);
  const y = roundCoord(rect.y + safeMargin + (usableHeight - height) / 2.0);
  return {
    x,
    y,
    width: Math.max(1, roundCoord(width)),
    height: Math.max(1, roundCoord(height)),
  };
}
