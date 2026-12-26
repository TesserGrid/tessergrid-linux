import { generateUUID } from "../utils/uuid.js";
import {
  type CellSpan,
  clampCellSpan,
  createCellSpan,
  singleCellSpan,
} from "./cellSpan.js";
import {
  type GridKind,
  type SnapTarget,
  mosaicTarget,
  regularTarget,
} from "./gridTile.js";
import {
  type SplitNode,
  type TrackAxis,
  containsLeaf,
  containsSplit,
  dashboardOnePlusThree,
  equalizeSplitNode,
  focusAndStack,
  getLeafCount,
  getLeafIDs,
  removingLeaf,
  sanitizeSplitNode,
  splitNodeFromRegularGrid,
  splitNodesEqual,
  splittingLeaf,
  ultrawideBento,
  updatingSplitRatio,
} from "./splitNode.js";

export const DEFAULT_MIN_TRACK_FRACTION = 0.08;
const UNIFORMITY_TOLERANCE = 1e-4;

/** Names of built-in starter presets, used when migrating persisted layouts that predate `isDefault`. */
export const STARTER_PRESET_NAMES: ReadonlySet<string> = new Set([
  "2 × 4 Default",
  "Focus + Stack",
  "Ultrawide Bento",
  "Dashboard 1 + 3",
  "1 × 2 Halves",
  "1 × 3 Thirds",
  "2 × 3 Six-Up",
]);

/**
 * Resolution-independent grid definition supporting both:
 * - **Regular grids** (`mosaicRoot == null`): orthogonal rows × columns using normalized dividers in `(0, 1)`.
 * - **Dynamic Mosaic grids** (`mosaicRoot != null`): asymmetric split-tree tiles with independent sizes.
 *
 * Field names match `tessergrid-macos` `GridLayout` `Codable` JSON schema 1:1.
 */
export interface GridLayout {
  readonly id: string;
  readonly name: string;
  readonly columnDividers: readonly number[];
  readonly rowDividers: readonly number[];
  readonly outerMargin: number;
  readonly cellGap: number;
  readonly minTrackFraction: number;
  readonly mosaicRoot?: SplitNode | null;
  /** Whether this layout is one of TesserGrid's built-in default presets (vs. a user-created custom grid). */
  readonly isDefault: boolean;
}

export interface GridLayoutInput {
  id?: string;
  name: string;
  columnDividers?: readonly number[];
  rowDividers?: readonly number[];
  outerMargin?: number;
  cellGap?: number;
  minTrackFraction?: number;
  mosaicRoot?: SplitNode | null;
  isDefault?: boolean;
}

export function equalDividers(trackCount: number): number[] {
  if (trackCount <= 1) return [];
  const result: number[] = [];
  for (let i = 1; i < trackCount; i += 1) {
    result.push(i / trackCount);
  }
  return result;
}

export function sanitizedDividers(
  raw: readonly number[],
  minTrackFraction: number,
): number[] {
  const sorted = raw
    .filter((v) => Number.isFinite(v) && v > 0.0 && v < 1.0)
    .sort((a, b) => a - b);

  const result: number[] = [];
  let previous = 0.0;
  for (const value of sorted) {
    const minAllowed = previous + minTrackFraction;
    const maxAllowed = 1.0 - minTrackFraction;
    if (minAllowed > maxAllowed + 1e-9) break;
    const adjusted = Math.min(Math.max(value, minAllowed), maxAllowed);
    if (
      adjusted - previous >= minTrackFraction - 1e-9 &&
      1.0 - adjusted >= minTrackFraction - 1e-9
    ) {
      result.push(adjusted);
      previous = adjusted;
    }
  }
  return result;
}

