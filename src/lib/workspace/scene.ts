import type { StoredScene } from "@/lib/attempts/types";
import { COMPONENT_LABEL_FONT_SIZE } from "./new-component";

/** Scene ⇄ storage helpers for the workspace canvas (framework-free; Excalidraw objects fit these shapes). */

/** The parts of Excalidraw's appState saved with a scene. */
const SAVED_APP_STATE_KEYS = [
  "viewBackgroundColor",
  "scrollX",
  "scrollY",
  "zoom",
  "gridSize",
  "gridModeEnabled",
] as const;
const VIEW_KEYS = ["scrollX", "scrollY", "zoom"] as const;

type SavedAppState = Partial<Record<(typeof SAVED_APP_STATE_KEYS)[number], unknown>>;

export interface SceneElementLike {
  readonly id: string;
  readonly type: string;
  readonly version: number;
  readonly isDeleted: boolean;
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  readonly fileId?: string | null;
  /** Set on a label bound inside a shape or on an arrow. */
  readonly containerId?: string | null;
  /** Rotation in radians, around the element's middle. */
  readonly angle?: number;
  /** Lines, arrows and freehand drawings: their points, relative to x and y. */
  readonly points?: readonly (readonly [number, number])[];
}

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

function pickSaved(appState: SavedAppState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SAVED_APP_STATE_KEYS) {
    if (appState[key] !== undefined) out[key] = appState[key];
  }
  return out;
}

/** What is saved: live elements, the appState subset, and the files that live images use. */
export function toStoredScene<E extends SceneElementLike>(
  elements: readonly E[],
  appState: SavedAppState,
  files: Readonly<Record<string, unknown>>,
): StoredScene & { elements: E[] } {
  const live = elements.filter((e) => !e.isDeleted);
  const used = new Set(live.flatMap((e) => (e.type === "image" && e.fileId ? [e.fileId] : [])));
  return {
    elements: live,
    appState: pickSaved(appState),
    files: Object.fromEntries(Object.entries(files).filter(([id]) => used.has(id))),
  };
}

/**
 * Cheap fingerprint of everything `toStoredScene` keeps. Excalidraw bumps an element's version on
 * every edit (deletion included), so the version sum only grows when the drawing changes.
 */
export function sceneSignature(
  elements: readonly SceneElementLike[],
  appState: SavedAppState,
  files: Readonly<Record<string, unknown>>,
): string {
  let versions = 0;
  for (const e of elements) versions += e.version;
  return [elements.length, versions, Object.keys(files).length, JSON.stringify(pickSaved(appState))].join("|");
}

function isUsableView(appState: Record<string, unknown>): boolean {
  const { scrollX, scrollY, zoom } = appState;
  const zoomValue = (zoom as { value?: unknown } | undefined)?.value;
  return (
    Number.isFinite(scrollX) &&
    Number.isFinite(scrollY) &&
    typeof zoomValue === "number" &&
    zoomValue > 0 &&
    zoomValue <= 30
  );
}

/**
 * Excalidraw `initialData` for a stored scene. A drawing reopens where it was left (scroll and zoom);
 * an empty canvas opens at the default view, keeping only background and grid preferences. New text
 * (arrow labels included) starts at the size of the components' names, so a name is never the
 * smallest text on the canvas.
 */
export function initialSceneData(stored: StoredScene | null): {
  elements: unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
  scrollToContent: boolean;
} {
  const textSize = { currentItemFontSize: COMPONENT_LABEL_FONT_SIZE };
  if (!stored) return { elements: [], appState: textSize, files: {}, scrollToContent: false };
  const saved = pickSaved(stored.appState);
  const hasDrawing = stored.elements.length > 0;
  const keepView = hasDrawing && isUsableView(saved);
  const appState = Object.fromEntries(
    Object.entries(saved).filter(([key]) => keepView || !(VIEW_KEYS as readonly string[]).includes(key)),
  );
  return {
    elements: stored.elements,
    appState: { ...appState, ...textSize },
    files: stored.files,
    scrollToContent: hasDrawing && !keepView,
  };
}

