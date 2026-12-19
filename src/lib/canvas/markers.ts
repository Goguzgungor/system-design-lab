/**
 * "?" notes (markers): the interviewer's nudges about forgotten things, put on the canvas by Find gaps.
 * Each is a dashed amber box labelled "? …", tied to the component it is about by a dashed arrow (or set
 * beside the drawing). They are real scene elements, so they are saved with the drawing and the candidate
 * can move or delete them, but they are never part of the design: the graph extraction (and with it
 * grading, signals and the empty checks) and tidy's layout leave them out.
 *
 * Every marker element carries `customData.sdlMarker === true`: the box, its label and its arrow. A label
 * is also recognised through its box, in case its own flag was lost.
 */

import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import { badgeBox } from "./badges";
import { changedElement } from "./element-update";
import {
  absolutePoints,
  box,
  boundsOf,
  centre,
  grow,
  heightOf,
  isEl,
  num,
  overlaps,
  polylineCrosses,
  union,
  widthOf,
  type Bounds,
  type El,
  type Point,
} from "./geometry";
import { LINE_HEIGHT, wrapText } from "./text";

/** A marker's look: Excalidraw's orange stroke on its light yellow, dashed. */
export const MARKER_STYLE = {
  strokeColor: "#f08c00",
  backgroundColor: "#fff3bf",
  strokeStyle: "dashed",
} as const;

const flagged = (el: El) => isEl(el.customData) && el.customData.sdlMarker === true;

/**
 * Whether an element belongs to a "?" note: flagged itself, or text bound to a flagged container
 * (looked up in `all`, the scene's elements by id, when given).
 */
export function isMarker(el: unknown, all?: ReadonlyMap<string, unknown>): boolean {
  if (!isEl(el)) return false;
  if (flagged(el)) return true;
  if (el.type !== "text" || typeof el.containerId !== "string" || !all) return false;
  const container = all.get(el.containerId);
  return isEl(container) && flagged(container);
}

/** The scene's elements by id (the ones that have one). */
export function elementsById(elements: readonly unknown[]): Map<string, unknown> {
  const byId = new Map<string, unknown>();
  for (const el of elements) if (isEl(el) && typeof el.id === "string") byId.set(el.id, el);
  return byId;
}

/** The elements that are not part of a "?" note, in order (deleted ones included). */
export function withoutMarkers(elements: readonly unknown[]): unknown[] {
  const all = elementsById(elements);
  return elements.filter((el) => !isMarker(el, all));
}

/** What is drawn: the live elements that are not part of a "?" note. */
export function designElements(elements: readonly unknown[]): unknown[] {
  return withoutMarkers(elements).filter((el) => isEl(el) && el.isDeleted !== true);
}

/** Whether the scene has a "?" note on it. */
export function hasMarkers(elements: readonly unknown[]): boolean {
  const all = elementsById(elements);
  return elements.some((el) => isEl(el) && el.isDeleted !== true && isMarker(el, all));
}

/**
 * The scene with every "?" note deleted (box, label and arrow, versions bumped), and their arrows taken
 * off the lists of what is bound to the shapes they pointed at. The same list when there is none.
 */
export function removeMarkers(elements: readonly unknown[]): unknown[] {
  const all = elementsById(elements);
  const removed = new Set<string>();
  for (const el of elements) {
    if (isEl(el) && el.isDeleted !== true && typeof el.id === "string" && isMarker(el, all)) removed.add(el.id);
  }
  if (!removed.size) return elements as unknown[];
  return elements.map((el) => {
    if (!isEl(el) || typeof el.id !== "string") return el;
    if (removed.has(el.id)) return changedElement(el, { isDeleted: true });
    const bound = Array.isArray(el.boundElements) ? (el.boundElements as unknown[]) : [];
    const kept = bound.filter((b) => !(isEl(b) && typeof b.id === "string" && removed.has(b.id)));
    return kept.length === bound.length || el.isDeleted === true ? el : changedElement(el, { boundElements: kept });
  });
}

