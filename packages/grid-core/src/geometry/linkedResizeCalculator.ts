import type { CellSpan } from "../models/cellSpan.js";
import {
  type GridLayout,
  clampSpanToLayout,
  clampTargetToLayout,
  getColumnCount,
  getRowCount,
  isMosaicLayout,
  moveDivider,
  moveMosaicDivider,
} from "../models/gridLayout.js";
import {
  type ResolvedMosaicDivider,
  type SnapTarget,
  regularTarget,
} from "../models/gridTile.js";
import { type TrackAxis, getLeafIDsUnderSplit } from "../models/splitNode.js";
import {
  normalizedFraction,
  normalizedMosaicRatio,
  resolveMosaicDividers,
} from "./frameCalculator.js";
import {
  type Rect,
  rectMaxX,
  rectMaxY,
  rectMinX,
  rectMinY,
  standardizeRect,
} from "./rect.js";

/** Result of translating a snapped window's edge resize into updated grid dividers. */
export interface LinkedResizeResult {
  readonly updatedLayout: GridLayout;
  readonly movedColumnDivider: number | null;
  readonly movedRowDivider: number | null;
  /** Split node IDs moved when resizing inside a Dynamic Mosaic layout. */
  readonly movedSplitIDs: readonly string[];
}

export function didMoveAnyDivider(result: LinkedResizeResult): boolean {
  return (
    result.movedColumnDivider !== null ||
    result.movedRowDivider !== null ||
    result.movedSplitIDs.length > 0
  );
}

/** Regular-grid convenience wrapper for direct `CellSpan` callers. */
export function applyWindowResize(
  initialFrame: Rect,
  liveFrame: Rect,
  windowSpan: CellSpan,
  layout: GridLayout,
  containerRect: Rect,
  edgeTolerance = 2.0,
): LinkedResizeResult | null {
  return applyTargetResize(
    initialFrame,
    liveFrame,
    regularTarget(windowSpan),
    layout,
    containerRect,
    edgeTolerance,
  );
}

/** Mode-agnostic linked resize calculation for regular or dynamic mosaic targets. */
export function applyTargetResize(
  initialFrame: Rect,
  liveFrame: Rect,
  target: SnapTarget,
  layout: GridLayout,
  containerRect: Rect,
  edgeTolerance = 2.0,
): LinkedResizeResult | null {
  if (isMosaicLayout(layout)) {
    return applyMosaicResize(
      initialFrame,
      liveFrame,
      layout,
      containerRect,
      edgeTolerance,
    );
  }

  const clampedTarget = clampTargetToLayout(layout, target);
  if (clampedTarget.kind !== "regular") return null;

  const initial = standardizeRect(initialFrame);
  const live = standardizeRect(liveFrame);
  const clamped = clampSpanToLayout(layout, clampedTarget.span);
  const halfGap = layout.cellGap / 2.0;

  let updated = layout;
  let movedColDivider: number | null = null;
  let movedRowDivider: number | null = null;

  const minXDelta = Math.abs(rectMinX(live) - rectMinX(initial));
  const maxXDelta = Math.abs(rectMaxX(live) - rectMaxX(initial));
  const minYDelta = Math.abs(rectMinY(live) - rectMinY(initial));
  const maxYDelta = Math.abs(rectMaxY(live) - rectMaxY(initial));

  const colCount = getColumnCount(layout);
  const rowCount = getRowCount(layout);

  if (maxXDelta > edgeTolerance && minXDelta <= edgeTolerance && clamped.colEnd < colCount - 1) {
    const dividerIndex = clamped.colEnd;
    const fraction = normalizedFraction(
      rectMaxX(live) + halfGap,
      "column",
      layout,
      containerRect,
    );
    const moved = moveDivider(updated, "column", dividerIndex, fraction);
    if (moved) {
      updated = moved.layout;
      movedColDivider = dividerIndex;
    }
  } else if (minXDelta > edgeTolerance && maxXDelta <= edgeTolerance && clamped.colStart > 0) {
    const dividerIndex = clamped.colStart - 1;
    const fraction = normalizedFraction(
      rectMinX(live) - halfGap,
      "column",
      layout,
      containerRect,
    );
    const moved = moveDivider(updated, "column", dividerIndex, fraction);
    if (moved) {
      updated = moved.layout;
      movedColDivider = dividerIndex;
    }
  }

  if (maxYDelta > edgeTolerance && minYDelta <= edgeTolerance && clamped.rowEnd < rowCount - 1) {
    const dividerIndex = clamped.rowEnd;
    const fraction = normalizedFraction(
      rectMaxY(live) + halfGap,
      "row",
      layout,
      containerRect,
    );
    const moved = moveDivider(updated, "row", dividerIndex, fraction);
    if (moved) {
      updated = moved.layout;
      movedRowDivider = dividerIndex;
    }
  } else if (minYDelta > edgeTolerance && maxYDelta <= edgeTolerance && clamped.rowStart > 0) {
    const dividerIndex = clamped.rowStart - 1;
    const fraction = normalizedFraction(
      rectMinY(live) - halfGap,
      "row",
      layout,
      containerRect,
    );
    const moved = moveDivider(updated, "row", dividerIndex, fraction);
    if (moved) {
      updated = moved.layout;
      movedRowDivider = dividerIndex;
    }
  }

  if (movedColDivider === null && movedRowDivider === null) return null;

  return {
    updatedLayout: updated,
    movedColumnDivider: movedColDivider,
    movedRowDivider: movedRowDivider,
    movedSplitIDs: [],
  };
}

