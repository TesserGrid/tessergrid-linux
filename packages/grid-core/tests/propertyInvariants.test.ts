import { describe, expect, it } from "vitest";
import {
  ALL_GRID_DIRECTIONS,
  type GridLayout,
  MAX_SPLIT_TREE_DEPTH,
  type Rect,
  type SnapTarget,
  type SplitNode,
  type TrackAxis,
  applyTargetResize,
  convertLayoutToMosaic,
  createCellSpan,
  createGridLayout,
  createMosaicLayout,
  createUniformLayout,
  createWorkspaceState,
  equalizeLayout,
  expandedTarget,
  exportLayoutsJson,
  getColumnCount,
  getColumnFractions,
  getLeafCount,
  getLeafIDs,
  getLeafIDsUnderSplit,
  getRowCount,
  getRowFractions,
  getTileCount,
  hitTestTarget,
  importLayoutsJson,
  isLeafNode,
  isMosaicLayout,
  layoutsEqual,
  leafNode,
  mosaicGeometry,
  mosaicTarget,
  moveDivider,
  moveMosaicDivider,
  movedTarget,
  nearestTarget,
  parseWorkspaceStateJson,
  rectForTarget,
  rectIntersection,
  rectMaxX,
  rectMaxY,
  rectMinX,
  rectMinY,
  regularTarget,
  resolveMosaicDividers,
  resolveTiles,
  roundCoord,
  sanitizeSplitNode,
  serializeWorkspaceStateJson,
  shrunkTarget,
  singleCellSpan,
  snapTargetTileCount,
  splitMosaicTile,
  splitNode,
  starterPresets,
  targetAffectedByResize,
  unionTarget,
} from "../src/index.js";

/** Deterministic Mulberry32 PRNG for reproducible property/fuzz testing. */
function createRng(seed: number) {
  let state = seed >>> 0;
  return {
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(min: number, maxInclusive: number): number {
      return min + Math.floor(this.next() * (maxInclusive - min + 1));
    },
    float(min: number, max: number): number {
      return min + this.next() * (max - min);
    },
    pick<T>(items: readonly T[]): T {
      return items[this.int(0, items.length - 1)]!;
    },
    bool(prob = 0.5): boolean {
      return this.next() < prob;
    },
  };
}

type Rng = ReturnType<typeof createRng>;

function randomContainer(rng: Rng): Rect {
  const x = rng.int(-3840, 3840);
  const y = rng.int(-2160, 2160);
  const width = rng.int(800, 5120);
  const height = rng.int(600, 2160);
  return { x, y, width, height };
}

function randomRegularLayout(rng: Rng, index: number): GridLayout {
  const rows = rng.int(1, 5);
  const cols = rng.int(1, 5);
  const outerMargin = rng.int(0, 24);
  const cellGap = rng.int(0, 16);

  if (rng.bool(0.5)) {
    return createUniformLayout({
      name: `RegUniform-${index}`,
      rows,
      columns: cols,
      outerMargin,
      cellGap,
    });
  }

  const minTrack = 0.1;
  const rawCols: number[] = [];
  const rawRows: number[] = [];
  for (let i = 0; i < cols - 1; i += 1) rawCols.push(rng.float(0.05, 0.95));
  for (let i = 0; i < rows - 1; i += 1) rawRows.push(rng.float(0.05, 0.95));

  return createGridLayout({
    name: `RegCustom-${index}`,
    columnDividers: rawCols,
    rowDividers: rawRows,
    outerMargin,
    cellGap,
    minTrackFraction: minTrack,
  });
}

function randomMosaicLayout(rng: Rng, index: number, maxSplits = 8): GridLayout {
  let layout = createMosaicLayout({
    name: `Mosaic-${index}`,
    root: leafNode(`leaf-${index}-0`),
    outerMargin: rng.int(0, 20),
    cellGap: rng.int(0, 12),
    minTrackFraction: 0.12,
  });

  const targetSplits = rng.int(0, maxSplits);
  for (let s = 0; s < targetSplits; s += 1) {
    const leaves = getLeafIDs(layout.mosaicRoot!);
    const chosen = rng.pick(leaves);
    const axis: TrackAxis = rng.bool() ? "column" : "row";
    const ratio = rng.float(0.25, 0.75);
    const next = splitMosaicTile(layout, chosen, axis, ratio);
    if (next) layout = next;
  }
  return layout;
}

function usableBounds(layout: GridLayout, container: Rect): Rect {
  const m = layout.outerMargin;
  return {
    x: roundCoord(container.x + m),
    y: roundCoord(container.y + m),
    width: Math.max(1, roundCoord(container.width - 2 * m)),
    height: Math.max(1, roundCoord(container.height - 2 * m)),
  };
}

