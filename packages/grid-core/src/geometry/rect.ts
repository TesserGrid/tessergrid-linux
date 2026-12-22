export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * Top-left origin rectangle (`+X` right, `+Y` down), matching Wayland, X11, and macOS AX coordinates.
 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Rounds halfway values away from zero (matching Swift's `Double.rounded()`),
 * including negative multi-monitor coordinates.
 */
export function roundCoord(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = value < 0 ? -Math.round(-value) : Math.round(value);
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function standardizeRect(rect: Rect): Rect {
  const x = rect.width < 0 ? rect.x + rect.width : rect.x;
  const y = rect.height < 0 ? rect.y + rect.height : rect.y;
  const width = Math.abs(rect.width);
  const height = Math.abs(rect.height);
  return { x, y, width, height };
}

export function rectMinX(rect: Rect): number {
  return rect.width < 0 ? rect.x + rect.width : rect.x;
}

export function rectMaxX(rect: Rect): number {
  return rect.width < 0 ? rect.x : rect.x + rect.width;
}

export function rectMinY(rect: Rect): number {
  return rect.height < 0 ? rect.y + rect.height : rect.y;
}

export function rectMaxY(rect: Rect): number {
  return rect.height < 0 ? rect.y : rect.y + rect.height;
}

export function rectMidX(rect: Rect): number {
  return (rectMinX(rect) + rectMaxX(rect)) / 2;
}

export function rectMidY(rect: Rect): number {
  return (rectMinY(rect) + rectMaxY(rect)) / 2;
}

export function rectArea(rect: Rect): number {
  return Math.abs(rect.width) * Math.abs(rect.height);
}

/**
 * Matches CoreGraphics `CGRect.contains(CGPoint)`: `[minX, maxX) × [minY, maxY)`.
 */
export function rectContainsPoint(rect: Rect, point: Point): boolean {
  const r = standardizeRect(rect);
  return (
    point.x >= r.x &&
    point.x < r.x + r.width &&
    point.y >= r.y &&
    point.y < r.y + r.height
  );
}

export function rectInset(rect: Rect, dx: number, dy: number): Rect {
  const r = standardizeRect(rect);
  return {
    x: r.x + dx,
    y: r.y + dy,
    width: Math.max(0, r.width - 2 * dx),
    height: Math.max(0, r.height - 2 * dy),
  };
}

export function rectIntersection(a: Rect, b: Rect): Rect | null {
  const ra = standardizeRect(a);
  const rb = standardizeRect(b);
  const minX = Math.max(ra.x, rb.x);
  const minY = Math.max(ra.y, rb.y);
  const maxX = Math.min(ra.x + ra.width, rb.x + rb.width);
  const maxY = Math.min(ra.y + ra.height, rb.y + rb.height);
  if (maxX <= minX || maxY <= minY) {
    return null;
  }
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function rectUnion(a: Rect, b: Rect): Rect {
  const ra = standardizeRect(a);
  const rb = standardizeRect(b);
  const minX = Math.min(ra.x, rb.x);
  const minY = Math.min(ra.y, rb.y);
  const maxX = Math.max(ra.x + ra.width, rb.x + rb.width);
  const maxY = Math.max(ra.y + ra.height, rb.y + rb.height);
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function rectsEqual(a: Rect, b: Rect, tolerance = 0): boolean {
  const ra = standardizeRect(a);
  const rb = standardizeRect(b);
  return (
    Math.abs(ra.x - rb.x) <= tolerance &&
    Math.abs(ra.y - rb.y) <= tolerance &&
    Math.abs(ra.width - rb.width) <= tolerance &&
    Math.abs(ra.height - rb.height) <= tolerance
  );
}

export function framesAlign(a: Rect, b: Rect, tolerance: number): boolean {
  const ra = standardizeRect(a);
  const rb = standardizeRect(b);
  return (
    Math.abs(ra.x - rb.x) <= tolerance &&
    Math.abs(ra.y - rb.y) <= tolerance &&
    Math.abs(ra.x + ra.width - (rb.x + rb.width)) <= tolerance &&
    Math.abs(ra.y + ra.height - (rb.y + rb.height)) <= tolerance
  );
}