// Placement, in scene units.
const MARKER_WIDTH = 220;
/** The size of a component's label (see skeletons.ts), so a note reads as well as the design at 100%. */
export const MARKER_FONT_SIZE = 16;
/** Excalidraw keeps bound text this far inside its container. */
const BOUND_TEXT_PADDING = 5;
/** Room above and below the question inside the note. */
const MARKER_TEXT_MARGIN = 8;
/**
 * The question is measured as if wrapped this much narrower than Excalidraw will wrap it, so the note's
 * height holds it even where the browser's text is a little wider (Excalidraw would grow the note).
 */
const MEASURE_SLACK = 14;
const MARKER_MIN_HEIGHT = 48;
/** Between a note and its shape, room for the arrow; tried further out by this much each round. */
const MARKER_GAP = 48;
const MARKER_STEP = 40;
const MARKER_ROUNDS = 8;
/** Kept free around everything drawn. */
const CLEARANCE = 12;
/** Between stacked notes. */
const STACK_GAP = 16;
/** The arrow stops this far off its shape's outline (Excalidraw's binding gap). */
const ARROW_GAP = 4;

/**
 * What a note must keep clear of: the boxes of what is drawn (and of each component's badge), and the
 * lines of arrows and lines (their boxes would rule out the open space between their ends).
 */
export interface NoteObstacles {
  boxes: Bounds[];
  lines: Point[][];
}

export function noteObstacles(elements: readonly unknown[]): NoteObstacles {
  const obstacles: NoteObstacles = { boxes: [], lines: [] };
  for (const el of elements) {
    if (!isEl(el) || el.isDeleted === true) continue;
    if ((el.type === "arrow" || el.type === "line") && absolutePoints(el).length) {
      obstacles.lines.push(absolutePoints(el));
      continue;
    }
    obstacles.boxes.push(boundsOf(el));
    if (isEl(el.customData) && typeof el.customData.componentId === "string" && typeof el.type === "string") {
      const badge = badgeBox({ type: el.type, x: num(el.x), y: num(el.y), width: num(el.width), height: num(el.height) });
      obstacles.boxes.push(box(badge.x, badge.y, badge.size, badge.size));
    }
  }
  return obstacles;
}

/** Whether a note at `spot` keeps clear of the obstacles. */
export function isClear(obstacles: NoteObstacles, spot: Bounds): boolean {
  const room = grow(spot, CLEARANCE);
  return !obstacles.boxes.some((b) => overlaps(room, b)) && !obstacles.lines.some((line) => polylineCrosses(line, room));
}

/** Where on a shape's outline the line from its middle towards `toward` leaves it, `gap` further out. */
function outlinePoint(shape: El, toward: Point, gap: number): Point {
  const b = boundsOf(shape);
  const c = centre(b);
  const [dx, dy] = [toward.x - c.x, toward.y - c.y];
  const length = Math.hypot(dx, dy);
  if (!length) return c;
  const [rx, ry] = [Math.max(1, widthOf(b) / 2), Math.max(1, heightOf(b) / 2)];
  // How far along (dx, dy), as a share of it, the outline is.
  let t: number;
  if (shape.type === "ellipse") t = 1 / Math.hypot(dx / rx, dy / ry);
  else if (shape.type === "diamond") t = 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry);
  else t = 1 / Math.max(Math.abs(dx) / rx, Math.abs(dy) / ry);
  const along = Math.min(1, t + gap / length);
  return { x: c.x + dx * along, y: c.y + dy * along };
}

/** The middle of the note's side that faces `target`. */
function facingSide(note: Bounds, target: Point): Point {
  const c = centre(note);
  const [dx, dy] = [target.x - c.x, target.y - c.y];
  // Compared as shares of the note's half sizes, so a wide note leaves from its top or bottom when the
  // target is more above or below it than beside it.
  const across = Math.abs(dx) / (widthOf(note) / 2);
  const down = Math.abs(dy) / (heightOf(note) / 2);
  if (across >= down) return { x: dx < 0 ? note.minX : note.maxX, y: c.y };
  return { x: c.x, y: dy < 0 ? note.minY : note.maxY };
}

/** A note's arrow: from the middle of the note's side facing its shape to just off the shape's outline. */
export function noteArrowEnds(note: Bounds, shape: El): [Point, Point] {
  const start = facingSide(note, centre(boundsOf(shape)));
  return [start, outlinePoint(shape, start, ARROW_GAP)];
}