export function createGridLayout(input: GridLayoutInput): GridLayout {
  const outerMargin = Math.max(0, Number.isFinite(input.outerMargin) ? input.outerMargin! : 8);
  const cellGap = Math.max(0, Number.isFinite(input.cellGap) ? input.cellGap! : 8);
  const rawMin = Number.isFinite(input.minTrackFraction)
    ? input.minTrackFraction!
    : DEFAULT_MIN_TRACK_FRACTION;
  const minTrackFraction = Math.min(Math.max(rawMin, 0.02), 0.45);
  const columnDividers = sanitizedDividers(input.columnDividers ?? [], minTrackFraction);
  const rowDividers = sanitizedDividers(input.rowDividers ?? [], minTrackFraction);
  const mosaicRoot = input.mosaicRoot ? sanitizeSplitNode(input.mosaicRoot) : undefined;

  const base: GridLayout = {
    id: input.id && input.id.length > 0 ? input.id : generateUUID(),
    name: input.name,
    columnDividers,
    rowDividers,
    outerMargin,
    cellGap,
    minTrackFraction,
    isDefault: Boolean(input.isDefault),
  };
  return mosaicRoot ? { ...base, mosaicRoot } : base;
}

export function createUniformLayout(options: {
  id?: string;
  name: string;
  rows: number;
  columns: number;
  outerMargin?: number;
  cellGap?: number;
  minTrackFraction?: number;
  isDefault?: boolean;
}): GridLayout {
  const clampedRows = Number.isFinite(options.rows) ? Math.max(1, Math.floor(options.rows)) : 1;
  const clampedCols = Number.isFinite(options.columns) ? Math.max(1, Math.floor(options.columns)) : 1;
  const requestedMin =
    options.minTrackFraction !== undefined && Number.isFinite(options.minTrackFraction)
      ? options.minTrackFraction
      : DEFAULT_MIN_TRACK_FRACTION;
  const effectiveMin = Math.min(
    requestedMin,
    (1.0 / Math.max(clampedRows, clampedCols)) * 0.5,
  );
  return createGridLayout({
    id: options.id,
    name: options.name,
    columnDividers: equalDividers(clampedCols),
    rowDividers: equalDividers(clampedRows),
    outerMargin: options.outerMargin ?? 8,
    cellGap: options.cellGap ?? 8,
    minTrackFraction: effectiveMin,
    mosaicRoot: null,
    isDefault: options.isDefault ?? false,
  });
}

export function createMosaicLayout(options: {
  id?: string;
  name: string;
  root: SplitNode;
  outerMargin?: number;
  cellGap?: number;
  minTrackFraction?: number;
  isDefault?: boolean;
}): GridLayout {
  return createGridLayout({
    id: options.id,
    name: options.name,
    columnDividers: [],
    rowDividers: [],
    outerMargin: options.outerMargin ?? 8,
    cellGap: options.cellGap ?? 8,
    minTrackFraction: options.minTrackFraction ?? 0.12,
    mosaicRoot: options.root,
    isDefault: options.isDefault ?? false,
  });
}

export function defaultTwoByFourLayout(id?: string): GridLayout {
  return createUniformLayout({
    id,
    name: "2 × 4 Default",
    rows: 2,
    columns: 4,
    isDefault: true,
  });
}

export function starterPresets(): GridLayout[] {
  return [
    defaultTwoByFourLayout(),
    createMosaicLayout({ name: "Focus + Stack", root: focusAndStack(), isDefault: true }),
    createMosaicLayout({ name: "Ultrawide Bento", root: ultrawideBento(), isDefault: true }),
    createMosaicLayout({ name: "Dashboard 1 + 3", root: dashboardOnePlusThree(), isDefault: true }),
    createUniformLayout({ name: "1 × 2 Halves", rows: 1, columns: 2, isDefault: true }),
    createUniformLayout({ name: "1 × 3 Thirds", rows: 1, columns: 3, isDefault: true }),
    createUniformLayout({ name: "2 × 3 Six-Up", rows: 2, columns: 3, isDefault: true }),
  ];
}

