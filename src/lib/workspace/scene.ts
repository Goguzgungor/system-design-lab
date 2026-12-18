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
  readonly fileId?: string | null;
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

/** Scene coordinates of the middle of the visible canvas. */
export function viewportCenter(view: {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  zoom: { value: number };
}): Point {
  return {
    x: view.width / 2 / view.zoom.value - view.scrollX,
    y: view.height / 2 / view.zoom.value - view.scrollY,
  };
}

const CASCADE_STEP = 24;

/** Top-left corner for a shape centred on `center`, stepped down-right past shapes added there before. */
export function insertionPoint(
  center: Point,
  size: { width: number; height: number },
  elements: readonly SceneElementLike[],
): Point {
  let x = center.x - size.width / 2;
  let y = center.y - size.height / 2;
  const taken = (px: number, py: number) =>
    elements.some((e) => !e.isDeleted && Math.abs(e.x - px) < 1 && Math.abs(e.y - py) < 1);
  for (let i = 0; i < 50 && taken(x, y); i++) {
    x += CASCADE_STEP;
    y += CASCADE_STEP;
  }
  return { x, y };
}
