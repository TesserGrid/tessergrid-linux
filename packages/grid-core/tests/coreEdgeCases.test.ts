import { describe, expect, it } from "vitest";
import {
  ALL_DRAG_TRIGGERS,
  ALL_GRID_DIRECTIONS,
  ALL_SHORTCUT_ACTIONS,
  ALL_SWEEP_MODIFIERS,
  type DisplayInfo,
  SHORTCUT_ACTION_METADATA,
  SHORTCUT_CATEGORY_LABELS,
  type SplitNode,
  WindowFrameHistory,
  addTrack,
  adjacentDisplay,
  applyTargetResize,
  applyWindowResize,
  canonicalShortcutKey,
  cellSpanCellCount,
  cellSpanColumnCount,
  cellSpanContains,
  cellSpanRowCount,
  cellSpansEqual,
  clampCellSpan,
  clampSpanToLayout,
  clampTargetToLayout,
  compareSemanticVersions,
  containsLeaf,
  containsSplit,
  createCellSpan,
  createDefaultAppSettings,
  createGridLayout,
  createMosaicLayout,
  createShortcutModifiers,
  createUniformLayout,
  dashboardOnePlusThree,
  decodeAppSettings,
  defaultLinuxShortcuts,
  defaultTwoByFourLayout,
  didMoveAnyDivider,
  disambiguatedDisplayName,
  displayContainingPoint,
  displayForWindowFrame,
  dividerPosition,
  dividerPositions,
  dragTriggerDisplayName,
  equalDividers,
  equalizeSplitNode,
  expandCellSpan,
  expandedTarget,
  findShortcutConflicts,
  focusAndStack,
  formatSemanticVersion,
  formatShortcutDisplay,
  framesAlign,
  generateUUID,
  getColumnEdges,
  getColumnFractions,
  getDividersForAxis,
  getFullGridTarget,
  getLayoutKind,
  getLayoutSummaryLabel,
  getLeafCount,
  getLeafIDs,
  getLeafIDsUnderSplit,
  getRowEdges,
  getRowFractions,
  getTileCount,
  getTrackCountForAxis,
  hasAnyModifier,
  hitTestRegular,
  hitTestTarget,
  isLeafNode,
  isModifierPressed,
  isSingleCellSpan,
  isSingleTileTarget,
  isSplitNode,
  isTriggerModifierActive,
  layoutsEqual,
  leafNode,
  mosaicTarget,
  moveDivider,
  moveMosaicDivider,
  movedTarget,
  nearestSpan,
  nearestTarget,
  normalizeDragTrigger,
  normalizeSweepModifier,
  normalizedFraction,
  normalizedMosaicRatio,
  orderedDisplays,
  parseGtkAccelerator,
  parseSemanticVersion,
  primaryDisplay,
  rectArea,
  rectContainsPoint,
  rectForSpan,
  rectForTarget,
  rectInset,
  rectIntersection,
  rectMaxX,
  rectMaxY,
  rectMidX,
  rectMidY,
  rectMinX,
  rectMinY,
  rectUnion,
  rectsEqual,
  regularTarget,
  removeDivider,
  removeMosaicTile,
  removeTrack,
  removingLeaf,
  resolveMosaicDividers,
  resolveSecondarySweepModifier,
  resolveTiles,
  roundCoord,
  sanitizeSplitNode,
  sanitizedDividers,
  shortcutBindingsEqual,
  shrinkCellSpan,
  shrunkTarget,
  singleCellSpan,
  snapTargetContainsTile,
  snapTargetTileCount,
  snapTargetsEqual,
  spanBordersDivider,
  splitMosaicTile,
  splitNode,
  splitNodeFromRegularGrid,
  splitNodesEqual,
  splittingLeaf,
  standardizeRect,
  sweepModifierDisplayName,
  targetAffectedByResize,
  tileSnapTarget,
  toGtkAccelerator,
  toKdeShortcut,
  ultrawideBento,
  unionTarget,
  updatingSplitRatio,
} from "../src/index.js";