export function getDefaultLayouts(layouts: readonly GridLayout[]): GridLayout[] {
  return layouts.filter((l) => l.isDefault);
}

export function getCustomLayouts(layouts: readonly GridLayout[]): GridLayout[] {
  return layouts.filter((l) => !l.isDefault);
}

// MARK: - Derived Metadata

export function isMosaicLayout(layout: GridLayout): boolean {
  return layout.mosaicRoot != null;
}

export function getLayoutKind(layout: GridLayout): GridKind {
  return isMosaicLayout(layout) ? "mosaic" : "regular";
}

export function getColumnCount(layout: GridLayout): number {
  return layout.columnDividers.length + 1;
}

export function getRowCount(layout: GridLayout): number {
  return layout.rowDividers.length + 1;
}

export function getTileCount(layout: GridLayout): number {
  if (layout.mosaicRoot) return getLeafCount(layout.mosaicRoot);
  return getRowCount(layout) * getColumnCount(layout);
}

export function getLayoutSummaryLabel(layout: GridLayout): string {
  if (layout.mosaicRoot) {
    const count = getLeafCount(layout.mosaicRoot);
    return count === 1 ? "1 tile" : `${count} tiles`;
  }
  return `${getRowCount(layout)} × ${getColumnCount(layout)}`;
}

export function getFullGridTarget(layout: GridLayout): SnapTarget {
  if (layout.mosaicRoot) {
    return mosaicTarget(getLeafIDs(layout.mosaicRoot));
  }
  return regularTarget(
    createCellSpan(
      0,
      Math.max(0, getRowCount(layout) - 1),
      0,
      Math.max(0, getColumnCount(layout) - 1),
    ),
  );
}

export function getColumnEdges(layout: GridLayout): number[] {
  return [0.0, ...layout.columnDividers, 1.0];
}

export function getRowEdges(layout: GridLayout): number[] {
  return [0.0, ...layout.rowDividers, 1.0];
}

function trackFractionsFromDividers(dividers: readonly number[]): number[] {
  const edges = [0.0, ...dividers, 1.0];
  const result: number[] = [];
  for (let i = 0; i < edges.length - 1; i += 1) {
    result.push(edges[i + 1]! - edges[i]!);
  }
  return result;
}

export function getColumnFractions(layout: GridLayout): number[] {
  return trackFractionsFromDividers(layout.columnDividers);
}

export function getRowFractions(layout: GridLayout): number[] {
  return trackFractionsFromDividers(layout.rowDividers);
}

export function getDividersForAxis(layout: GridLayout, axis: TrackAxis): readonly number[] {
  return axis === "column" ? layout.columnDividers : layout.rowDividers;
}

export function getTrackCountForAxis(layout: GridLayout, axis: TrackAxis): number {
  return axis === "column" ? getColumnCount(layout) : getRowCount(layout);
}

export function isAxisUniform(layout: GridLayout, axis: TrackAxis): boolean {
  const current = getDividersForAxis(layout, axis);
  const expected = equalDividers(current.length + 1);
  if (current.length !== expected.length) return false;
  return current.every((val, idx) => Math.abs(val - expected[idx]!) <= UNIFORMITY_TOLERANCE);
}

export function convertLayoutToMosaic(layout: GridLayout): GridLayout {
  if (isMosaicLayout(layout)) return layout;
  const root = splitNodeFromRegularGrid(layout.columnDividers, layout.rowDividers);
  return createGridLayout({
    id: layout.id,
    name: layout.name,
    columnDividers: [],
    rowDividers: [],
    outerMargin: layout.outerMargin,
    cellGap: layout.cellGap,
    minTrackFraction: Math.max(layout.minTrackFraction, 0.10),
    mosaicRoot: root,
    isDefault: layout.isDefault,
  });
}

// MARK: - Regular Grid Editing (Immutable)