interface View {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  zoom: { value: number };
}

/**
 * Scene coordinates of the middle of the visible canvas, or of the part right of `leftInset` screen pixels
 * (what Excalidraw's properties panel covers while a shape is selected).
 */
export function viewportCenter(view: View, leftInset = 0): Point {
  return {
    x: (leftInset + (view.width - leftInset) / 2) / view.zoom.value - view.scrollX,
    y: view.height / 2 / view.zoom.value - view.scrollY,
  };
}

/** The scene x shown `offset` screen pixels from the canvas's left edge. */
export function visibleLeftEdge(view: Pick<View, "scrollX" | "zoom">, offset: number): number {
  return offset / view.zoom.value - view.scrollX;
}

/**
 * The scene rectangle shown on the canvas, or the part of it right of `leftInset` screen pixels (what
 * Excalidraw's properties panel covers while a shape is selected) and below `topInset` (its toolbar).
 */
export function visibleBounds(view: View, leftInset = 0, topInset = 0): Bounds {
  return {
    minX: visibleLeftEdge(view, leftInset),
    minY: topInset / view.zoom.value - view.scrollY,
    maxX: view.width / view.zoom.value - view.scrollX,
    maxY: view.height / view.zoom.value - view.scrollY,
  };
}

/** `bounds` moved in by `by` on every side. */
export function shrinkBounds(bounds: Bounds, by: number): Bounds {
  return { minX: bounds.minX + by, minY: bounds.minY + by, maxX: bounds.maxX - by, maxY: bounds.maxY - by };
}

/**
 * The scroll that brings `bounds` into `visible` (see `visibleBounds`), at least `margin` screen pixels
 * from its edges, moving the view as little as it can; null when it is there already. Too big to fit,
 * its top-left corner is shown.
 */
export function revealScroll(
  bounds: Bounds,
  view: View,
  visible: Bounds,
  margin = 0,
): { scrollX: number; scrollY: number } | null {
  const area = shrinkBounds(visible, margin / view.zoom.value);
  // How far the view moves along one axis (scene units; positive moves the content right or down).
  const shift = (min: number, max: number, low: number, high: number) => {
    if (min >= low && max <= high) return 0;
    if (min < low || max - min > high - low) return low - min;
    return high - max;
  };
  const dx = shift(bounds.minX, bounds.maxX, area.minX, area.maxX);
  const dy = shift(bounds.minY, bounds.maxY, area.minY, area.maxY);
  if (dx === 0 && dy === 0) return null;
  return { scrollX: view.scrollX + dx, scrollY: view.scrollY + dy };
}

/**
 * The scrollX that brings a shape whose left edge is at scene x `left` just right of `inset` screen
 * pixels (Excalidraw's properties panel), or null when it is already clear of them.
 */
export function revealScrollX(left: number, view: Pick<View, "scrollX" | "zoom">, inset: number): number | null {
  if ((left + view.scrollX) * view.zoom.value >= inset) return null;
  return inset / view.zoom.value - left;
}

/**
 * The scroll that keeps the scene point at the canvas's middle there when the canvas changes size from
 * `before` to `now` (the side panel or the palette shown, hidden or resized): its contents stay in
 * view instead of sliding under the palette. Null when the size is unchanged or the canvas has none
 * (hidden).
 */
export function scrollKeepingCenter(
  before: { width: number; height: number },
  now: View,
): { scrollX: number; scrollY: number } | null {
  if (before.width <= 0 || before.height <= 0 || now.width <= 0 || now.height <= 0) return null;
  if (before.width === now.width && before.height === now.height) return null;
  return {
    scrollX: now.scrollX + (now.width - before.width) / (2 * now.zoom.value),
    scrollY: now.scrollY + (now.height - before.height) / (2 * now.zoom.value),
  };
}

/** Space kept between a new shape and everything already there. */
const PLACEMENT_GAP = 20;
/** Candidate spots are tried on this grid (the canvas grid size), nearest to the middle first. */
const PLACEMENT_STEP = 20;
/** How far out (in steps, each way) a free spot is looked for before giving up. */
const PLACEMENT_RADIUS = 40;