/** The first clear spot for a note next to a shape: right, below, above, then left, further out each round. */
export function spotNear(anchor: Bounds, size: { width: number; height: number }, obstacles: NoteObstacles): Bounds | null {
  const { width, height } = size;
  const c = centre(anchor);
  for (let round = 0; round < MARKER_ROUNDS; round++) {
    const gap = MARKER_GAP + round * MARKER_STEP;
    const spots = [
      box(anchor.maxX + gap, c.y - height / 2, width, height),
      box(c.x - width / 2, anchor.maxY + gap, width, height),
      box(c.x - width / 2, anchor.minY - gap - height, width, height),
      box(anchor.minX - gap - width, c.y - height / 2, width, height),
    ];
    const spot = spots.find((b) => isClear(obstacles, b));
    if (spot) return spot;
  }
  return null;
}

/**
 * Stacks notes of the given sizes in a column starting at `from` (their top-left corner), each at the
 * first clear place going down, and adds them to the obstacles.
 */
export function stackNotes(
  sizes: readonly { width: number; height: number }[],
  from: Point,
  obstacles: NoteObstacles,
): Bounds[] {
  let y = from.y;
  return sizes.map(({ width, height }) => {
    let note = box(from.x, y, width, height);
    while (!isClear(obstacles, note)) note = box(from.x, note.minY + STACK_GAP, width, height);
    obstacles.boxes.push(note);
    y = note.maxY + STACK_GAP;
    return note;
  });
}

/** Where notes about nothing go: right of everything in `area`, from its top. */
export const besideArea = (area: Bounds): Point => ({ x: area.maxX + MARKER_GAP, y: area.minY });

const randomId = () =>
  typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

/**
 * Skeletons (for Excalidraw's `convertToExcalidrawElements`, ids kept) of one "?" note per marker: a
 * dashed amber box labelled "? question", and for a marker about a shape still on the canvas, a dashed
 * arrow from the note to that shape (bound to the note; `bindMarkerArrows` binds its other end).
 *
 * A note about a shape goes to the first free spot right of it, below it, above it or left of it,
 * trying further out each round. A note about nothing (or about a shape no longer there, or with no free
 * spot near it) is stacked right of the drawing. Notes never cover anything drawn, a component's badge
 * or each other. Every element is flagged `customData.sdlMarker`; a note about a shape and its arrow
 * also remember the shape (`anchorId`, see `markerAnchors`).
 */
export function placeMarkers(
  markers: readonly { anchorId: string | null; question: string }[],
  elements: readonly unknown[],
): ExcalidrawElementSkeleton[] {
  const live = new Map<string, El>();
  for (const el of elements) if (isEl(el) && el.isDeleted !== true && typeof el.id === "string") live.set(el.id, el);
  const obstacles = noteObstacles(elements);
  const placed: { note: Bounds; anchor: El | undefined; question: string }[] = [];
  const later: { question: string; anchor: El | undefined; size: { width: number; height: number } }[] = [];

  for (const marker of markers) {
    const size = noteSize(marker.question);
    const anchor = marker.anchorId ? live.get(marker.anchorId) : undefined;
    const spot = anchor ? spotNear(boundsOf(anchor), size, obstacles) : null;
    if (spot) {
      obstacles.boxes.push(spot);
      placed.push({ note: spot, anchor, question: marker.question });
    } else {
      later.push({ question: marker.question, anchor, size });
    }
  }

  // The rest, stacked right of everything (the notes placed so far included).
  if (later.length) {
    const drawn = [...live.values()].map(boundsOf);
    const all = [...drawn, ...placed.map((p) => p.note)];
    const from = all.length ? besideArea(union(all)) : { x: 0, y: 0 };
    stackNotes(later.map((l) => l.size), from, obstacles).forEach((note, i) => {
      placed.push({ note, anchor: later[i].anchor, question: later[i].question });
    });
  }

  const flag = { sdlMarker: true };
  const out: ExcalidrawElementSkeleton[] = [];
  for (const { note, anchor, question } of placed) {
    const id = `marker-${randomId()}`;
    out.push({
      type: "rectangle",
      id,
      x: note.minX,
      y: note.minY,
      width: note.maxX - note.minX,
      height: note.maxY - note.minY,
      ...MARKER_STYLE,
      fillStyle: "solid",
      strokeWidth: 1,
      roundness: { type: 3 },
      label: { text: `? ${question}`, fontSize: MARKER_FONT_SIZE, strokeColor: "#1e1e1e", customData: flag },
      // The shape it is about, also on the box: tidy keeps the note by it even once its arrow is deleted.
      customData: anchor ? { ...flag, anchorId: anchor.id } : flag,
    } as ExcalidrawElementSkeleton);
    if (!anchor) continue;
    const [start, end] = noteArrowEnds(note, anchor);
    out.push({
      type: "arrow",
      id: `${id}-arrow`,
      x: start.x,
      y: start.y,
      points: [
        [0, 0],
        [end.x - start.x, end.y - start.y],
      ],
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y),
      strokeColor: MARKER_STYLE.strokeColor,
      strokeStyle: MARKER_STYLE.strokeStyle,
      strokeWidth: 1,
      startArrowhead: null,
      endArrowhead: "arrow",
      start: { id },
      customData: { ...flag, anchorId: anchor.id },
    } as ExcalidrawElementSkeleton);
  }
  return out;
}

