import { describe, expect, it } from "vitest";
import {
  applyWindowResize,
  cellRects,
  createCellSpan,
  createUniformLayout,
  defaultTwoByFourLayout,
  hitTestRegular,
  nearestSpan,
  rectForSpan,
  rectMaxX,
  rectMinX,
  singleCellSpan,
  spanBordersDivider,
} from "../src/index.js";

describe("Geometry, Hit-Testing & LinkedResizeCalculator", () => {
  it("tiles exactly with zero margin/gap and aligns multi-cell spans with gaps", () => {
    const screen = { x: 0, y: 40, width: 1600, height: 1000 };
    const tight = createUniformLayout({
      name: "Tight",
      rows: 2,
      columns: 4,
      outerMargin: 0,
      cellGap: 0,
    });
    const cells = cellRects(tight, screen);
    expect(cells).toHaveLength(2);
    expect(cells[0]).toHaveLength(4);
    expect(cells[0]![0]).toEqual({ x: 0, y: 40, width: 400, height: 500 });
    expect(cells[1]![3]).toEqual({ x: 1200, y: 540, width: 400, height: 500 });

    const spaced = createUniformLayout({
      name: "Spaced",
      rows: 2,
      columns: 4,
      outerMargin: 10,
      cellGap: 8,
    });
    const col0 = rectForSpan(singleCellSpan(0, 0), spaced, screen);
    const col1 = rectForSpan(singleCellSpan(0, 1), spaced, screen);
    const col2 = rectForSpan(singleCellSpan(0, 2), spaced, screen);
    const spanned01 = rectForSpan(createCellSpan(0, 0, 0, 1), spaced, screen);

    expect(rectMinX(col0)).toBe(screen.x + 10);
    expect(rectMinX(col1) - rectMaxX(col0)).toBe(8);
    expect(rectMinX(spanned01)).toBe(rectMinX(col0));
    expect(rectMaxX(spanned01)).toBe(rectMaxX(col1));
    expect(rectMinX(col2) - rectMaxX(spanned01)).toBe(8);
  });

  it("nearestSpan identifies single and multi-cell windows", () => {
    const screen = { x: 0, y: 0, width: 1600, height: 800 };
    const layout = defaultTwoByFourLayout();
    const targetSpan = createCellSpan(0, 1, 1, 2);
    const windowFrame = rectForSpan(targetSpan, layout, screen);
    expect(nearestSpan(windowFrame, layout, screen)).toEqual(targetSpan);

    const smallWindow = { x: 1350, y: 550, width: 100, height: 100 };
    expect(nearestSpan(smallWindow, layout, screen)).toEqual(singleCellSpan(1, 3));
  });

  it("hitTestRegular resolves single cells, dividers, 4-way intersections, and clamping", () => {
    const screen = { x: 0, y: 0, width: 1600, height: 800 };
    const layout = createUniformLayout({
      name: "2x4",
      rows: 2,
      columns: 4,
      outerMargin: 0,
      cellGap: 0,
    });

    expect(hitTestRegular({ x: 200, y: 200 }, layout, screen, 24)).toEqual(
      singleCellSpan(0, 0),
    );
    expect(hitTestRegular({ x: 405, y: 200 }, layout, screen, 24)).toEqual(
      createCellSpan(0, 0, 0, 1),
    );
    expect(hitTestRegular({ x: 1000, y: 392 }, layout, screen, 24)).toEqual(
      createCellSpan(0, 1, 2, 2),
    );
    expect(hitTestRegular({ x: 800, y: 400 }, layout, screen, 24)).toEqual(
      createCellSpan(0, 1, 1, 2),
    );
    expect(hitTestRegular({ x: 800, y: 400 }, layout, screen, 0)).toEqual(
      singleCellSpan(1, 2),
    );
    expect(hitTestRegular({ x: -50, y: 100 }, layout, screen)).toBeNull();
    expect(hitTestRegular({ x: -50, y: 100 }, layout, screen, 0, true)).toEqual(
      singleCellSpan(0, 0),
    );
  });

  it("LinkedResizeCalculator moves single and corner dividers and ignores outer edges", () => {
    const screen = { x: 0, y: 0, width: 1600, height: 800 };
    const layout = createUniformLayout({
      name: "2x4",
      rows: 2,
      columns: 4,
      outerMargin: 0,
      cellGap: 8,
    });

    const leftSpan = createCellSpan(0, 0, 0, 1);
    const rightSpan = createCellSpan(0, 0, 2, 3);
    const initialLeft = rectForSpan(leftSpan, layout, screen);
    const resizedLeft = { ...initialLeft, width: initialLeft.width + 160 };

    const result = applyWindowResize(initialLeft, resizedLeft, leftSpan, layout, screen);
    expect(result).not.toBeNull();
    expect(result!.movedColumnDivider).toBe(1);
    expect(result!.movedRowDivider).toBeNull();
    expect(result!.updatedLayout.columnDividers[1]).toBeCloseTo(0.60, 6);

    const updatedRight = rectForSpan(rightSpan, result!.updatedLayout, screen);
    expect(rectMinX(updatedRight) - rectMaxX(resizedLeft)).toBe(8);

    // Corner resize
    const square = { x: 0, y: 0, width: 1000, height: 1000 };
    const twoByTwo = createUniformLayout({
      name: "2x2",
      rows: 2,
      columns: 2,
      outerMargin: 0,
      cellGap: 0,
    });
    const topLeft = singleCellSpan(0, 0);
    const cornerResult = applyWindowResize(
      rectForSpan(topLeft, twoByTwo, square),
      { x: 0, y: 0, width: 650, height: 400 },
      topLeft,
      twoByTwo,
      square,
    );
    expect(cornerResult?.movedColumnDivider).toBe(0);
    expect(cornerResult?.movedRowDivider).toBe(0);
    expect(cornerResult?.updatedLayout.columnDividers[0]).toBeCloseTo(0.65, 6);
    expect(cornerResult?.updatedLayout.rowDividers[0]).toBeCloseTo(0.40, 6);
    expect(
      spanBordersDivider(
        singleCellSpan(1, 1),
        cornerResult!.movedColumnDivider,
        cornerResult!.movedRowDivider,
      ),
    ).toBe(true);

    // Outer edge returns null
    const outerSpan = singleCellSpan(0, 0);
    const tightLayout = createUniformLayout({
      name: "2x4",
      rows: 2,
      columns: 4,
      outerMargin: 0,
      cellGap: 0,
    });
    const outerInit = rectForSpan(outerSpan, tightLayout, screen);
    expect(
      applyWindowResize(
        outerInit,
        { x: 40, y: 0, width: outerInit.width - 40, height: outerInit.height },
        outerSpan,
        tightLayout,
        screen,
      ),
    ).toBeNull();
  });
});