let placementOffsets: Point[] | null = null;

/** Grid offsets ordered by distance; on ties right before down before up before left. */
function offsetsByDistance(): Point[] {
  if (!placementOffsets) {
    const offsets: Point[] = [];
    for (let i = -PLACEMENT_RADIUS; i <= PLACEMENT_RADIUS; i++) {
      for (let j = -PLACEMENT_RADIUS; j <= PLACEMENT_RADIUS; j++) {
        offsets.push({ x: i * PLACEMENT_STEP, y: j * PLACEMENT_STEP });
      }
    }
    offsets.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y) || b.x - a.x || b.y - a.y);
    placementOffsets = offsets;
  }
  return placementOffsets;
}

function rotate(p: Point, centre: Point, angle: number): Point {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = p.x - centre.x;
  const dy = p.y - centre.y;
  return { x: centre.x + dx * cos - dy * sin, y: centre.y + dx * sin + dy * cos };
}

function boundsOf(points: readonly Point[]): Bounds {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** An element's outline in scene coordinates: its points (lines, arrows, drawings) or its corners, turned by its angle. */
function outlineOf(e: SceneElementLike): Point[] {
  const local = e.points?.length
    ? e.points.map(([px, py]) => ({ x: e.x + px, y: e.y + py }))
    : [
        { x: e.x, y: e.y },
        { x: e.x + (e.width ?? 0), y: e.y },
        { x: e.x + (e.width ?? 0), y: e.y + (e.height ?? 0) },
        { x: e.x, y: e.y + (e.height ?? 0) },
      ];
  if (!e.angle) return local;
  const { minX, minY, maxX, maxY } = boundsOf(local);
  const centre = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  return local.map((p) => rotate(p, centre, e.angle as number));
}

/** Whether the segment from p to q has a point inside (or on the edge of) `box` (Liang–Barsky clipping). */
function segmentTouches(p: Point, q: Point, box: Bounds): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const sides: [number, number][] = [
    [-dx, p.x - box.minX],
    [dx, box.maxX - p.x],
    [-dy, p.y - box.minY],
    [dy, box.maxY - p.y],
  ];
  for (const [direction, distance] of sides) {
    if (direction === 0) {
      if (distance < 0) return false;
      continue;
    }
    const t = distance / direction;
    if (direction < 0) {
      if (t > t1) return false;
      t0 = Math.max(t0, t);
    } else {
      if (t < t0) return false;
      t1 = Math.min(t1, t);
    }
  }
  return true;
}

export interface PlacementLimits {
  /** Spots left of this scene x are never used (under Excalidraw's properties panel, see `visibleLeftEdge`). */
  minX?: number;
  /** The visible canvas (see `visibleBounds`): a free spot inside it is preferred to a nearer one outside. */
  visible?: Bounds;
}

/**
 * Top-left corner for a new shape: centred on `center` if that spot is free, otherwise the nearest
 * spot (on the grid) that keeps a small gap to everything on the canvas: shapes, text, frames, images,
 * and arrows and lines along their path (a shape may sit beside a diagonal arrow, not across it), their
 * labels included. See `PlacementLimits` for where it may go. Falls back to the centre (moved right of
 * `minX`) when the whole neighbourhood is full.
 */
