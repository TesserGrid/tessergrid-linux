import { describe, expect, it } from "vitest";
import {
  MAX_SPLIT_TREE_DEPTH,
  type SplitNode,
  applyTargetResize,
  convertLayoutToMosaic,
  createMosaicLayout,
  defaultTwoByFourLayout,
  equalizeLayout,
  expandedTarget,
  focusAndStack,
  generateUUID,
  getLayoutKind,
  getLeafCount,
  getLeafIDs,
  getTileCount,
  hitTestTarget,
  isMosaicLayout,
  leafNode,
  mosaicGeometry,
  mosaicTarget,
  moveMosaicDivider,
  movedTarget,
  rectForTarget,
  rectMaxX,
  rectMaxY,
  rectMinX,
  rectMinY,
  removeMosaicTile,
  resolveMosaicDividers,
  resolveTiles,
  sanitizeSplitNode,
  shrunkTarget,
  splitMosaicTile,
  splitNode,
  targetAffectedByResize,
} from "../src/index.js";

describe("Dynamic Mosaic Layouts", () => {
  it("Focus + Stack resolves 3 asymmetric tiles with exact margins and gaps", () => {
    const screen = { x: 0, y: 0, width: 1000, height: 800 };
    const layout = createMosaicLayout({
      name: "Focus + Stack",
      root: focusAndStack(),
      outerMargin: 0,
      cellGap: 8,
    });

    expect(isMosaicLayout(layout)).toBe(true);
    expect(getLayoutKind(layout)).toBe("mosaic");
    expect(getTileCount(layout)).toBe(3);

    const tiles = resolveTiles(layout, screen);
    expect(tiles).toHaveLength(3);
    expect(tiles[0]!.rect).toEqual({ x: 0, y: 0, width: 616, height: 800 });
    expect(tiles[1]!.rect).toEqual({ x: 624, y: 0, width: 376, height: 396 });
    expect(tiles[2]!.rect).toEqual({ x: 624, y: 404, width: 376, height: 396 });

    expect(rectMinX(tiles[1]!.rect) - rectMaxX(tiles[0]!.rect)).toBe(8);
    expect(rectMinY(tiles[2]!.rect) - rectMaxY(tiles[1]!.rect)).toBe(8);
  });

  it("splitting, removing, moving dividers, and equalizing mosaic trees", () => {
    const initialLeaf = generateUUID();
    let layout = createMosaicLayout({
      name: "Starter",
      root: leafNode(initialLeaf),
      outerMargin: 0,
      cellGap: 0,
    });

    expect(removeMosaicTile(layout, initialLeaf)).toBeNull();
    expect(getTileCount(layout)).toBe(1);

    layout = splitMosaicTile(layout, initialLeaf, "column")!;
    expect(getTileCount(layout)).toBe(2);

    const rightID = getLeafIDs(layout.mosaicRoot!)[1]!;
    layout = splitMosaicTile(layout, rightID, "row")!;
    expect(getTileCount(layout)).toBe(3);

    const screen = { x: 0, y: 0, width: 1000, height: 800 };
    const dividers = resolveMosaicDividers(layout, screen);
    expect(dividers).toHaveLength(2);
    layout = moveMosaicDivider(layout, dividers[0]!.id, 0.72, 0.05)!;

    const updatedDividers = resolveMosaicDividers(layout, screen);
    expect(updatedDividers[0]!.ratio).toBeCloseTo(0.70, 6);

    layout = equalizeLayout(layout);
    const equalized = resolveMosaicDividers(layout, screen);
    expect(equalized[0]!.ratio).toBeCloseTo(0.5, 6);

    layout = removeMosaicTile(layout, rightID)!;
    expect(getTileCount(layout)).toBe(2);
  });

  it("ZoneHitTester resolves single mosaic tiles and divider-proximity multi-tile spans", () => {
    const screen = { x: 0, y: 0, width: 1000, height: 800 };
    const layout = createMosaicLayout({
      name: "Focus + Stack",
      root: focusAndStack(),
      outerMargin: 0,
      cellGap: 8,
    });
    const tiles = resolveTiles(layout, screen);

    const leftHit = hitTestTarget({ x: 300, y: 400 }, layout, screen, 24);
    expect(leftHit).toEqual(mosaicTarget([tiles[0]!.leafID!]));

    const rightStackSpan = hitTestTarget({ x: 800, y: 400 }, layout, screen, 24);
    expect(rightStackSpan).toEqual(mosaicTarget([tiles[1]!.leafID!, tiles[2]!.leafID!]));
  });

  it("linked resize in mosaic mode updates only the touched split branch", () => {
    const screen = { x: 0, y: 0, width: 1000, height: 800 };
    const layout = createMosaicLayout({
      name: "Focus + Stack",
      root: focusAndStack(),
      outerMargin: 0,
      cellGap: 8,
    });
    const tiles = resolveTiles(layout, screen);
    const leftTarget = mosaicTarget([tiles[0]!.leafID!]);
    const topRightTarget = mosaicTarget([tiles[1]!.leafID!]);
    const bottomRightTarget = mosaicTarget([tiles[2]!.leafID!]);

    const initialTopRight = tiles[1]!.rect;
    const liveTopRight = {
      x: initialTopRight.x,
      y: initialTopRight.y,
      width: initialTopRight.width,
      height: initialTopRight.height + 80,
    };

    const result = applyTargetResize(
      initialTopRight,
      liveTopRight,
      topRightTarget,
      layout,
      screen,
    );
    expect(result).not.toBeNull();
    expect(result!.movedSplitIDs).toHaveLength(1);
    expect(targetAffectedByResize(bottomRightTarget, result!, layout)).toBe(true);
    expect(targetAffectedByResize(leftTarget, result!, layout)).toBe(false);

    const newBottomRight = rectForTarget(bottomRightTarget, result!.updatedLayout, screen);
    expect(rectMinY(newBottomRight) - rectMaxY(liveTopRight)).toBe(8);
  });

  it("spatial keyboard movement and expansion across asymmetric mosaic tiles", () => {
    const screen = { x: 0, y: 0, width: 1000, height: 800 };
    const layout = createMosaicLayout({
      name: "Focus + Stack",
      root: focusAndStack(),
      outerMargin: 0,
      cellGap: 8,
    });
    const tiles = resolveTiles(layout, screen);

    const topRight = mosaicTarget([tiles[1]!.leafID!]);
    const movedDown = movedTarget(topRight, "down", layout, screen);
    expect(movedDown).toEqual(mosaicTarget([tiles[2]!.leafID!]));

    const movedLeft = movedTarget(movedDown, "left", layout, screen);
    expect(movedLeft).toEqual(mosaicTarget([tiles[0]!.leafID!]));

    const expandedDown = expandedTarget(topRight, "down", layout, screen);
    expect(expandedDown).toEqual(mosaicTarget([tiles[1]!.leafID!, tiles[2]!.leafID!]));

    const shrunkUp = shrunkTarget(expandedDown, "up", layout, screen);
    expect(shrunkUp).toEqual(topRight);
  });

  it("converts regular grid to mosaic and sanitizes malformed split trees", () => {
    const regular = defaultTwoByFourLayout();
    const mosaic = convertLayoutToMosaic(regular);
    expect(isMosaicLayout(mosaic)).toBe(true);
    expect(getTileCount(mosaic)).toBe(8);

    const dupLeaf = generateUUID();
    const dupSplit = generateUUID();
    const malformed: SplitNode = splitNode(
      "column",
      Number.NaN,
      leafNode(dupLeaf),
      splitNode("row", 5.0, leafNode(dupLeaf), leafNode(dupLeaf), dupSplit),
      dupSplit,
    );
    const cleaned = sanitizeSplitNode(malformed);
    expect(new Set(getLeafIDs(cleaned)).size).toBe(3);

    let deep: SplitNode = leafNode();
    for (let i = 0; i < MAX_SPLIT_TREE_DEPTH + 5; i += 1) {
      deep = splitNode("column", 0.5, leafNode(), deep);
    }
    const capped = sanitizeSplitNode(deep);
    expect(getLeafCount(capped)).toBeLessThanOrEqual(MAX_SPLIT_TREE_DEPTH + 1);

    const screen = { x: 0, y: 0, width: 1200, height: 800 };
    const cleanedLayout = createMosaicLayout({ name: "Cleaned", root: cleaned });
    const singlePass = mosaicGeometry(cleanedLayout, screen);
    expect(singlePass.tiles).toEqual(resolveTiles(cleanedLayout, screen));
    expect(singlePass.dividers).toEqual(resolveMosaicDividers(cleanedLayout, screen));
  });
});
