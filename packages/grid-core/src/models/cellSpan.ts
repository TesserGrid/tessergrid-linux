/** Cardinal direction for keyboard-driven grid navigation and span resizing. */
export type GridDirection = "left" | "right" | "up" | "down";

export const ALL_GRID_DIRECTIONS: readonly GridDirection[] = [
  "left",
  "right",
  "up",
  "down",
];

/** Rectangular selection of one or more adjacent grid cells (zero-based, inclusive). */
export interface CellSpan {
  readonly rowStart: number;
  readonly rowEnd: number;
  readonly colStart: number;
  readonly colEnd: number;
}

export function createCellSpan(
  rowStart: number,
  rowEnd: number,
  colStart: number,
  colEnd: number,
): CellSpan {
  return {
    rowStart: Math.min(rowStart, rowEnd),
    rowEnd: Math.max(rowStart, rowEnd),
    colStart: Math.min(colStart, colEnd),
    colEnd: Math.max(colStart, colEnd),
  };
}

export function singleCellSpan(row: number, column: number): CellSpan {
  return { rowStart: row, rowEnd: row, colStart: column, colEnd: column };
}

export function unionCellSpans(first: CellSpan, second: CellSpan): CellSpan {
  return createCellSpan(
    Math.min(first.rowStart, second.rowStart),
    Math.max(first.rowEnd, second.rowEnd),
    Math.min(first.colStart, second.colStart),
    Math.max(first.colEnd, second.colEnd),
  );
}

export function cellSpanRowCount(span: CellSpan): number {
  return span.rowEnd - span.rowStart + 1;
}

export function cellSpanColumnCount(span: CellSpan): number {
  return span.colEnd - span.colStart + 1;
}

export function cellSpanCellCount(span: CellSpan): number {
  return cellSpanRowCount(span) * cellSpanColumnCount(span);
}

export function isSingleCellSpan(span: CellSpan): boolean {
  return cellSpanRowCount(span) === 1 && cellSpanColumnCount(span) === 1;
}

export function cellSpanContains(span: CellSpan, row: number, column: number): boolean {
  return (
    row >= span.rowStart &&
    row <= span.rowEnd &&
    column >= span.colStart &&
    column <= span.colEnd
  );
}

export function cellSpansEqual(a: CellSpan, b: CellSpan): boolean {
  return (
    a.rowStart === b.rowStart &&
    a.rowEnd === b.rowEnd &&
    a.colStart === b.colStart &&
    a.colEnd === b.colEnd
  );
}

/** Clamps a CellSpan to valid indices for `(rowCount, columnCount)`. */
export function clampCellSpan(
  span: CellSpan,
  rowCount: number,
  columnCount: number,
): CellSpan {
  const maxRow = Math.max(0, rowCount - 1);
  const maxCol = Math.max(0, columnCount - 1);
  const rStart = Math.min(Math.max(span.rowStart, 0), maxRow);
  const rEnd = Math.min(Math.max(span.rowEnd, rStart), maxRow);
  const cStart = Math.min(Math.max(span.colStart, 0), maxCol);
  const cEnd = Math.min(Math.max(span.colEnd, cStart), maxCol);
  return { rowStart: rStart, rowEnd: rEnd, colStart: cStart, colEnd: cEnd };
}

/** Translates the entire span by one cell in `direction`, preserving its size within `(rowCount, columnCount)`. */
export function moveCellSpan(
  span: CellSpan,
  direction: GridDirection,
  rowCount: number,
  columnCount: number,
): CellSpan {
  const clamped = clampCellSpan(span, rowCount, columnCount);
  switch (direction) {
    case "left": {
      const shift = Math.min(1, clamped.colStart);
      return {
        rowStart: clamped.rowStart,
        rowEnd: clamped.rowEnd,
        colStart: clamped.colStart - shift,
        colEnd: clamped.colEnd - shift,
      };
    }
    case "right": {
      const maxShift = Math.max(0, columnCount - 1 - clamped.colEnd);
      const shift = Math.min(1, maxShift);
      return {
        rowStart: clamped.rowStart,
        rowEnd: clamped.rowEnd,
        colStart: clamped.colStart + shift,
        colEnd: clamped.colEnd + shift,
      };
    }
    case "up": {
      const shift = Math.min(1, clamped.rowStart);
      return {
        rowStart: clamped.rowStart - shift,
        rowEnd: clamped.rowEnd - shift,
        colStart: clamped.colStart,
        colEnd: clamped.colEnd,
      };
    }
    case "down": {
      const maxShift = Math.max(0, rowCount - 1 - clamped.rowEnd);
      const shift = Math.min(1, maxShift);
      return {
        rowStart: clamped.rowStart + shift,
        rowEnd: clamped.rowEnd + shift,
        colStart: clamped.colStart,
        colEnd: clamped.colEnd,
      };
    }
  }
}

/** Expands the span by one track in `direction`, clamped to grid bounds. */
export function expandCellSpan(
  span: CellSpan,
  direction: GridDirection,
  rowCount: number,
  columnCount: number,
): CellSpan {
  const clamped = clampCellSpan(span, rowCount, columnCount);
  const maxRow = Math.max(0, rowCount - 1);
  const maxCol = Math.max(0, columnCount - 1);
  switch (direction) {
    case "left":
      return {
        rowStart: clamped.rowStart,
        rowEnd: clamped.rowEnd,
        colStart: Math.max(0, clamped.colStart - 1),
        colEnd: clamped.colEnd,
      };
    case "right":
      return {
        rowStart: clamped.rowStart,
        rowEnd: clamped.rowEnd,
        colStart: clamped.colStart,
        colEnd: Math.min(maxCol, clamped.colEnd + 1),
      };
    case "up":
      return {
        rowStart: Math.max(0, clamped.rowStart - 1),
        rowEnd: clamped.rowEnd,
        colStart: clamped.colStart,
        colEnd: clamped.colEnd,
      };
    case "down":
      return {
        rowStart: clamped.rowStart,
        rowEnd: Math.min(maxRow, clamped.rowEnd + 1),
        colStart: clamped.colStart,
        colEnd: clamped.colEnd,
      };
  }
}

/**
 * Shrinks the span by one track from the opposite edge of `direction` if span size > 1.
 * E.g. `"left"` pulls the right edge leftward; `"right"` pulls the left edge rightward.
 */
export function shrinkCellSpan(span: CellSpan, direction: GridDirection): CellSpan {
  switch (direction) {
    case "left":
      if (span.colEnd <= span.colStart) return span;
      return { ...span, colEnd: span.colEnd - 1 };
    case "right":
      if (span.colEnd <= span.colStart) return span;
      return { ...span, colStart: span.colStart + 1 };
    case "up":
      if (span.rowEnd <= span.rowStart) return span;
      return { ...span, rowEnd: span.rowEnd - 1 };
    case "down":
      if (span.rowEnd <= span.rowStart) return span;
      return { ...span, rowStart: span.rowStart + 1 };
  }
}