function assertTilingInvariants(layout: GridLayout, container: Rect): void {
  const { tiles, dividers } = mosaicGeometry(layout, container);
  const usable = usableBounds(layout, container);

  expect(tiles.length).toBe(getTileCount(layout));
  expect(tiles).toEqual(resolveTiles(layout, container));
  expect(dividers).toEqual(resolveMosaicDividers(layout, container));

  for (let i = 0; i < tiles.length; i += 1) {
    const t = tiles[i]!;
    expect(t.displayIndex).toBe(i + 1);
    expect(t.rect.width).toBeGreaterThan(0);
    expect(t.rect.height).toBeGreaterThan(0);
    expect(rectMinX(t.rect)).toBeGreaterThanOrEqual(rectMinX(usable));
    expect(rectMaxX(t.rect)).toBeLessThanOrEqual(rectMaxX(usable));
    expect(rectMinY(t.rect)).toBeGreaterThanOrEqual(rectMinY(usable));
    expect(rectMaxY(t.rect)).toBeLessThanOrEqual(rectMaxY(usable));

    for (let j = i + 1; j < tiles.length; j += 1) {
      expect(rectIntersection(t.rect, tiles[j]!.rect)).toBeNull();
    }
  }
}

function assertValidRegularDividers(layout: GridLayout): void {
  for (const axis of ["column", "row"] as const) {
    const divs = axis === "column" ? layout.columnDividers : layout.rowDividers;
    let prev = 0;
    for (const d of divs) {
      expect(Number.isFinite(d)).toBe(true);
      expect(d).toBeGreaterThan(prev);
      expect(d - prev).toBeGreaterThanOrEqual(layout.minTrackFraction - 1e-9);
      prev = d;
    }
    expect(1.0 - prev).toBeGreaterThanOrEqual(layout.minTrackFraction - 1e-9);

    const fracs = axis === "column" ? getColumnFractions(layout) : getRowFractions(layout);
    const sum = fracs.reduce((acc, v) => acc + v, 0);
    expect(sum).toBeCloseTo(1.0, 9);
  }
}

function assertValidSplitTree(
  node: SplitNode,
  minRatio: number,
  maxDepth = MAX_SPLIT_TREE_DEPTH,
): { depth: number; leafIDs: string[]; splitIDs: string[] } {
  const leafIDs: string[] = [];
  const splitIDs: string[] = [];

  function walk(cur: SplitNode, depth: number): number {
    if (isLeafNode(cur)) {
      expect(cur.leaf.id.length).toBeGreaterThan(0);
      leafIDs.push(cur.leaf.id);
      return depth;
    }
    expect(depth).toBeLessThan(maxDepth);
    expect(cur.split.id.length).toBeGreaterThan(0);
    expect(cur.split.axis === "column" || cur.split.axis === "row").toBe(true);
    expect(Number.isFinite(cur.split.ratio)).toBe(true);
    expect(cur.split.ratio).toBeGreaterThanOrEqual(minRatio - 1e-9);
    expect(cur.split.ratio).toBeLessThanOrEqual(1 - minRatio + 1e-9);
    splitIDs.push(cur.split.id);
    return Math.max(walk(cur.split.first, depth + 1), walk(cur.split.second, depth + 1));
  }

  const depth = walk(node, 0);
  expect(new Set(leafIDs).size).toBe(leafIDs.length);
  expect(new Set(splitIDs).size).toBe(splitIDs.length);
  return { depth, leafIDs, splitIDs };
}