export function insertionPoint(
  center: Point,
  size: { width: number; height: number },
  elements: readonly SceneElementLike[],
  { minX = Number.NEGATIVE_INFINITY, visible }: PlacementLimits = {},
): Point {
  const start = { x: Math.max(center.x - size.width / 2, minX), y: center.y - size.height / 2 };
  const boxes: Bounds[] = [];
  const paths: Point[][] = [];
  for (const e of elements) {
    if (e.isDeleted) continue;
    const outline = outlineOf(e);
    // Arrows and lines take their path; a freehand drawing (many points), its whole area.
    if (e.points?.length && e.type !== "freedraw") paths.push(outline);
    else boxes.push(boundsOf(outline));
  }

  const isFree = (x: number, y: number) => {
    const right = x + size.width;
    const bottom = y + size.height;
    if (
      boxes.some(
        (b) =>
          x < b.maxX + PLACEMENT_GAP &&
          right > b.minX - PLACEMENT_GAP &&
          y < b.maxY + PLACEMENT_GAP &&
          bottom > b.minY - PLACEMENT_GAP,
      )
    ) {
      return false;
    }
    const grown = { minX: x - PLACEMENT_GAP, minY: y - PLACEMENT_GAP, maxX: right + PLACEMENT_GAP, maxY: bottom + PLACEMENT_GAP };
    return !paths.some((path) => path.some((p, i) => i > 0 && segmentTouches(path[i - 1], p, grown)));
  };
  const isVisible = (x: number, y: number) =>
    !visible ||
    (x >= visible.minX && y >= visible.minY && x + size.width <= visible.maxX && y + size.height <= visible.maxY);

  let outside: Point | null = null;
  for (const offset of offsetsByDistance()) {
    const x = start.x + offset.x;
    const y = start.y + offset.y;
    if (x < minX || !isFree(x, y)) continue;
    if (isVisible(x, y)) return { x, y };
    outside ??= { x, y };
  }
  return outside ?? start;
}

/**
 * Top-left corner for a shape dropped at `pointer`: centred on it, as dropped, unless that would put it
 * on something already there; then the nearest free spot (see `insertionPoint`). Where Excalidraw's
 * properties panel would cover it, the view moves instead (see `revealScrollX`).
 */
export function dropPosition(
  pointer: Point,
  size: { width: number; height: number },
  elements: readonly SceneElementLike[],
): Point {
  return insertionPoint(pointer, size, elements);
}

/**
 * Bookkeeping Excalidraw updates on its own (or that follows from other elements), not the user's edits.
 * `index` encodes the stacking order, which the order of the elements already gives.
 */
const MANAGED_KEYS = new Set(["version", "versionNonce", "updated", "seed", "index", "boundElements"]);
/** Excalidraw measures text again (when fonts load, say): its size follows from the text, not the user. */
const MEASURED_TEXT_KEYS = new Set(["width", "height", "baseline"]);
/** A label inside a shape is positioned by Excalidraw. */
const PLACED_LABEL_KEYS = new Set(["x", "y"]);

/** Rounding per number, so float noise doesn't count as an edit: a tenth of a pixel, a thousandth of a radian. */
const precisionOf = (key: string | undefined) => (key === "angle" ? 1000 : 10);

function canonical(value: unknown, key?: string): unknown {
  if (typeof value === "number") return Math.round(value * precisionOf(key)) / precisionOf(key);
  if (Array.isArray(value)) return value.map((item) => canonical(item));
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.keys(record)
      .sort()
      .map((k) => [k, canonical(record[k], k)]);
  }
  return value;
}

/**
 * What the user drew, as a string: equal for two scenes exactly when the drawing differs only in what
 * Excalidraw changes by itself (versions, indices, re-measured text). The stacking order (the order of the
 * elements) is part of it; the view (scroll, zoom) is not. Used to tell whether a drawing has edits that
 * saving it would keep.
 */
export function drawingSignature(elements: readonly unknown[]): string {
  const parts: [id: string, content: string][] = [];
  for (const element of elements) {
    if (!element || typeof element !== "object") continue;
    const e = element as Record<string, unknown>;
    if (typeof e.id !== "string" || e.isDeleted === true) continue;
    const isText = e.type === "text";
    const isLabel = isText && typeof e.containerId === "string";
    // Text that wraps (no auto-resize) keeps the width the user gave it; otherwise its size is measured.
    const wraps = isText && !isLabel && e.autoResize === false;
    const isMeasured = (key: string) => isText && MEASURED_TEXT_KEYS.has(key) && !(wraps && key === "width");
    const keys = Object.keys(e)
      .filter((key) => !MANAGED_KEYS.has(key) && !isMeasured(key) && !(isLabel && PLACED_LABEL_KEYS.has(key)))
      .sort();
    parts.push([e.id, JSON.stringify(keys.map((key) => [key, canonical(e[key], key)]))]);
  }
  return JSON.stringify(parts);
}