function withDividers(layout: GridLayout, axis: TrackAxis, dividers: number[]): GridLayout {
  return axis === "column"
    ? { ...layout, columnDividers: dividers }
    : { ...layout, rowDividers: dividers };
}

export function addTrack(layout: GridLayout, axis: TrackAxis): GridLayout | null {
  if (isMosaicLayout(layout)) return null;
  const count = getTrackCountForAxis(layout, axis);
  if (isAxisUniform(layout, axis)) {
    const nextFraction = 1.0 / (count + 1);
    if (nextFraction < layout.minTrackFraction - 1e-9) return null;
    return withDividers(layout, axis, equalDividers(count + 1));
  }

  const current = getDividersForAxis(layout, axis);
  const edges = [0.0, ...current, 1.0];
  let widestIndex = 0;
  let widestSpan = -1.0;
  for (let i = 0; i < edges.length - 1; i += 1) {
    const span = edges[i + 1]! - edges[i]!;
    if (span > widestSpan) {
      widestSpan = span;
      widestIndex = i;
    }
  }

  if (widestSpan < layout.minTrackFraction * 2.0 - 1e-9) return null;
  const midpoint = (edges[widestIndex]! + edges[widestIndex + 1]!) / 2.0;
  const updated = [...current];
  updated.splice(widestIndex, 0, midpoint);
  return withDividers(layout, axis, updated);
}

export function removeDivider(
  layout: GridLayout,
  axis: TrackAxis,
  index: number,
): GridLayout | null {
  if (isMosaicLayout(layout)) return null;
  const current = [...getDividersForAxis(layout, axis)];
  if (index < 0 || index >= current.length) return null;
  current.splice(index, 1);
  return withDividers(layout, axis, current);
}

export function removeTrack(layout: GridLayout, axis: TrackAxis): GridLayout | null {
  if (isMosaicLayout(layout)) return null;
  const count = getTrackCountForAxis(layout, axis);
  if (count <= 1) return null;

  if (isAxisUniform(layout, axis)) {
    return withDividers(layout, axis, equalDividers(count - 1));
  }

  const current = getDividersForAxis(layout, axis);
  const fractions = trackFractionsFromDividers(current);
  let bestDividerIndex = current.length - 1;
  let smallestCombined = Number.POSITIVE_INFINITY;
  for (let i = 0; i < current.length; i += 1) {
    const combined = fractions[i]! + fractions[i + 1]!;
    if (combined < smallestCombined) {
      smallestCombined = combined;
      bestDividerIndex = i;
    }
  }
  return removeDivider(layout, axis, bestDividerIndex);
}

export function moveDivider(
  layout: GridLayout,
  axis: TrackAxis,
  index: number,
  proposedValue: number,
  snapStep?: number,
): { layout: GridLayout; value: number } | null {
  if (isMosaicLayout(layout) || !Number.isFinite(proposedValue)) return null;
  const current = [...getDividersForAxis(layout, axis)];
  if (index < 0 || index >= current.length) return null;

  const lowerBound = (index === 0 ? 0.0 : current[index - 1]!) + layout.minTrackFraction;
  const upperBound =
    (index === current.length - 1 ? 1.0 : current[index + 1]!) - layout.minTrackFraction;

  let candidate = proposedValue;
  if (snapStep !== undefined && Number.isFinite(snapStep) && snapStep > 0) {
    candidate = Math.round(candidate / snapStep) * snapStep;
  }

  const clamped =
    lowerBound <= upperBound
      ? Math.min(Math.max(candidate, lowerBound), upperBound)
      : (lowerBound + upperBound) / 2.0;

  current[index] = clamped;
  return { layout: withDividers(layout, axis, current), value: clamped };
}

// MARK: - Dynamic Mosaic Editing (Immutable)