describe("Pass 3: Adversarial & Property-Style Geometric/Tree Invariants", () => {
  it("invariant 1: all resolved tiles stay strictly inside usable bounds with positive size and zero pairwise overlap across 240 generated regular & mosaic layouts", () => {
    const rng = createRng(0x5eed1001);

    for (let i = 0; i < 120; i += 1) {
      const container = randomContainer(rng);
      const regular = randomRegularLayout(rng, i);
      assertTilingInvariants(regular, container);
    }

    for (let i = 0; i < 120; i += 1) {
      const container = randomContainer(rng);
      const mosaic = randomMosaicLayout(rng, i, 7);
      assertTilingInvariants(mosaic, container);
    }
  });

  it("invariant 2: nearestTarget(rectForTarget(t)) round-trips cleanly for every tile and multi-tile span across 160 regular & mosaic layouts", () => {
    const rng = createRng(0x5eed2002);

    // 80 regular layouts: every single cell + 5 random multi-cell spans each
    for (let i = 0; i < 80; i += 1) {
      const container = randomContainer(rng);
      const layout = randomRegularLayout(rng, i);
      const rows = getRowCount(layout);
      const cols = getColumnCount(layout);

      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const target = regularTarget(singleCellSpan(r, c));
          const frame = rectForTarget(target, layout, container);
          expect(nearestTarget(frame, layout, container)).toEqual(target);
        }
      }

      for (let s = 0; s < 5; s += 1) {
        const span = createCellSpan(
          rng.int(0, rows - 1),
          rng.int(0, rows - 1),
          rng.int(0, cols - 1),
          rng.int(0, cols - 1),
        );
        const target = regularTarget(span);
        const frame = rectForTarget(target, layout, container);
        expect(nearestTarget(frame, layout, container)).toEqual(target);
      }
    }

    // 80 mosaic layouts: every single leaf & every split subtree span round-trips identically,
    // and every arbitrary unionTarget(a, b) is fully preserved in nearestTarget(rectForTarget(...))
    for (let i = 0; i < 80; i += 1) {
      const container = randomContainer(rng);
      const layout = randomMosaicLayout(rng, i, 6);
      const tiles = resolveTiles(layout, container);
      const dividers = resolveMosaicDividers(layout, container);

      for (const tile of tiles) {
        const target = mosaicTarget([tile.leafID!]);
        const frame = rectForTarget(target, layout, container);
        expect(nearestTarget(frame, layout, container)).toEqual(target);
      }

      for (const div of dividers) {
        const subtreeTarget = mosaicTarget(getLeafIDsUnderSplit(layout.mosaicRoot!, div.id));
        const frame = rectForTarget(subtreeTarget, layout, container);
        expect(nearestTarget(frame, layout, container)).toEqual(subtreeTarget);
      }

      if (tiles.length >= 2) {
        for (let s = 0; s < 4; s += 1) {
          const a = mosaicTarget([rng.pick(tiles).leafID!]);
          const b = mosaicTarget([rng.pick(tiles).leafID!]);
          const combined = unionTarget(a, b, layout, container);
          const frame = rectForTarget(combined, layout, container);
          const roundTripped = nearestTarget(frame, layout, container);
          expect(roundTripped.kind).toBe("mosaic");
          if (combined.kind === "mosaic" && roundTripped.kind === "mosaic") {
            for (const id of combined.leafIDs) {
              expect(roundTripped.leafIDs).toContain(id);
            }
          }
        }
      }
    }
  });

  it("invariant 3: divider dragging & nudging preserves ascending order, minTrackFraction, and mosaic tree integrity across 200 layouts", () => {
    const rng = createRng(0x5eed3003);

    // 100 regular layouts x 15 random moves (including out-of-range, snapped, and NaN/Infinity)
    for (let i = 0; i < 100; i += 1) {
      let layout = randomRegularLayout(rng, i);
      for (let step = 0; step < 15; step += 1) {
        const axis: TrackAxis = rng.bool() ? "column" : "row";
        const divs = axis === "column" ? layout.columnDividers : layout.rowDividers;
        if (divs.length === 0) continue;
        const idx = rng.int(0, divs.length - 1);
        const proposed = rng.bool(0.1)
          ? rng.pick([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])
          : rng.float(-0.5, 1.5);
        const snap = rng.bool(0.3) ? 0.05 : undefined;
        const moved = moveDivider(layout, axis, idx, proposed, snap);
        if (Number.isFinite(proposed)) {
          expect(moved).not.toBeNull();
          layout = moved!.layout;
        } else {
          expect(moved).toBeNull();
        }
        assertValidRegularDividers(layout);
      }
    }

    // 100 mosaic layouts x 15 random split ratio moves
    for (let i = 0; i < 100; i += 1) {
      let layout = randomMosaicLayout(rng, i, 7);
      const originalLeaves = getLeafIDs(layout.mosaicRoot!);
      const screen = { x: 0, y: 0, width: 1600, height: 900 };
      const minBound = Math.min(Math.max(Math.max(layout.minTrackFraction, 0.1), 0.05), 0.45);

      for (let step = 0; step < 15; step += 1) {
        const divs = resolveMosaicDividers(layout, screen);
        if (divs.length === 0) break;
        const picked = rng.pick(divs);
        const proposed = rng.bool(0.1)
          ? rng.pick([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])
          : rng.float(-0.5, 1.5);
        const snap = rng.bool(0.3) ? 0.05 : undefined;
        const next = moveMosaicDivider(layout, picked.id, proposed, snap);
        if (Number.isFinite(proposed)) {
          expect(next).not.toBeNull();
          layout = next!;
        } else {
          expect(next).toBeNull();
        }
        expect(getLeafIDs(layout.mosaicRoot!)).toEqual(originalLeaves);
        assertValidSplitTree(layout.mosaicRoot!, Math.min(minBound, 0.05));
      }
    }
  });

  it("invariant 4: linked resize never produces invalid dividers or out-of-bounds neighbor rects across 160 regular & mosaic layouts", () => {
    const rng = createRng(0x5eed4004);

    // 80 regular layouts
    for (let i = 0; i < 80; i += 1) {
      const container = randomContainer(rng);
      const layout = randomRegularLayout(rng, i);
      const rows = getRowCount(layout);
      const cols = getColumnCount(layout);
      const span = createCellSpan(
        rng.int(0, rows - 1),
        rng.int(0, rows - 1),
        rng.int(0, cols - 1),
        rng.int(0, cols - 1),
      );
      const target = regularTarget(span);
      const initRect = rectForTarget(target, layout, container);

      const dx = rng.pick([-3000, -250, -40, 0, 40, 250, 3000]);
      const dy = rng.pick([-3000, -200, -30, 0, 30, 200, 3000]);
      const dragRight = rng.bool();
      const dragBottom = rng.bool();
      const liveRect: Rect = {
        x: dragRight ? initRect.x : initRect.x + dx,
        y: dragBottom ? initRect.y : initRect.y + dy,
        width: Math.max(10, dragRight ? initRect.width + dx : initRect.width - dx),
        height: Math.max(10, dragBottom ? initRect.height + dy : initRect.height - dy),
      };

      const result = applyTargetResize(initRect, liveRect, target, layout, container);
      if (result) {
        assertValidRegularDividers(result.updatedLayout);
        assertTilingInvariants(result.updatedLayout, container);
      }
    }

    // 80 mosaic layouts
    for (let i = 0; i < 80; i += 1) {
      const container = randomContainer(rng);
      const layout = randomMosaicLayout(rng, i, 6);
      const tiles = resolveTiles(layout, container);
      const picked = rng.pick(tiles);
      const target = mosaicTarget([picked.leafID!]);
      const initRect = picked.rect;

      const dx = rng.pick([-2500, -180, -35, 0, 35, 180, 2500]);
      const dy = rng.pick([-2500, -150, -35, 0, 35, 150, 2500]);
      const dragRight = rng.bool();
      const dragBottom = rng.bool();
      const liveRect: Rect = {
        x: dragRight ? initRect.x : initRect.x + dx,
        y: dragBottom ? initRect.y : initRect.y + dy,
        width: Math.max(10, dragRight ? initRect.width + dx : initRect.width - dx),
        height: Math.max(10, dragBottom ? initRect.height + dy : initRect.height - dy),
      };

      const result = applyTargetResize(initRect, liveRect, target, layout, container);
      if (result) {
        assertValidSplitTree(result.updatedLayout.mosaicRoot!, 0.05);
        assertTilingInvariants(result.updatedLayout, container);
        // Every affected neighbor resolves strictly inside usable bounds
        const usable = usableBounds(result.updatedLayout, container);
        for (const tile of tiles) {
          const neighborTarget = mosaicTarget([tile.leafID!]);
          if (targetAffectedByResize(neighborTarget, result, layout)) {
            const nr = rectForTarget(neighborTarget, result.updatedLayout, container);
            expect(nr.width).toBeGreaterThan(0);
            expect(nr.height).toBeGreaterThan(0);
            expect(rectMinX(nr)).toBeGreaterThanOrEqual(rectMinX(usable));
            expect(rectMaxX(nr)).toBeLessThanOrEqual(rectMaxX(usable));
            expect(rectMinY(nr)).toBeGreaterThanOrEqual(rectMinY(usable));
            expect(rectMaxY(nr)).toBeLessThanOrEqual(rectMaxY(usable));
          }
        }
      }
    }
  });

  it("invariant 5: every starter preset round-trips cleanly through export -> import -> convertToMosaic -> equalize -> serialize -> parse", () => {
    const presets = starterPresets();
    expect(presets.length).toBe(7);

    const containers: Rect[] = [
      { x: 0, y: 0, width: 2560, height: 1440 },
      { x: -1920, y: -1080, width: 1920, height: 1080 },
      { x: 1920, y: 32, width: 3440, height: 1408 },
    ];

    for (const preset of presets) {
      const exported = exportLayoutsJson([preset]);
      const [imported] = importLayoutsJson(exported);
      expect(imported).toBeDefined();
      expect(layoutsEqual(imported!, preset)).toBe(true);

      const mosaic = convertLayoutToMosaic(imported!);
      expect(isMosaicLayout(mosaic)).toBe(true);
      expect(getTileCount(mosaic)).toBe(getTileCount(preset));

      const equalized = equalizeLayout(mosaic);
      expect(getTileCount(equalized)).toBe(getTileCount(preset));

      const state = createWorkspaceState({ layouts: [equalized], defaultLayoutID: equalized.id });
      const parsed = parseWorkspaceStateJson(serializeWorkspaceStateJson(state));
      expect(parsed.layouts).toHaveLength(1);
      expect(layoutsEqual(parsed.layouts[0]!, equalized)).toBe(true);

      for (const container of containers) {
        assertTilingInvariants(preset, container);
        assertTilingInvariants(mosaic, container);
        assertTilingInvariants(equalized, container);
        assertTilingInvariants(parsed.layouts[0]!, container);
      }
    }
  });

  it("adversarial fuzz: sanitizeSplitNode, hitTestTarget, and directional target navigation never violate bounds or throw", () => {
    const rng = createRng(0x5eed6006);

    // 100 adversarial malformed split trees
    for (let i = 0; i < 100; i += 1) {
      const buildMalformed = (depth: number): SplitNode => {
        if (depth >= 18 || (depth > 0 && rng.bool(0.35))) {
          return leafNode(rng.pick(["", "dup-leaf", `leaf-${depth}`]));
        }
        const ratio = rng.pick([Number.NaN, Number.POSITIVE_INFINITY, -2, 0, 0.5, 1, 9]);
        const axis = rng.pick<TrackAxis>(["column", "row", "invalid" as TrackAxis]);
        return splitNode(
          axis,
          ratio,
          buildMalformed(depth + 1),
          buildMalformed(depth + 1),
          rng.pick(["", "dup-split", `split-${depth}`]),
        );
      };

      const sanitized = sanitizeSplitNode(buildMalformed(0));
      const info = assertValidSplitTree(sanitized, 0.05, MAX_SPLIT_TREE_DEPTH);
      expect(info.depth).toBeLessThanOrEqual(MAX_SPLIT_TREE_DEPTH);
      expect(getLeafCount(sanitized)).toBe(info.leafIDs.length);
    }

    // 60 generated layouts: hitTestTarget + random move/expand/shrink walks
    for (let i = 0; i < 60; i += 1) {
      const container = randomContainer(rng);
      const layout = i % 2 === 0 ? randomRegularLayout(rng, i) : randomMosaicLayout(rng, i, 6);
      const usable = usableBounds(layout, container);

      // Clamped hit-testing from arbitrary interior and exterior points always succeeds & stays in bounds
      for (let p = 0; p < 10; p += 1) {
        const pt = {
          x: rng.float(container.x - 200, container.x + container.width + 200),
          y: rng.float(container.y - 200, container.y + container.height + 200),
        };
        const hit = hitTestTarget(pt, layout, container, rng.pick([0, 12, 24]), true);
        expect(hit).not.toBeNull();
        const r = rectForTarget(hit!, layout, container);
        expect(r.width).toBeGreaterThan(0);
        expect(r.height).toBeGreaterThan(0);
        expect(rectMinX(r)).toBeGreaterThanOrEqual(rectMinX(usable));
        expect(rectMaxX(r)).toBeLessThanOrEqual(rectMaxX(usable));
        expect(rectMinY(r)).toBeGreaterThanOrEqual(rectMinY(usable));
        expect(rectMaxY(r)).toBeLessThanOrEqual(rectMaxY(usable));
      }

      // Directional navigation invariants
      const tiles = resolveTiles(layout, container);
      let cur: SnapTarget =
        tiles[0]!.leafID !== null
          ? mosaicTarget([tiles[0]!.leafID])
          : regularTarget(tiles[0]!.cellSpan!);

      for (let step = 0; step < 12; step += 1) {
        const dir = rng.pick(ALL_GRID_DIRECTIONS);
        const op = rng.int(0, 2);
        if (op === 0) {
          cur = movedTarget(cur, dir, layout, container);
          expect(snapTargetTileCount(cur)).toBeGreaterThanOrEqual(1);
        } else if (op === 1) {
          const prevCount = snapTargetTileCount(cur);
          cur = expandedTarget(cur, dir, layout, container);
          expect(snapTargetTileCount(cur)).toBeGreaterThanOrEqual(prevCount);
        } else {
          const prevCount = snapTargetTileCount(cur);
          cur = shrunkTarget(cur, dir, layout, container);
          expect(snapTargetTileCount(cur)).toBeGreaterThanOrEqual(1);
          expect(snapTargetTileCount(cur)).toBeLessThanOrEqual(prevCount);
        }
      }
    }
  });
});