/** A note's size: fixed width, tall enough for its wrapped question. */
export function noteSize(question: string): { width: number; height: number } {
  const inner = MARKER_WIDTH - 2 * BOUND_TEXT_PADDING - MEASURE_SLACK;
  const lines = wrapText(`? ${question}`, MARKER_FONT_SIZE, inner).text.split("\n").length;
  const text = lines * MARKER_FONT_SIZE * LINE_HEIGHT;
  return { width: MARKER_WIDTH, height: Math.max(MARKER_MIN_HEIGHT, Math.ceil(text) + 2 * (BOUND_TEXT_PADDING + MARKER_TEXT_MARGIN)) };
}

/** Each note arrow's shape, from `placeMarkers`' skeletons: what `bindMarkerArrows` binds them to. */
export function markerAnchors(skeletons: readonly unknown[]): Map<string, string> {
  const anchors = new Map<string, string>();
  for (const s of skeletons) {
    if (!isEl(s) || s.type !== "arrow" || typeof s.id !== "string" || !isEl(s.customData)) continue;
    const anchor = s.customData.anchorId;
    if (typeof anchor === "string") anchors.set(s.id, anchor);
  }
  return anchors;
}

/**
 * The scene with new notes added, once Excalidraw has converted `placeMarkers`' skeletons: each note arrow
 * in `anchors` gets its end bound to its shape, and the shape lists the arrow among its bound elements
 * (its version bumped), so moving the shape drags the arrow. `elements` is not changed.
 */
export function bindMarkerArrows(
  converted: readonly unknown[],
  anchors: ReadonlyMap<string, string>,
  elements: readonly unknown[],
): unknown[] {
  const live = new Map<string, El>();
  for (const el of elements) if (isEl(el) && el.isDeleted !== true && typeof el.id === "string") live.set(el.id, el);
  const bound = new Map<string, string[]>();
  const added = converted.map((el) => {
    if (!isEl(el) || el.type !== "arrow" || typeof el.id !== "string") return el;
    const anchorId = anchors.get(el.id);
    if (!anchorId || !live.has(anchorId)) return el;
    bound.set(anchorId, [...(bound.get(anchorId) ?? []), el.id]);
    return { ...el, endBinding: { elementId: anchorId, focus: 0, gap: ARROW_GAP } };
  });
  const scene = elements.map((el) => {
    const arrows = isEl(el) && typeof el.id === "string" ? bound.get(el.id) : undefined;
    if (!isEl(el) || !arrows) return el;
    const list = Array.isArray(el.boundElements) ? (el.boundElements as unknown[]) : [];
    return changedElement(el, { boundElements: [...list, ...arrows.map((id) => ({ type: "arrow", id }))] });
  });
  return [...scene, ...added];
}
