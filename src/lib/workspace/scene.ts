import type { StoredScene } from "@/lib/attempts/types";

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
  /** Set on a label bound inside a shape. */
  readonly containerId?: string | null;
}

export interface Point {
  x: number;
  y: number;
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
 * an empty canvas opens at the default view, keeping only background and grid preferences.
 */
export function initialSceneData(stored: StoredScene | null): {
  elements: unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
  scrollToContent: boolean;
} {
  if (!stored) return { elements: [], appState: {}, files: {}, scrollToContent: false };
  const saved = pickSaved(stored.appState);
  const hasDrawing = stored.elements.length > 0;
  const keepView = hasDrawing && isUsableView(saved);
  const appState = Object.fromEntries(
    Object.entries(saved).filter(([key]) => keepView || !(VIEW_KEYS as readonly string[]).includes(key)),
  );
  return { elements: stored.elements, appState, files: stored.files, scrollToContent: hasDrawing && !keepView };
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

/** Space kept between a new shape and the ones already there. */
const PLACEMENT_GAP = 20;
/** Candidate spots are tried on this grid (the canvas grid size), nearest to the middle first. */
const PLACEMENT_STEP = 20;
/** How far out (in steps, each way) a free spot is looked for before giving up. */
const PLACEMENT_RADIUS = 40;
/** Connectors run between shapes; a new shape may sit across one. */
const PASS_THROUGH_TYPES = new Set(["arrow", "line"]);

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

/**
 * Top-left corner for a new shape: centred on `center` if that spot is free, otherwise the nearest
 * spot (on the grid) that keeps a small gap to every shape already on the canvas. Spots left of `minX`
 * (under Excalidraw's properties panel, see `visibleLeftEdge`) are never used. Falls back to the centre
 * (moved right of `minX`) when the whole neighbourhood is full.
 */
export function insertionPoint(
  center: Point,
  size: { width: number; height: number },
  elements: readonly SceneElementLike[],
  minX = Number.NEGATIVE_INFINITY,
): Point {
  const start = { x: Math.max(center.x - size.width / 2, minX), y: center.y - size.height / 2 };
  const obstacles = elements
    .filter((e) => !e.isDeleted && !PASS_THROUGH_TYPES.has(e.type) && !e.containerId)
    .map((e) => ({
      left: e.x - PLACEMENT_GAP,
      top: e.y - PLACEMENT_GAP,
      right: e.x + (e.width ?? 0) + PLACEMENT_GAP,
      bottom: e.y + (e.height ?? 0) + PLACEMENT_GAP,
    }));
  const isFree = (x: number, y: number) =>
    obstacles.every((o) => x >= o.right || x + size.width <= o.left || y >= o.bottom || y + size.height <= o.top);

  for (const offset of offsetsByDistance()) {
    const x = start.x + offset.x;
    const y = start.y + offset.y;
    if (x >= minX && isFree(x, y)) return { x, y };
  }
  return start;
}

/**
 * Top-left corner for a shape dropped at `pointer`: centred on it, as dropped. Dropped under the
 * properties panel (left of `minX`), it moves right of the panel, to the nearest spot there that is clear
 * of other shapes (see `insertionPoint`).
 */
export function dropPosition(
  pointer: Point,
  size: { width: number; height: number },
  elements: readonly SceneElementLike[],
  minX: number,
): Point {
  const asDropped = { x: pointer.x - size.width / 2, y: pointer.y - size.height / 2 };
  if (asDropped.x >= minX) return asDropped;
  return insertionPoint({ x: minX + size.width / 2, y: pointer.y }, size, elements, minX);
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
