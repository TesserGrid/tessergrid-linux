import { describe, expect, it } from "vitest";
import {
  addTrack,
  cellSpanCellCount,
  createCellSpan,
  createGridLayout,
  defaultTwoByFourLayout,
  equalizeLayout,
  expandCellSpan,
  getColumnCount,
  getColumnFractions,
  getRowCount,
  getRowFractions,
  isAxisUniform,
  moveCellSpan,
  moveDivider,
  removeTrack,
  shrinkCellSpan,
  singleCellSpan,
  unionCellSpans,
} from "../src/index.js";

describe("GridLayout & CellSpan", () => {
  it("default layout is 2 rows by 4 columns with equal tracks", () => {
    const layout = defaultTwoByFourLayout();
    expect(getRowCount(layout)).toBe(2);
    expect(getColumnCount(layout)).toBe(4);
    expect(layout.rowDividers).toEqual([0.5]);
    expect(layout.columnDividers).toEqual([0.25, 0.5, 0.75]);
    expect(isAxisUniform(layout, "column")).toBe(true);
    expect(isAxisUniform(layout, "row")).toBe(true);

    const colSum = getColumnFractions(layout).reduce((a, b) => a + b, 0);
    const rowSum = getRowFractions(layout).reduce((a, b) => a + b, 0);
    expect(Math.abs(colSum - 1.0)).toBeLessThan(1e-9);
    expect(Math.abs(rowSum - 1.0)).toBeLessThan(1e-9);
  });

  it("adding tracks on a uniform grid redistributes evenly", () => {
    let layout = defaultTwoByFourLayout();
    const withCol = addTrack(layout, "column");
    expect(withCol).not.toBeNull();
    layout = withCol!;
    expect(getColumnCount(layout)).toBe(5);
    expect(isAxisUniform(layout, "column")).toBe(true);
    expect(Math.abs(layout.columnDividers[0]! - 0.2)).toBeLessThan(1e-9);
    expect(Math.abs(layout.columnDividers[3]! - 0.8)).toBeLessThan(1e-9);

    const withRow = addTrack(layout, "row");
    expect(withRow).not.toBeNull();
    layout = withRow!;
    expect(getRowCount(layout)).toBe(3);
    expect(isAxisUniform(layout, "row")).toBe(true);
  });

  it("adding a track on a custom grid splits only the widest track", () => {
    const layout = createGridLayout({
      name: "Custom",
      columnDividers: [0.2, 0.35],
      rowDividers: [0.5],
    });
    expect(isAxisUniform(layout, "column")).toBe(false);
    const next = addTrack(layout, "column")!;
    expect(getColumnCount(next)).toBe(4);
    expect(next.columnDividers[0]).toBeCloseTo(0.2, 9);
    expect(next.columnDividers[1]).toBeCloseTo(0.35, 9);
    expect(next.columnDividers[2]).toBeCloseTo(0.675, 9);
  });

  it("removing tracks respects minimum of 1 and handles custom layouts", () => {
    const uniform = defaultTwoByFourLayout();
    const oneRow = removeTrack(uniform, "row")!;
    expect(getRowCount(oneRow)).toBe(1);
    expect(oneRow.rowDividers).toEqual([]);
    expect(removeTrack(oneRow, "row")).toBeNull();

    const custom = createGridLayout({
      name: "Custom",
      columnDividers: [0.15, 0.30],
      rowDividers: [],
    });
    const removed = removeTrack(custom, "column")!;
    expect(removed.columnDividers).toEqual([0.30]);
  });

  it("moving a divider clamps to neighbors and supports snapping", () => {
    const layout = defaultTwoByFourLayout();
    const tooLow = moveDivider(layout, "column", 1, 0.10);
    expect(tooLow?.value).toBeCloseTo(0.33, 9);

    const tooHigh = moveDivider(tooLow!.layout, "column", 1, 0.99);
    expect(tooHigh?.value).toBeCloseTo(0.67, 9);

    const snapped = moveDivider(tooHigh!.layout, "column", 1, 0.52, 0.05);
    expect(snapped?.value).toBeCloseTo(0.50, 9);

    expect(moveDivider(layout, "column", 99, 0.5)).toBeNull();
  });

  it("equalize restores uniform dividers per axis or overall", () => {
    const skewed = createGridLayout({
      name: "Skewed",
      columnDividers: [0.15, 0.80],
      rowDividers: [0.25],
    });
    const eqCol = equalizeLayout(skewed, "column");
    expect(isAxisUniform(eqCol, "column")).toBe(true);
    expect(isAxisUniform(eqCol, "row")).toBe(false);

    const eqAll = equalizeLayout(eqCol);
    expect(isAxisUniform(eqAll, "row")).toBe(true);
  });

  it("CellSpan movement, expansion, shrinking, and union", () => {
    const start = singleCellSpan(0, 1);
    expect(moveCellSpan(start, "left", 2, 4)).toEqual(singleCellSpan(0, 0));
    expect(moveCellSpan(start, "up", 2, 4)).toEqual(singleCellSpan(0, 1));
    expect(moveCellSpan(start, "down", 2, 4)).toEqual(singleCellSpan(1, 1));

    const grown = expandCellSpan(expandCellSpan(start, "right", 2, 4), "down", 2, 4);
    expect(grown).toEqual(createCellSpan(0, 1, 1, 2));
    expect(cellSpanCellCount(grown)).toBe(4);

    const shrunk = shrinkCellSpan(shrinkCellSpan(grown, "left"), "up");
    expect(shrunk).toEqual(singleCellSpan(0, 1));
    expect(shrinkCellSpan(shrunk, "left")).toEqual(shrunk);

    const union = unionCellSpans(singleCellSpan(1, 3), singleCellSpan(0, 1));
    expect(union).toEqual(createCellSpan(0, 1, 1, 3));
  });
});