/** Returns `true` if `span` borders the moved regular column or row divider. */
export function spanBordersDivider(
  span: CellSpan,
  columnDivider: number | null,
  rowDivider: number | null,
): boolean {
  if (columnDivider !== null) {
    if (span.colEnd === columnDivider || span.colStart === columnDivider + 1) {
      return true;
    }
  }
  if (rowDivider !== null) {
    if (span.rowEnd === rowDivider || span.rowStart === rowDivider + 1) {
      return true;
    }
  }
  return false;
}

/** Mode-agnostic check determining whether a neighbor `target` should realign after `result`. */
export function targetAffectedByResize(
  target: SnapTarget,
  result: LinkedResizeResult,
  layout: GridLayout,
): boolean {
  if (target.kind === "regular") {
    return spanBordersDivider(
      target.span,
      result.movedColumnDivider,
      result.movedRowDivider,
    );
  }
  if (!layout.mosaicRoot) return false;
  for (const splitID of result.movedSplitIDs) {
    const subtreeLeaves = getLeafIDsUnderSplit(layout.mosaicRoot, splitID);
    for (const id of target.leafIDs) {
      if (subtreeLeaves.has(id)) return true;
    }
  }
  return false;
}

function rangesOverlap(aMin: number, aMax: number, bMin: number, bMax: number): boolean {
  return aMin <= bMax && bMin <= aMax;
}

function closestMatchingDivider(
  axis: TrackAxis,
  expectedPosition: number,
  perpMin: number,
  perpMax: number,
  dividers: readonly ResolvedMosaicDivider[],
  tolerance: number,
): ResolvedMosaicDivider | null {
  let best: ResolvedMosaicDivider | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const divider of dividers) {
    if (divider.axis !== axis) continue;
    const dist = Math.abs(divider.position - expectedPosition);
    if (dist > tolerance) continue;

    const dMin = axis === "column" ? rectMinY(divider.bounds) : rectMinX(divider.bounds);
    const dMax = axis === "column" ? rectMaxY(divider.bounds) : rectMaxX(divider.bounds);
    if (!rangesOverlap(dMin, dMax, perpMin, perpMax)) continue;

    if (dist < bestDist) {
      bestDist = dist;
      best = divider;
    }
  }
  return best;
}

function applyMosaicResize(
  initialFrame: Rect,
  liveFrame: Rect,
  layout: GridLayout,
  containerRect: Rect,
  edgeTolerance: number,
): LinkedResizeResult | null {
  const initial = standardizeRect(initialFrame);
  const live = standardizeRect(liveFrame);
  const halfGap = layout.cellGap / 2.0;
  const dividers = resolveMosaicDividers(layout, containerRect);
  const matchTolerance = 16.0;

  let updated = layout;
  const movedSplits = new Set<string>();

  const minXDelta = Math.abs(rectMinX(live) - rectMinX(initial));
  const maxXDelta = Math.abs(rectMaxX(live) - rectMaxX(initial));
  const minYDelta = Math.abs(rectMinY(live) - rectMinY(initial));
  const maxYDelta = Math.abs(rectMaxY(live) - rectMaxY(initial));

  if (maxXDelta > edgeTolerance && minXDelta <= edgeTolerance) {
    const match = closestMatchingDivider(
      "column",
      rectMaxX(initial) + halfGap,
      rectMinY(initial),
      rectMaxY(initial),
      dividers,
      matchTolerance,
    );
    if (match) {
      const ratio = normalizedMosaicRatio(rectMaxX(live) + halfGap, match);
      const next = moveMosaicDivider(updated, match.id, ratio);
      if (next) {
        updated = next;
        movedSplits.add(match.id);
      }
    }
  } else if (minXDelta > edgeTolerance && maxXDelta <= edgeTolerance) {
    const match = closestMatchingDivider(
      "column",
      rectMinX(initial) - halfGap,
      rectMinY(initial),
      rectMaxY(initial),
      dividers,
      matchTolerance,
    );
    if (match) {
      const ratio = normalizedMosaicRatio(rectMinX(live) - halfGap, match);
      const next = moveMosaicDivider(updated, match.id, ratio);
      if (next) {
        updated = next;
        movedSplits.add(match.id);
      }
    }
  }

  if (maxYDelta > edgeTolerance && minYDelta <= edgeTolerance) {
    const match = closestMatchingDivider(
      "row",
      rectMaxY(initial) + halfGap,
      rectMinX(initial),
      rectMaxX(initial),
      dividers,
      matchTolerance,
    );
    if (match) {
      const ratio = normalizedMosaicRatio(rectMaxY(live) + halfGap, match);
      const next = moveMosaicDivider(updated, match.id, ratio);
      if (next) {
        updated = next;
        movedSplits.add(match.id);
      }
    }
  } else if (minYDelta > edgeTolerance && maxYDelta <= edgeTolerance) {
    const match = closestMatchingDivider(
      "row",
      rectMinY(initial) - halfGap,
      rectMinX(initial),
      rectMaxX(initial),
      dividers,
      matchTolerance,
    );
    if (match) {
      const ratio = normalizedMosaicRatio(rectMinY(live) - halfGap, match);
      const next = moveMosaicDivider(updated, match.id, ratio);
      if (next) {
        updated = next;
        movedSplits.add(match.id);
      }
    }
  }

  if (movedSplits.size === 0) return null;
  return {
    updatedLayout: updated,
    movedColumnDivider: null,
    movedRowDivider: null,
    movedSplitIDs: Array.from(movedSplits),
  };
}
