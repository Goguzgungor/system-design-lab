/**
 * Plain geometry over scene elements read as untyped records (framework-free): their boxes, and boxes
 * and points in scene units. Shared by tidy and the "?" notes.
 */

export type El = Record<string, unknown>;

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const isEl = (v: unknown): v is El => typeof v === "object" && v !== null;
/** A finite number, else 0. */
export const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** A line's, arrow's or freehand drawing's points relative to its x and y (null for other elements). */
export function relativePoints(el: El): [number, number][] | null {
  if (!Array.isArray(el.points)) return null;
  const points = el.points.filter(
    (p): p is [number, number] => Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number",
  );
  return points.length ? points : null;
}

export function absolutePoints(el: El): Point[] {
  return (relativePoints(el) ?? []).map(([px, py]) => ({ x: num(el.x) + px, y: num(el.y) + py }));
}

export const pointBounds = (points: readonly Point[]): Bounds => ({
  minX: Math.min(...points.map((p) => p.x)),
  minY: Math.min(...points.map((p) => p.y)),
  maxX: Math.max(...points.map((p) => p.x)),
  maxY: Math.max(...points.map((p) => p.y)),
});

/** An element's box: its points' for lines, arrows and freehand drawing, else x, y, width and height. */
export function boundsOf(el: El): Bounds {
  const points = absolutePoints(el);
  if (points.length) return pointBounds(points);
  const x = num(el.x);
  const y = num(el.y);
  return { minX: x, minY: y, maxX: x + num(el.width), maxY: y + num(el.height) };
}

export const box = (x: number, y: number, width: number, height: number): Bounds => ({
  minX: x,
  minY: y,
  maxX: x + width,
  maxY: y + height,
});
export const widthOf = (b: Bounds) => b.maxX - b.minX;
export const heightOf = (b: Bounds) => b.maxY - b.minY;
export const centre = (b: Bounds): Point => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
export const area = (b: Bounds) => widthOf(b) * heightOf(b);
export const shift = (b: Bounds, d: Point): Bounds => ({
  minX: b.minX + d.x,
  minY: b.minY + d.y,
  maxX: b.maxX + d.x,
  maxY: b.maxY + d.y,
});
export const grow = (b: Bounds, by: number): Bounds => ({
  minX: b.minX - by,
  minY: b.minY - by,
  maxX: b.maxX + by,
  maxY: b.maxY + by,
});
export const union = (boxes: readonly Bounds[]): Bounds => ({
  minX: Math.min(...boxes.map((b) => b.minX)),
  minY: Math.min(...boxes.map((b) => b.minY)),
  maxX: Math.max(...boxes.map((b) => b.maxX)),
  maxY: Math.max(...boxes.map((b) => b.maxY)),
});
/** Whether the boxes share some area (touching edges do not count). */
export const overlaps = (a: Bounds, b: Bounds) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
export const contains = (outer: Bounds, inner: Bounds) =>
  inner.minX >= outer.minX && inner.minY >= outer.minY && inner.maxX <= outer.maxX && inner.maxY <= outer.maxY;
/** How far a point is from a box (0 inside it). */
export const distanceTo = (p: Point, b: Bounds) =>
  Math.hypot(Math.max(b.minX - p.x, 0, p.x - b.maxX), Math.max(b.minY - p.y, 0, p.y - b.maxY));
/** How far apart two boxes are (0 when they touch or overlap). */
export const gapBetween = (a: Bounds, b: Bounds) =>
  Math.hypot(Math.max(b.minX - a.maxX, 0, a.minX - b.maxX), Math.max(b.minY - a.maxY, 0, a.minY - b.maxY));
export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });

/** Whether segment a-b passes through the box's inside (Liang-Barsky clipping). */
export function segmentCrosses(a: Point, b: Point, area: Bounds): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [-dx, a.x - area.minX],
    [dx, area.maxX - a.x],
    [-dy, a.y - area.minY],
    [dy, area.maxY - a.y],
  ]) {
    if (p === 0) {
      if (q <= 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 >= t1) return false;
  }
  return true;
}

/** Whether a polyline passes through the box's inside. */
export const polylineCrosses = (points: readonly Point[], area: Bounds) =>
  points.some((p, i) => i > 0 && segmentCrosses(points[i - 1], p, area));