export function splitMosaicTile(
  layout: GridLayout,
  leafID: string,
  axis: TrackAxis,
  ratio = 0.5,
): GridLayout | null {
  if (!layout.mosaicRoot || !containsLeaf(layout.mosaicRoot, leafID)) return null;
  return {
    ...layout,
    mosaicRoot: splittingLeaf(layout.mosaicRoot, leafID, axis, ratio),
  };
}

export function removeMosaicTile(layout: GridLayout, leafID: string): GridLayout | null {
  if (
    !layout.mosaicRoot ||
    getLeafCount(layout.mosaicRoot) <= 1 ||
    !containsLeaf(layout.mosaicRoot, leafID)
  ) {
    return null;
  }
  const updated = removingLeaf(layout.mosaicRoot, leafID);
  if (!updated) return null;
  return { ...layout, mosaicRoot: updated };
}

export function moveMosaicDivider(
  layout: GridLayout,
  splitID: string,
  proposedRatio: number,
  snapStep?: number,
): GridLayout | null {
  if (!layout.mosaicRoot || !Number.isFinite(proposedRatio) || !containsSplit(layout.mosaicRoot, splitID)) {
    return null;
  }
  return {
    ...layout,
    mosaicRoot: updatingSplitRatio(
      layout.mosaicRoot,
      splitID,
      proposedRatio,
      Math.max(layout.minTrackFraction, 0.10),
      snapStep,
    ),
  };
}

export function equalizeLayout(layout: GridLayout, axis?: TrackAxis): GridLayout {
  if (layout.mosaicRoot) {
    return { ...layout, mosaicRoot: equalizeSplitNode(layout.mosaicRoot) };
  }
  if (axis === "column") {
    return { ...layout, columnDividers: equalDividers(getColumnCount(layout)) };
  }
  if (axis === "row") {
    return { ...layout, rowDividers: equalDividers(getRowCount(layout)) };
  }
  return {
    ...layout,
    columnDividers: equalDividers(getColumnCount(layout)),
    rowDividers: equalDividers(getRowCount(layout)),
  };
}

export function clampSpanToLayout(layout: GridLayout, span: CellSpan): CellSpan {
  return clampCellSpan(span, getRowCount(layout), getColumnCount(layout));
}

export function clampTargetToLayout(layout: GridLayout, target: SnapTarget): SnapTarget {
  if (layout.mosaicRoot) {
    const validIDs = new Set(getLeafIDs(layout.mosaicRoot));
    if (target.kind === "mosaic") {
      const filtered = target.leafIDs.filter((id) => validIDs.has(id));
      if (filtered.length > 0) {
        return mosaicTarget(filtered);
      }
    }
    const first = getLeafIDs(layout.mosaicRoot)[0];
    return first ? mosaicTarget([first]) : mosaicTarget([]);
  }
  if (target.kind === "regular") {
    return regularTarget(clampSpanToLayout(layout, target.span));
  }
  return regularTarget(singleCellSpan(0, 0));
}

export function layoutsEqual(a: GridLayout, b: GridLayout): boolean {
  if (
    a.id !== b.id ||
    a.name !== b.name ||
    a.isDefault !== b.isDefault ||
    Math.abs(a.outerMargin - b.outerMargin) > 1e-9 ||
    Math.abs(a.cellGap - b.cellGap) > 1e-9 ||
    Math.abs(a.minTrackFraction - b.minTrackFraction) > 1e-9 ||
    a.columnDividers.length !== b.columnDividers.length ||
    a.rowDividers.length !== b.rowDividers.length
  ) {
    return false;
  }
  for (let i = 0; i < a.columnDividers.length; i += 1) {
    if (Math.abs(a.columnDividers[i]! - b.columnDividers[i]!) > 1e-9) return false;
  }
  for (let i = 0; i < a.rowDividers.length; i += 1) {
    if (Math.abs(a.rowDividers[i]! - b.rowDividers[i]!) > 1e-9) return false;
  }
  return splitNodesEqual(a.mosaicRoot, b.mosaicRoot);
}