describe("Pass 1: Core Geometry & Rect Invariants", () => {
  it("roundCoord rounds halfway away from zero for positive/negative and sanitizes non-finite/-0", () => {
    expect(roundCoord(0.5)).toBe(1);
    expect(roundCoord(2.5)).toBe(3);
    expect(roundCoord(-0.5)).toBe(-1);
    expect(roundCoord(-2.5)).toBe(-3);
    expect(Object.is(roundCoord(-0.2), 0)).toBe(true);
    expect(Object.is(roundCoord(-0), 0)).toBe(true);
    expect(roundCoord(Number.NaN)).toBe(0);
    expect(roundCoord(Number.POSITIVE_INFINITY)).toBe(0);
    expect(roundCoord(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it("handles negative-dimension, zero-size, and negative-origin rects across all rect helpers", () => {
    const inverted = { x: 100, y: 200, width: -400, height: -300 };
    expect(standardizeRect(inverted)).toEqual({ x: -300, y: -100, width: 400, height: 300 });
    expect(rectMinX(inverted)).toBe(-300);
    expect(rectMaxX(inverted)).toBe(100);
    expect(rectMinY(inverted)).toBe(-100);
    expect(rectMaxY(inverted)).toBe(200);
    expect(rectMidX(inverted)).toBe(-100);
    expect(rectMidY(inverted)).toBe(50);
    expect(rectArea(inverted)).toBe(120000);

    // Half-open [min, max) containment
    expect(rectContainsPoint(inverted, { x: -300, y: -100 })).toBe(true);
    expect(rectContainsPoint(inverted, { x: 100, y: 0 })).toBe(false);
    expect(rectContainsPoint(inverted, { x: 0, y: 200 })).toBe(false);
    expect(rectContainsPoint({ x: 0, y: 0, width: 0, height: 100 }, { x: 0, y: 50 })).toBe(false);

    // Over-inset clamps width/height to 0
    expect(rectInset({ x: 10, y: 20, width: 30, height: 40 }, 25, 30)).toEqual({
      x: 35,
      y: 50,
      width: 0,
      height: 0,
    });

    // Edge-touching rectangles have null intersection; overlapping negative rects standardize
    const a = { x: -1920, y: 0, width: 960, height: 1080 };
    const b = { x: -960, y: 0, width: 960, height: 1080 };
    expect(rectIntersection(a, b)).toBeNull();
    expect(rectUnion(a, b)).toEqual({ x: -1920, y: 0, width: 1920, height: 1080 });
    expect(rectIntersection(inverted, { x: -100, y: 0, width: 300, height: 300 })).toEqual({
      x: -100,
      y: 0,
      width: 200,
      height: 200,
    });

    // rectsEqual vs framesAlign edge tolerance
    expect(rectsEqual(inverted, { x: -300, y: -100, width: 400, height: 300 })).toBe(true);
    expect(rectsEqual({ x: 0, y: 0, width: 100, height: 100 }, { x: 1, y: 0, width: 100, height: 100 }, 1)).toBe(true);
    expect(framesAlign({ x: 0, y: 0, width: 100, height: 100 }, { x: 1, y: -1, width: 98, height: 102 }, 2)).toBe(true);
    expect(framesAlign({ x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 105, height: 100 }, 2)).toBe(false);
  });

  it("handles degenerate containers, extreme margins/gaps, 1x1 grids, and negative coordinates in FrameCalculator", () => {
    const oneByOne = createUniformLayout({ name: "1x1", rows: 1, columns: 1, outerMargin: 10, cellGap: 12 });
    const negScreen = { x: -2560, y: -1440, width: 2560, height: 1440 };

    expect(dividerPositions("column", oneByOne, negScreen)).toEqual([]);
    expect(dividerPosition("column", 0, oneByOne, negScreen)).toBeNull();
    expect(dividerPosition("row", -1, oneByOne, negScreen)).toBeNull();
    expect(rectForSpan(singleCellSpan(0, 0), oneByOne, negScreen)).toEqual({
      x: -2550,
      y: -1430,
      width: 2540,
      height: 1420,
    });

    // Zero-size & extreme-margin containers still produce positive >=1px dimensions and safe 0.5 fraction
    const zeroRect = { x: 100, y: 200, width: 0, height: 0 };
    const layout = createUniformLayout({ name: "2x2", rows: 2, columns: 2, outerMargin: 40, cellGap: 8 });
    const zeroCell = rectForSpan(singleCellSpan(0, 0), layout, zeroRect);
    expect(zeroCell.width).toBeGreaterThanOrEqual(1);
    expect(zeroCell.height).toBeGreaterThanOrEqual(1);
    expect(normalizedFraction(150, "column", layout, zeroRect)).toBe(0.5);
    expect(normalizedFraction(250, "row", layout, zeroRect)).toBe(0.5);

    // Extreme margin > half container width
    const tiny = { x: 0, y: 0, width: 50, height: 50 };
    const tinyCell = rectForSpan(singleCellSpan(0, 0), layout, tiny);
    expect(tinyCell.width).toBeGreaterThanOrEqual(1);
    expect(tinyCell.height).toBeGreaterThanOrEqual(1);

    // Extreme cellGap > track width
    const hugeGap = createUniformLayout({ name: "HugeGap", rows: 2, columns: 2, outerMargin: 0, cellGap: 400 });
    const hugeGapCell = rectForSpan(singleCellSpan(0, 0), hugeGap, { x: 0, y: 0, width: 200, height: 200 });
    expect(hugeGapCell.width).toBe(1);
    expect(hugeGapCell.height).toBe(1);

    // Odd cellGap preserves exact pixel spacing even on negative coordinates
    const oddGap = createUniformLayout({ name: "OddGap", rows: 1, columns: 2, outerMargin: 0, cellGap: 7 });
    const leftNeg = rectForSpan(singleCellSpan(0, 0), oddGap, { x: -1000, y: 0, width: 1000, height: 800 });
    const rightNeg = rectForSpan(singleCellSpan(0, 1), oddGap, { x: -1000, y: 0, width: 1000, height: 800 });
    expect(rectMinX(rightNeg) - rectMaxX(leftNeg)).toBe(7);

    // normalizedMosaicRatio with zero-size bounds falls back to 0.5
    expect(
      normalizedMosaicRatio(50, {
        id: "s1",
        axis: "column",
        position: 0,
        bounds: { x: 0, y: 0, width: 0, height: 800 },
        ratio: 0.5,
        firstPercent: 50,
        secondPercent: 50,
      }),
    ).toBe(0.5);
    expect(
      normalizedMosaicRatio(50, {
        id: "s2",
        axis: "row",
        position: 0,
        bounds: { x: 0, y: 0, width: 800, height: 0 },
        ratio: 0.5,
        firstPercent: 50,
        secondPercent: 50,
      }),
    ).toBe(0.5);
  });

  it("handles resolveMosaicDividers on regular layouts, unionTarget, nearestTarget fallbacks, and mosaic shrink/move", () => {
    const screen = { x: 0, y: 0, width: 1000, height: 800 };
    const regular = defaultTwoByFourLayout();
    expect(resolveMosaicDividers(regular, screen)).toEqual([]);

    // Mosaic single-leaf layout
    const soloLeaf = leafNode("solo-1");
    const soloLayout = createMosaicLayout({ name: "Solo", root: soloLeaf, outerMargin: 0, cellGap: 0 });
    expect(getLayoutSummaryLabel(soloLayout)).toBe("1 tile");
    expect(resolveTiles(soloLayout, screen)).toHaveLength(1);
    expect(resolveMosaicDividers(soloLayout, screen)).toEqual([]);
    expect(movedTarget(mosaicTarget(["solo-1"]), "right", soloLayout, screen)).toEqual(mosaicTarget(["solo-1"]));
    expect(expandedTarget(mosaicTarget(["solo-1"]), "down", soloLayout, screen)).toEqual(mosaicTarget(["solo-1"]));
    expect(shrunkTarget(mosaicTarget(["solo-1"]), "left", soloLayout, screen)).toEqual(mosaicTarget(["solo-1"]));

    // Ultrawide Bento unionTarget includes middle hero tile when sweeping diagonally top-left -> bottom-right
    const bento = createMosaicLayout({ name: "Bento", root: ultrawideBento(), outerMargin: 0, cellGap: 8 });
    const tiles = resolveTiles(bento, screen);
    expect(tiles).toHaveLength(5);
    const leftTop = mosaicTarget([tiles[0]!.leafID!]);
    const rightBottom = mosaicTarget([tiles[4]!.leafID!]);
    const swept = unionTarget(leftTop, rightBottom, bento, screen);
    expect(swept.kind).toBe("mosaic");
    if (swept.kind === "mosaic") {
      expect(swept.leafIDs).toContain(tiles[2]!.leafID!); // center hero tile covered by bounding box
      expect(swept.leafIDs).toHaveLength(5);
    }

    // Shrinking a full-bento selection in all 4 directions drops outer edge tiles
    const fullBento = getFullGridTarget(bento);
    const shrinkL = shrunkTarget(fullBento, "left", bento, screen);
    const shrinkR = shrunkTarget(fullBento, "right", bento, screen);
    const shrinkU = shrunkTarget(fullBento, "up", bento, screen);
    const shrinkD = shrunkTarget(fullBento, "down", bento, screen);
    expect(snapTargetTileCount(shrinkL)).toBeLessThan(5);
    expect(snapTargetTileCount(shrinkR)).toBeLessThan(5);
    expect(snapTargetTileCount(shrinkU)).toBeLessThan(5);
    expect(snapTargetTileCount(shrinkD)).toBeLessThan(5);

    // Off-screen tiny window falls back to center hitTest in nearestSpan & nearestTarget
    const offscreen = { x: -500, y: -500, width: 10, height: 10 };
    expect(nearestSpan(offscreen, regular, screen)).toEqual(singleCellSpan(0, 0));
    expect(nearestTarget(offscreen, bento, screen)).toEqual(mosaicTarget([tiles[0]!.leafID!]));

    // rectForTarget with stale/missing leaf ID falls back to first leaf
    expect(rectForTarget(mosaicTarget(["non-existent-leaf"]), bento, screen)).toEqual(tiles[0]!.rect);
  });
});

describe("Pass 1: GridLayout, SplitNode, CellSpan & GridTile Edge Cases", () => {
  it("sanitizes NaN/Infinity/negative inputs in createGridLayout, createUniformLayout, sanitizedDividers, and moveDivider", () => {
    expect(equalDividers(0)).toEqual([]);
    expect(equalDividers(1)).toEqual([]);

    expect(
      sanitizedDividers([Number.NaN, Number.POSITIVE_INFINITY, -0.5, 0, 1, 1.5, 0.5, 0.501, 0.2], 0.08),
    ).toEqual([0.2, 0.5, 0.58]);

    const messy = createGridLayout({
      id: "",
      name: "Messy",
      columnDividers: [0.99, 0.01, 0.5, Number.NaN],
      rowDividers: [0.5],
      outerMargin: Number.NaN,
      cellGap: -20,
      minTrackFraction: 0.99,
    });
    expect(messy.id.length).toBeGreaterThan(10);
    expect(messy.outerMargin).toBe(8);
    expect(messy.cellGap).toBe(0);
    expect(messy.minTrackFraction).toBe(0.45);
    // With minTrackFraction = 0.45, only 1 interior divider fits
    expect(messy.columnDividers).toHaveLength(1);
    expect(messy.columnDividers[0]).toBeGreaterThanOrEqual(0.45);
    expect(messy.columnDividers[0]).toBeLessThanOrEqual(0.55);

    // createUniformLayout guards NaN/0/negative rows & columns and auto-reduces minTrackFraction for dense grids
    const fallback1x1 = createUniformLayout({
      name: "Fallback",
      rows: Number.NaN,
      columns: -3,
      minTrackFraction: Number.POSITIVE_INFINITY,
    });
    expect(getTileCount(fallback1x1)).toBe(1);
    expect(getColumnEdges(fallback1x1)).toEqual([0, 1]);
    expect(getRowEdges(fallback1x1)).toEqual([0, 1]);

    const dense = createUniformLayout({ name: "10x10", rows: 10, columns: 10 });
    expect(getTrackCountForAxis(dense, "column")).toBe(10);
    expect(getTrackCountForAxis(dense, "row")).toBe(10);
    expect(dense.minTrackFraction).toBeCloseTo(0.05, 6);

    // moveDivider rejects NaN/Infinity and invalid indices, and ignores non-finite snapStep
    const base = defaultTwoByFourLayout();
    expect(moveDivider(base, "column", 0, Number.NaN)).toBeNull();
    expect(moveDivider(base, "column", 0, Number.POSITIVE_INFINITY)).toBeNull();
    expect(moveDivider(base, "column", -1, 0.2)).toBeNull();
    const withInfSnap = moveDivider(base, "column", 0, 0.22, Number.POSITIVE_INFINITY);
    expect(withInfSnap?.value).toBeCloseTo(0.22, 6);
  });

  it("enforces minTrackFraction ceiling on addTrack, non-uniform add/remove, and regular/mosaic guards", () => {
    // High minTrackFraction prevents adding more tracks on both uniform and non-uniform axes
    const tightUniform = createGridLayout({
      name: "TightUniform",
      columnDividers: [0.5],
      rowDividers: [],
      minTrackFraction: 0.4,
    });
    expect(addTrack(tightUniform, "column")).toBeNull();

    const tightCustom = createGridLayout({
      name: "TightCustom",
      columnDividers: [0.35, 0.7],
      rowDividers: [],
      minTrackFraction: 0.25,
    });
    // Widest track is 0.35 < 2 * 0.25 = 0.50 -> refuses addTrack
    expect(addTrack(tightCustom, "column")).toBeNull();

    // removeDivider invalid indices and mosaic refusal
    expect(removeDivider(tightUniform, "column", -1)).toBeNull();
    expect(removeDivider(tightUniform, "column", 1)).toBeNull();
    expect(removeDivider(tightUniform, "row", 0)).toBeNull();

    const mosaic = createMosaicLayout({ name: "M", root: focusAndStack() });
    expect(addTrack(mosaic, "column")).toBeNull();
    expect(removeTrack(mosaic, "row")).toBeNull();
    expect(removeDivider(mosaic, "column", 0)).toBeNull();
    expect(moveDivider(mosaic, "column", 0, 0.5)).toBeNull();

    // Regular layout refuses mosaic operations
    expect(splitMosaicTile(tightUniform, "any", "column")).toBeNull();
    expect(removeMosaicTile(tightUniform, "any")).toBeNull();
    expect(moveMosaicDivider(tightUniform, "any", 0.5)).toBeNull();
    expect(moveMosaicDivider(mosaic, "missing-split", 0.5)).toBeNull();
    expect(moveMosaicDivider(mosaic, mosaic.mosaicRoot && isSplitNode(mosaic.mosaicRoot) ? mosaic.mosaicRoot.split.id : "", Number.NaN)).toBeNull();
  });

  it("validates SplitNode helpers, single-leaf removal refusal, NaN ratio sanitization, and tree equality", () => {
    const a = leafNode("A");
    const b = leafNode("B");
    const c = leafNode("C");
    const sub = splitNode("row", 0.5, b, c, "S2");
    const tree = splitNode("column", 0.6, a, sub, "S1");

    expect(isLeafNode(a)).toBe(true);
    expect(isSplitNode(tree)).toBe(true);
    expect(containsLeaf(tree, "C")).toBe(true);
    expect(containsLeaf(tree, "Z")).toBe(false);
    expect(containsSplit(tree, "S2")).toBe(true);
    expect(containsSplit(a, "S1")).toBe(false);

    expect(getLeafIDsUnderSplit(tree, "S2")).toEqual(new Set(["B", "C"]));
    expect(getLeafIDsUnderSplit(tree, "S1")).toEqual(new Set(["A", "B", "C"]));
    expect(getLeafIDsUnderSplit(tree, "MISSING").size).toBe(0);
    expect(getLeafIDsUnderSplit(a, "S1").size).toBe(0);

    // Single-leaf removal returns null; removing missing ID keeps tree unchanged
    expect(removingLeaf(a, "A")).toBeNull();
    expect(removingLeaf(a, "B")).toEqual(a);
    expect(removingLeaf(tree, "B")).toEqual(splitNode("column", 0.6, a, c, "S1"));
    expect(removingLeaf(tree, "A")).toEqual(sub);

    // splittingLeaf sanitizes NaN & clamps to [0.15, 0.85]
    const splitNan = splittingLeaf(a, "A", "column", Number.NaN, "NEW", "SN");
    expect(isSplitNode(splitNan) && splitNan.split.ratio).toBe(0.5);
    const splitClamped = splittingLeaf(a, "A", "row", 0.01, "NEW", "SN");
    expect(isSplitNode(splitClamped) && splitClamped.split.ratio).toBe(0.15);

    // updatingSplitRatio rejects NaN and clamps minRatio
    expect(updatingSplitRatio(tree, "S1", Number.NaN)).toEqual(tree);
    const updated = updatingSplitRatio(tree, "S1", 0.99, 0.2);
    expect(isSplitNode(updated) && updated.split.ratio).toBeCloseTo(0.8, 9);

    // equalizeSplitNode & splitNodesEqual
    const dash = dashboardOnePlusThree();
    const eqDash = equalizeSplitNode(dash);
    expect(isSplitNode(eqDash) && eqDash.split.ratio).toBeCloseTo(0.5, 9);
    expect(splitNodesEqual(tree, tree)).toBe(true);
    expect(splitNodesEqual(tree, null)).toBe(false);
    expect(splitNodesEqual(a, tree)).toBe(false);

    // sanitizeSplitNode repairs invalid axis & empty IDs
    const badAxis = {
      split: { id: "", axis: "diagonal" as "column", ratio: -5, first: leafNode(""), second: leafNode("") },
    } as SplitNode;
    const repaired = sanitizeSplitNode(badAxis);
    expect(isSplitNode(repaired)).toBe(true);
    if (isSplitNode(repaired)) {
      expect(repaired.split.axis).toBe("column");
      expect(repaired.split.ratio).toBe(0.05);
      expect(repaired.split.id.length).toBeGreaterThan(0);
    }

    // 1x1 regular -> single leaf mosaic
    const oneLeaf = splitNodeFromRegularGrid([], []);
    expect(isLeafNode(oneLeaf)).toBe(true);
    expect(getLeafCount(oneLeaf)).toBe(1);
  });

  it("covers CellSpan edge cases (inverted inputs, 0x0 grid clamp/expand, all directions) and GridTile helpers", () => {
    expect(createCellSpan(3, 1, 4, 2)).toEqual({ rowStart: 1, rowEnd: 3, colStart: 2, colEnd: 4 });
    const span = createCellSpan(0, 1, 1, 3);
    expect(cellSpanRowCount(span)).toBe(2);
    expect(cellSpanColumnCount(span)).toBe(3);
    expect(cellSpanCellCount(span)).toBe(6);
    expect(isSingleCellSpan(span)).toBe(false);
    expect(isSingleCellSpan(singleCellSpan(0, 0))).toBe(true);
    expect(cellSpanContains(span, 1, 2)).toBe(true);
    expect(cellSpanContains(span, 2, 2)).toBe(false);
    expect(cellSpansEqual(span, createCellSpan(0, 1, 1, 3))).toBe(true);

    // Zero-dimension grid clamping and expansion never yields colEnd < colStart or rowEnd < rowStart
    const clampedZero = clampCellSpan(createCellSpan(-2, 5, -1, 9), 0, 0);
    expect(clampedZero).toEqual(singleCellSpan(0, 0));
    for (const dir of ALL_GRID_DIRECTIONS) {
      const expanded = expandCellSpan(singleCellSpan(0, 0), dir, 0, 0);
      expect(expanded.rowStart).toBe(0);
      expect(expanded.rowEnd).toBe(0);
      expect(expanded.colStart).toBe(0);
      expect(expanded.colEnd).toBe(0);
    }

    // Shrink in all 4 directions
    const box = createCellSpan(0, 2, 0, 2);
    expect(shrinkCellSpan(box, "right")).toEqual(createCellSpan(0, 2, 1, 2));
    expect(shrinkCellSpan(box, "down")).toEqual(createCellSpan(1, 2, 0, 2));
    expect(shrinkCellSpan(box, "left")).toEqual(createCellSpan(0, 2, 0, 1));
    expect(shrinkCellSpan(box, "up")).toEqual(createCellSpan(0, 1, 0, 2));

    // GridTile helpers & cross-kind clamping
    const mt = mosaicTarget(["b", "a", "b"]);
    expect(mt).toEqual({ kind: "mosaic", leafIDs: ["a", "b"] });
    expect(isSingleTileTarget(mt)).toBe(false);
    expect(isSingleTileTarget(mosaicTarget(["a"]))).toBe(true);
    expect(snapTargetsEqual(mt, mosaicTarget(["a", "b"]))).toBe(true);
    expect(snapTargetsEqual(mt, regularTarget(singleCellSpan(0, 0)))).toBe(false);
    expect(snapTargetsEqual(null, mt)).toBe(false);

    const tile = {
      id: "r0c0",
      displayIndex: 1,
      rect: { x: 0, y: 0, width: 100, height: 100 },
      cellSpan: singleCellSpan(0, 0),
      leafID: null,
    };
    expect(tileSnapTarget(tile)).toEqual(regularTarget(singleCellSpan(0, 0)));
    expect(snapTargetContainsTile(regularTarget(singleCellSpan(0, 0)), tile)).toBe(true);
    expect(snapTargetContainsTile(mt, tile)).toBe(false);

    const regular = defaultTwoByFourLayout();
    const mosaic = createMosaicLayout({ name: "M", root: focusAndStack() });
    expect(clampTargetToLayout(regular, mt)).toEqual(regularTarget(singleCellSpan(0, 0)));
    expect(clampTargetToLayout(mosaic, regularTarget(singleCellSpan(0, 0)))).toEqual(
      mosaicTarget([getLeafIDs(mosaic.mosaicRoot!)[0]!]),
    );
    expect(clampSpanToLayout(regular, createCellSpan(-5, 99, -5, 99))).toEqual(
      createCellSpan(0, 1, 0, 3),
    );
    expect(getLayoutKind(regular)).toBe("regular");
    expect(getDividersForAxis(regular, "row")).toEqual([0.5]);
    expect(getColumnFractions(regular)).toEqual([0.25, 0.25, 0.25, 0.25]);
    expect(getRowFractions(regular)).toEqual([0.5, 0.5]);
    expect(layoutsEqual(regular, { ...regular, name: "Other" })).toBe(false);
    expect(layoutsEqual(regular, { ...regular, cellGap: 16 })).toBe(false);
  });
});

describe("Pass 1: ZoneHitTester & LinkedResizeCalculator Edge Cases", () => {
  it("handles zero-size containers, 1x1 grids, negative coordinates, and corner/T-junction auto-span", () => {
    const layout = createUniformLayout({ name: "2x4", rows: 2, columns: 4, outerMargin: 0, cellGap: 0 });
    expect(hitTestRegular({ x: 0, y: 0 }, layout, { x: 0, y: 0, width: 0, height: 100 })).toBeNull();
    expect(hitTestTarget({ x: 0, y: 0 }, layout, { x: 0, y: 0, width: 100, height: 0 })).toBeNull();

    // 1x1 regular & single-leaf mosaic
    const oneByOne = createUniformLayout({ name: "1x1", rows: 1, columns: 1, outerMargin: 0, cellGap: 0 });
    expect(hitTestRegular({ x: 50, y: 50 }, oneByOne, { x: 0, y: 0, width: 100, height: 100 }, 24)).toEqual(
      singleCellSpan(0, 0),
    );

    const soloMosaic = createMosaicLayout({ name: "Solo", root: leafNode("L1"), outerMargin: 0, cellGap: 0 });
    expect(hitTestTarget({ x: 50, y: 50 }, soloMosaic, { x: 0, y: 0, width: 100, height: 100 }, 24)).toEqual(
      mosaicTarget(["L1"]),
    );
    expect(hitTestTarget({ x: -10, y: 50 }, soloMosaic, { x: 0, y: 0, width: 100, height: 100 }, 24, false)).toBeNull();
    expect(hitTestTarget({ x: -10, y: 50 }, soloMosaic, { x: 0, y: 0, width: 100, height: 100 }, 24, true)).toEqual(
      mosaicTarget(["L1"]),
    );

    // Negative multi-monitor coordinates
    const negScreen = { x: -1600, y: -800, width: 1600, height: 800 };
    expect(hitTestRegular({ x: -800, y: -400 }, layout, negScreen, 24)).toEqual(
      createCellSpan(0, 1, 1, 2),
    );

    // Mosaic T-junction (Focus + Stack at x=620, y=400 hits both vertical & horizontal dividers -> all 3 tiles!)
    const focus = createMosaicLayout({ name: "Focus", root: focusAndStack(), outerMargin: 0, cellGap: 8 });
    const focusScreen = { x: 0, y: 0, width: 1000, height: 800 };
    const tJunction = hitTestTarget({ x: 620, y: 400 }, focus, focusScreen, 24);
    expect(tJunction?.kind).toBe("mosaic");
    if (tJunction?.kind === "mosaic") {
      expect(tJunction.leafIDs).toHaveLength(3);
    }

    // Large dividerSpanThreshold is capped by 35% of narrowest adjacent track so cell centers stay single-cell
    const narrowLayout = createUniformLayout({ name: "1x4", rows: 1, columns: 4, outerMargin: 0, cellGap: 0 });
    const smallScreen = { x: 0, y: 0, width: 200, height: 100 }; // 50px tracks -> max effective threshold 17.5px
    expect(hitTestRegular({ x: 25, y: 50 }, narrowLayout, smallScreen, 100)).toEqual(singleCellSpan(0, 0));
  });

  it("handles LinkedResizeCalculator left/top edges, pure moves, small jitter, 1x1, and mosaic corner resize", () => {
    const screen = { x: 0, y: 0, width: 1000, height: 1000 };
    const twoByTwo = createUniformLayout({ name: "2x2", rows: 2, columns: 2, outerMargin: 0, cellGap: 0 });
    const bottomRight = singleCellSpan(1, 1);
    const brInit = rectForSpan(bottomRight, twoByTwo, screen); // {x:500, y:500, w:500, h:500}

    // Left + top edge drag simultaneously (moving minX and minY while maxX/maxY fixed)
    const brGrown = { x: 400, y: 350, width: 600, height: 650 };
    const res = applyWindowResize(brInit, brGrown, bottomRight, twoByTwo, screen);
    expect(res).not.toBeNull();
    expect(didMoveAnyDivider(res!)).toBe(true);
    expect(res!.movedColumnDivider).toBe(0);
    expect(res!.movedRowDivider).toBe(0);
    expect(res!.updatedLayout.columnDividers[0]).toBeCloseTo(0.4, 6);
    expect(res!.updatedLayout.rowDividers[0]).toBeCloseTo(0.35, 6);

    // Pure window move (both minX and maxX shift) -> ignored!
    const pureMove = { x: 550, y: 500, width: 500, height: 500 };
    expect(applyWindowResize(brInit, pureMove, bottomRight, twoByTwo, screen)).toBeNull();

    // Jitter within edgeTolerance -> ignored!
    const jitter = { x: 499, y: 501, width: 501, height: 499 };
    expect(applyWindowResize(brInit, jitter, bottomRight, twoByTwo, screen, 2.0)).toBeNull();

    // 1x1 layout -> no interior dividers -> null
    const oneByOne = createUniformLayout({ name: "1x1", rows: 1, columns: 1, outerMargin: 0, cellGap: 0 });
    expect(
      applyWindowResize(
        { x: 0, y: 0, width: 1000, height: 1000 },
        { x: 0, y: 0, width: 800, height: 800 },
        singleCellSpan(0, 0),
        oneByOne,
        screen,
      ),
    ).toBeNull();

    // Mosaic corner resize on bottom-right tile of Focus + Stack (drags BOTH left edge & top edge)
    const focus = createMosaicLayout({ name: "Focus", root: focusAndStack(), outerMargin: 0, cellGap: 8 });
    const tiles = resolveTiles(focus, screen);
    const bottomRightTile = tiles[2]!;
    const brTileInit = bottomRightTile.rect;
    const brTileLive = {
      x: brTileInit.x - 50,
      y: brTileInit.y - 60,
      width: brTileInit.width + 50,
      height: brTileInit.height + 60,
    };
    const mosaicRes = applyTargetResize(
      brTileInit,
      brTileLive,
      mosaicTarget([bottomRightTile.leafID!]),
      focus,
      screen,
    );
    expect(mosaicRes).not.toBeNull();
    expect(didMoveAnyDivider(mosaicRes!)).toBe(true);
    expect(mosaicRes!.movedSplitIDs).toHaveLength(2);
    expect(targetAffectedByResize(mosaicTarget([tiles[0]!.leafID!]), mosaicRes!, focus)).toBe(true);
    expect(targetAffectedByResize(mosaicTarget([tiles[1]!.leafID!]), mosaicRes!, focus)).toBe(true);
    expect(targetAffectedByResize(mosaicTarget([tiles[0]!.leafID!]), mosaicRes!, twoByTwo)).toBe(false);
    expect(spanBordersDivider(singleCellSpan(0, 0), null, null)).toBe(false);
  });
});

describe("Pass 1: WindowFrameHistory, ShortcutCatalog, ModifierLabels, DisplayHelpers, SemanticVersion & UUID", () => {
  it("WindowFrameHistory enforces 20-step cap, 200-window LRU eviction, duplicate touch, clearWhere, and clearAll", () => {
    const history = new WindowFrameHistory<string>(20, 200);
    for (let i = 0; i < 25; i += 1) {
      history.record({ x: i * 10, y: 0, width: 400, height: 300 }, "w-cap");
    }
    let popped = 0;
    let earliestX = -1;
    while (history.canUndo("w-cap")) {
      const f = history.popLast("w-cap")!;
      earliestX = f.x;
      popped += 1;
    }
    expect(popped).toBe(20);
    expect(earliestX).toBe(50); // steps 0..4 evicted

    // LRU eviction with capacity 200: touch w0 via duplicate record so w1 becomes oldest
    const lru = new WindowFrameHistory<string>(2, 3);
    const fA = { x: 0, y: 0, width: 100, height: 100 };
    lru.record(fA, "w0");
    lru.record(fA, "w1");
    lru.record(fA, "w2");
    lru.record({ x: 0.5, y: 0.5, width: 100, height: 100 }, "w0"); // duplicate touches w0 -> MRU
    lru.record(fA, "w3"); // evicts w1!
    expect(lru.trackedWindowCount).toBe(3);
    expect(lru.canUndo("w0")).toBe(true);
    expect(lru.canUndo("w1")).toBe(false);
    expect(lru.canUndo("w2")).toBe(true);
    expect(lru.canUndo("w3")).toBe(true);

    lru.clear("w2");
    expect(lru.canUndo("w2")).toBe(false);
    lru.clearWhere((k) => k.startsWith("w"));
    expect(lru.trackedWindowCount).toBe(0);

    // Minimum constructor bounds (0 -> 1)
    const minHist = new WindowFrameHistory<string>(0, 0);
    expect(minHist.maxEntriesPerWindow).toBe(1);
    expect(minHist.maxTrackedWindows).toBe(1);
    minHist.record(fA, "a");
    minHist.clearAll();
    expect(minHist.trackedWindowCount).toBe(0);
  });

  it("ShortcutCatalog covers all 43 actions with zero default self-conflicts and full formatting/parsing", () => {
    expect(ALL_SHORTCUT_ACTIONS).toHaveLength(43);
    const defaults = defaultLinuxShortcuts();
    expect(findShortcutConflicts(defaults).size).toBe(0);

    for (const action of ALL_SHORTCUT_ACTIONS) {
      const meta = SHORTCUT_ACTION_METADATA[action];
      expect(meta.action).toBe(action);
      expect(meta.title.length).toBeGreaterThan(0);
      expect(meta.schemaKey).toMatch(/^[a-z-]+$/);
      expect(SHORTCUT_CATEGORY_LABELS[meta.category]).toBeTruthy();

      const binding = defaults[action];
      if (binding) {
        const gtk = toGtkAccelerator(binding);
        const reparsed = parseGtkAccelerator(gtk);
        expect(shortcutBindingsEqual(reparsed ?? undefined, binding)).toBe(true);
      }
    }

    expect(hasAnyModifier(createShortcutModifiers())).toBe(false);
    expect(hasAnyModifier(createShortcutModifiers({ shift: true }))).toBe(true);

    // Special key labels for KDE and human display
    expect(toKdeShortcut({ key: "bracketright", modifiers: createShortcutModifiers({ super: true }) })).toBe("Meta+]");
    expect(toKdeShortcut({ key: "bracketleft", modifiers: createShortcutModifiers({ alt: true }) })).toBe("Alt+[");
    expect(toKdeShortcut({ key: "space", modifiers: createShortcutModifiers({ control: true }) })).toBe("Ctrl+Space");
    expect(toKdeShortcut({ key: "Page_Up", modifiers: createShortcutModifiers({ shift: true }) })).toBe("Shift+PgUp");
    expect(toKdeShortcut({ key: "g", modifiers: createShortcutModifiers({ alt: true }) })).toBe("Alt+G");

    expect(formatShortcutDisplay({ key: "Return", modifiers: createShortcutModifiers({ super: true }) })).toBe("Super+Enter");
    expect(formatShortcutDisplay({ key: "Escape", modifiers: createShortcutModifiers() })).toBe("Esc");
    expect(formatShortcutDisplay({ key: "BackSpace", modifiers: createShortcutModifiers() })).toBe("Backspace");
    expect(formatShortcutDisplay({ key: "Page_Up", modifiers: createShortcutModifiers() })).toBe("PgUp");
    expect(formatShortcutDisplay({ key: "Page_Down", modifiers: createShortcutModifiers() })).toBe("PgDn");
    expect(formatShortcutDisplay({ key: "bracketleft", modifiers: createShortcutModifiers() })).toBe("[");
    expect(formatShortcutDisplay({ key: "bracketright", modifiers: createShortcutModifiers() })).toBe("]");
    expect(formatShortcutDisplay({ key: "space", modifiers: createShortcutModifiers() })).toBe("Space");

    // GTK accelerator aliases and invalid strings
    expect(parseGtkAccelerator("<Primary><Mod1><Mod4><Shift>k")).toEqual({
      key: "k",
      modifiers: { control: true, alt: true, shift: true, super: true },
    });
    expect(parseGtkAccelerator("")).toBeNull();
    expect(parseGtkAccelerator("<Control><Alt>")).toBeNull();

    // Canonical key & equality
    expect(
      canonicalShortcutKey({ key: "G", modifiers: createShortcutModifiers({ super: true, alt: true }) }),
    ).toBe("alt+super+g");
    expect(shortcutBindingsEqual(undefined, undefined)).toBe(true);
    expect(shortcutBindingsEqual(defaults.moveLeft, undefined)).toBe(false);
  });

  it("ModifierLabels & AppSettings cover all trigger/sweep combinations and lenient JSON decoding", () => {
    for (const trigger of ALL_DRAG_TRIGGERS) {
      expect(dragTriggerDisplayName(trigger).length).toBeGreaterThan(0);
    }
    for (const sweep of ALL_SWEEP_MODIFIERS) {
      expect(sweepModifierDisplayName(sweep).length).toBeGreaterThan(0);
    }

    // resolveSecondarySweepModifier resolves conflict when preferred === dragTrigger
    expect(resolveSecondarySweepModifier("shift", "automatic")).toEqual({ modifier: "alt", label: "Alt" });
    expect(resolveSecondarySweepModifier("alt", "automatic")).toEqual({ modifier: "shift", label: "Shift" });
    expect(resolveSecondarySweepModifier("alt", "alt")).toEqual({ modifier: "shift", label: "Shift" });
    expect(resolveSecondarySweepModifier("shift", "shift")).toEqual({ modifier: "alt", label: "Alt" });
    expect(resolveSecondarySweepModifier("shift", "control")).toEqual({ modifier: "control", label: "Ctrl" });
    expect(resolveSecondarySweepModifier("none", "super")).toEqual({ modifier: "super", label: "Super" });

    // Normalization of macOS & unknown strings
    expect(normalizeDragTrigger("COMMAND")).toBe("super");
    expect(normalizeDragTrigger("meta")).toBe("super");
    expect(normalizeDragTrigger("option")).toBe("alt");
    expect(normalizeDragTrigger("ctrl")).toBe("control");
    expect(normalizeDragTrigger("none")).toBe("none");
    expect(normalizeDragTrigger("unknown")).toBe("shift");
    expect(normalizeDragTrigger(42)).toBe("shift");

    expect(normalizeSweepModifier("option")).toBe("alt");
    expect(normalizeSweepModifier("ctrl")).toBe("control");
    expect(normalizeSweepModifier("command")).toBe("super");
    expect(normalizeSweepModifier("bogus")).toBe("automatic");
    expect(normalizeSweepModifier(null)).toBe("automatic");

    // createDefaultAppSettings sanitizes NaN threshold
    expect(createDefaultAppSettings({ dividerSpanThreshold: Number.NaN }).dividerSpanThreshold).toBe(24);
    expect(createDefaultAppSettings({ dividerSpanThreshold: -10 }).dividerSpanThreshold).toBe(0);

    // decodeAppSettings handles primitives, object shortcuts with macOS keys, GTK strings, and empty {}
    expect(decodeAppSettings(null)).toEqual(createDefaultAppSettings());
    const decodedObj = decodeAppSettings({
      dividerSpanThreshold: Number.NaN,
      excludedAppIdentifiers: ["  code  ", "", "   ", 123],
      shortcuts: {
        moveLeft: "<Super><Ctrl>Left",
        moveRight: { key: "Right", modifiers: { command: true, option: true } },
      },
    });
    expect(decodedObj.dividerSpanThreshold).toBe(24);
    expect(decodedObj.excludedAppIdentifiers).toEqual(["code"]);
    expect(decodedObj.shortcuts.moveLeft?.modifiers.control).toBe(true);
    expect(decodedObj.shortcuts.moveRight?.modifiers.super).toBe(true);
    expect(decodedObj.shortcuts.moveRight?.modifiers.alt).toBe(true);
    expect(decodedObj.shortcuts.moveUp).toBeUndefined();

    const emptyShortcuts = decodeAppSettings({ shortcuts: {} });
    expect(Object.keys(emptyShortcuts.shortcuts)).toHaveLength(0);
  });

  it("DisplayHelpers orders negative multi-monitor layouts, tie-breaks, wraps adjacency, and matches modifier states", () => {
    const displays: DisplayInfo[] = [
      {
        id: "D-right",
        name: "Monitor",
        isPrimary: false,
        frame: { x: 1920, y: 0, width: 1920, height: 1080 },
        workArea: { x: 1920, y: 0, width: 1920, height: 1080 },
      },
      {
        id: "D-left-bottom",
        name: "Monitor",
        isPrimary: false,
        frame: { x: -1920, y: 1080, width: 1920, height: 1080 },
        workArea: { x: -1920, y: 1080, width: 1920, height: 1080 },
      },
      {
        id: "D-left-top",
        name: "Monitor",
        isPrimary: false,
        frame: { x: -1920, y: 0, width: 1920, height: 1080 },
        workArea: { x: -1920, y: 0, width: 1920, height: 1080 },
      },
      {
        id: "D-center",
        name: "Primary",
        isPrimary: true,
        frame: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      },
    ];

    const sorted = orderedDisplays(displays);
    expect(sorted.map((d) => d.id)).toEqual(["D-left-top", "D-left-bottom", "D-center", "D-right"]);
    expect(primaryDisplay(displays)?.id).toBe("D-center");
    expect(primaryDisplay([])).toBeNull();
    expect(primaryDisplay([displays[0]!])?.id).toBe("D-right"); // fallback to first

    // Wrap-around adjacency
    expect(adjacentDisplay(displays, sorted[3]!, 1)?.id).toBe("D-left-top");
    expect(adjacentDisplay(displays, sorted[0]!, -1)?.id).toBe("D-right");
    expect(adjacentDisplay([sorted[0]!], sorted[0]!, 1)).toBeNull();
    expect(adjacentDisplay(displays, { ...sorted[0]!, id: "ghost" }, 1)).toBeNull();

    // disambiguatedDisplayName when display not in list
    expect(disambiguatedDisplayName({ ...displays[0]!, id: "ghost" }, displays)).toBe("Monitor");

    // displayContainingPoint & displayForWindowFrame (largest overlap wins, offscreen falls back to primary)
    expect(displayContainingPoint(displays, { x: -100, y: 100 })?.id).toBe("D-left-top");
    expect(displayContainingPoint(displays, { x: 9999, y: 9999 })).toBeNull();
    expect(
      displayForWindowFrame(displays, { x: -200, y: 100, width: 1000, height: 400 })?.id,
    ).toBe("D-center"); // 800px on center vs 200px on left-top
    expect(
      displayForWindowFrame(displays, { x: 9000, y: 9000, width: 400, height: 300 })?.id,
    ).toBe("D-center");
    expect(displayForWindowFrame([], { x: 0, y: 0, width: 100, height: 100 })).toBeNull();

    // Modifier helpers
    const mods = { super: true, shift: false, alt: true, control: false };
    expect(isTriggerModifierActive("none", { super: false, shift: false, alt: false, control: false })).toBe(true);
    expect(isTriggerModifierActive("super", mods)).toBe(true);
    expect(isTriggerModifierActive("shift", mods)).toBe(false);
    expect(isTriggerModifierActive("alt", mods)).toBe(true);
    expect(isTriggerModifierActive("control", mods)).toBe(false);
    expect(isModifierPressed("super", mods)).toBe(true);
    expect(isModifierPressed("control", mods)).toBe(false);
  });

  it("SemanticVersion parses/formats/compares edge cases and generateUUID produces valid uppercase v4 UUIDs", () => {
    expect(parseSemanticVersion("2")).toEqual({ major: 2, minor: 0, patch: 0 });
    expect(parseSemanticVersion("  V1.4.9+build.12  ")).toEqual({ major: 1, minor: 4, patch: 9 });
    expect(formatSemanticVersion({ major: 1, minor: 2, patch: 3 })).toBe("1.2.3");
    expect(compareSemanticVersions({ major: 1, minor: 2, patch: 3 }, { major: 1, minor: 2, patch: 3 })).toBe(0);
    expect(compareSemanticVersions({ major: 1, minor: 2, patch: 4 }, { major: 1, minor: 2, patch: 3 })).toBe(1);
    expect(compareSemanticVersions({ major: 1, minor: 3, patch: 0 }, { major: 1, minor: 2, patch: 9 })).toBe(1);
    expect(compareSemanticVersions({ major: 2, minor: 0, patch: 0 }, { major: 1, minor: 9, patch: 9 })).toBe(1);
    expect(parseSemanticVersion("v")).toBeNull();
    expect(parseSemanticVersion("-1.0.0")).toBeNull();
    expect(parseSemanticVersion("1..2")).toBeNull();
    expect(parseSemanticVersion("1.a.0")).toBeNull();

    const uuidRegex = /^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/;
    const seen = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const id = generateUUID();
      expect(id).toMatch(uuidRegex);
      seen.add(id);
    }
    expect(seen.size).toBe(50);
  });
});
