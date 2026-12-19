import { changedElement } from "./element-update";
import {
  absolutePoints,
  add,
  boundsOf,
  centre,
  grow,
  heightOf,
  isEl,
  num,
  pointBounds,
  shift,
  union,
  widthOf,
  type Bounds,
  type El,
  type Point,
} from "./geometry";
import { layoutBoxes, type BoxEdge, type BoxMargin, type BoxNode, type BoxShape } from "./layout";
import { besideArea, isClear, noteArrowEnds, noteObstacles, spotNear, stackNotes } from "./markers";
import { boundId, planTidy, REST, type Plan } from "./tidy-plan";

/**
 * Tidy up: lays the drawn design out left to right with the reference diagrams' layout engine (see
 * `layoutBoxes`), as a pure function of the scene's elements (framework-free).
 *
 * - The nodes and edges are the graph extraction's (component shapes, generic shapes with a label,
 *   arrows bound to nodes at both ends; see `graphElements`), and the shapes joined to them by arrows
 *   that are no nodes (an unlabelled box, an image; see planTidy), laid out with them but never graded.
 *   Nodes keep their size and look; the layout's top-left corner goes where the drawing's was.
 * - What goes with a node moves with it, and the layout keeps room for it so it lands on nothing else:
 *   free text whose centre is inside the node or within 40 units of it, anything else drawn entirely
 *   inside it, an arrow bound at one end to it. So does anything in a frame around nodes (with the
 *   nearest of them).
 * - A group (Excalidraw's `groupIds`) stays together: what is grouped with a node moves with it, a
 *   group without a node moves as one block (with a node when it is drawn inside one, else with the rest).
 * - Edges get the routed points, from outline to outline, with their bindings kept (focused on the
 *   shapes' middles, as the routes are). Elbow arrows become plain ones. An edge's label goes to its new
 *   middle, where the layout made room for it and where Excalidraw puts it.
 * - Bound text moves with its container. An arrow bound at both ends, not an edge, keeps both ends where
 *   they were on what they are bound to (and is no longer elbowed).
 * - A frame around nodes stays around them and what goes with them, with room above it for its name.
 * - A "?" note (see markers.ts) is not part of the layout: it keeps its place next to the shape it is
 *   about when that place is still clear, and moves to the first clear spot next to it otherwise. A note
 *   about nothing is stacked right of the layout. A note's arrow is drawn again between note and shape.
 * - Everything else keeps its arrangement and moves below the layout, to its left edge.
 *
 * Deleted elements are left as they are. Moved elements are copies with their version bumped; the input
 * is never changed.
 */

/** Hand-drawn labels are larger and unwrapped: room a little looser than the reference drawings'. */
const SPACING = { nodesep: 48, ranksep: 64, edgesep: 24 };
/** Between the layout and what goes below it. */
const REST_GAP = 80;
/** Around what a frame holds. */
const FRAME_PADDING = 16;
/**
 * Room kept above a frame for its name. Excalidraw draws the name 14px tall, just above the frame, at
 * the same size whatever the zoom: this keeps it clear of the shape above at 100%, with some to spare.
 */
export const FRAME_TITLE_ROOM = 28;
/** An edge's ends sit on its shapes' outlines; Excalidraw keeps a bound end at least this far off. */
const BINDING_GAP = 1;
/** Excalidraw's proportional roundness, its default for arrows. */
const ROUND_ARROW = { type: 2 };
const EPSILON = 1e-6;

/** Where Excalidraw puts an arrow's label: its middle point, or the middle of its middle segment. */
function middleOf(points: readonly Point[]): Point {
  const n = points.length;
  if (n % 2 === 1) return points[(n - 1) / 2];
  const [a, b] = [points[n / 2 - 1], points[n / 2]];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** The box a shape takes up, turned as it is, around its middle: what the layout keeps clear. */
function nodeBox(el: El): Bounds {
  const angle = num(el.angle);
  const [w, h] = [num(el.width), num(el.height)];
  const [c, s] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
  const [tw, th] = angle ? [w * c + h * s, w * s + h * c] : [w, h];
  const mid = { x: num(el.x) + w / 2, y: num(el.y) + h / 2 };
  return { minX: mid.x - tw / 2, minY: mid.y - th / 2, maxX: mid.x + tw / 2, maxY: mid.y + th / 2 };
}

const outline = (type: unknown): BoxShape => (type === "ellipse" ? "ellipse" : type === "diamond" ? "diamond" : "rectangle");

/** A tidied scene, and what to show of it. */
export interface TidyResult {
  elements: unknown[];
  /** The ids of the laid-out part and its notes: what the view fits to (the rest is left out). */
  focus: string[];
}

/** The scene laid out (see above), or null when there is nothing to lay out. */
export function tidyElements(elements: readonly unknown[]): unknown[] | null {
  return tidyScene(elements)?.elements ?? null;
}

export function tidyScene(elements: readonly unknown[]): TidyResult | null {
  const plan = planTidy(elements);
  if (!plan) return null;
  const { byId, plans, frameNodes, frameOfNode, boundText, rootOfEnd } = plan;
  const get = (id: string) => byId.get(id)!;
  const live = [...byId.values()];
  const planOf = (id: string) => plans.get(id)!;
  const nodeIds = plan.nodes;

  // Each node with what goes with it: the layout keeps room for all of it (and, in a frame, for the
  // frame's padding and name).
  const followers = new Map<string, El[]>(nodeIds.map((id) => [id, []]));
  for (const el of live) {
    const p = planOf(el.id as string);
    if (p.kind === "follow" && followers.has(p.root)) followers.get(p.root)!.push(el);
  }
  const boxes = new Map(nodeIds.map((id) => [id, nodeBox(get(id))]));
  /** Each node's footprint: its box and what goes with it, where they are now. */
  const footprints = new Map(nodeIds.map((id) => [id, union([boxes.get(id)!, ...followers.get(id)!.map(boundsOf)])]));
  const marginOf = (id: string): BoxMargin => {
    const [own, all] = [boxes.get(id)!, footprints.get(id)!];
    const m = { top: own.minY - all.minY, right: all.maxX - own.maxX, bottom: all.maxY - own.maxY, left: own.minX - all.minX };
    if (!frameOfNode.has(id)) return m;
    const pad = FRAME_PADDING;
    return { top: m.top + pad + FRAME_TITLE_ROOM, right: m.right + pad, bottom: m.bottom + pad, left: m.left + pad };
  };

  const layout = layoutBoxes(
    nodeIds.map((id): BoxNode => {
      const b = boxes.get(id)!;
      const margin = marginOf(id);
      const none = Object.values(margin).every((v) => v <= EPSILON);
      return { id, shape: outline(get(id).type), width: widthOf(b), height: heightOf(b), ...(none ? {} : { margin }) };
    }),
    plan.edges.map((e): BoxEdge => {
      const label = boundText.get(e.arrowId);
      return label ? { from: e.from, to: e.to, label: { width: num(label.width), height: num(label.height) } } : e;
    }),
    "LR",
    { spacing: SPACING, groups: [...frameNodes].map(([id, children]) => ({ id, children })) },
  );

  // How far each node moves, in the layout's coordinates (moved into place further down).
  const moves = new Map<string, Point>();
  for (const id of nodeIds) {
    const [from, to] = [centre(boxes.get(id)!), layout.nodes[id]];
    moves.set(id, { x: to.x + to.width / 2 - from.x, y: to.y + to.height / 2 - from.y });
  }
  // Each frame around nodes, fitted around its nodes and what goes with them (its name above it is in
  // the layout's room, see marginOf).
  const frameBoxes = new Map<string, Bounds>();
  for (const [frame, members] of frameNodes) {
    const fitted = union(members.map((id) => grow(shift(footprints.get(id)!, moves.get(id)!), FRAME_PADDING)));
    frameBoxes.set(frame, fitted);
    moves.set(frame, { x: fitted.minX - num(get(frame).x), y: fitted.minY - num(get(frame).y) });
  }
  // Routes from each arrow's start to its end (an edge drawn backwards runs against the layout's direction),
  // and each edge label's place.
  const routes = new Map<string, Point[]>();
  const labelAt = new Map<string, Point>();
  plan.edges.forEach((e, i) => {
    const route = layout.edges[i];
    routes.set(e.arrowId, boundId(get(e.arrowId).startBinding) === e.from ? route : [...route].reverse());
    const at = layout.labels[i];
    if (at) labelAt.set(e.arrowId, at);
  });

  // The laid-out part, in the layout's coordinates: its elements' new boxes.
  const labelBox = (label: El, at: Point): Bounds => {
    const [w, h] = [num(label.width), num(label.height)];
    return { minX: at.x - w / 2, minY: at.y - h / 2, maxX: at.x + w / 2, maxY: at.y + h / 2 };
  };
  const laidOutBounds = (el: El): Bounds | null => {
    const id = el.id as string;
    const p = planOf(id);
    switch (p.kind) {
      case "node":
        return shift(boundsOf(el), moves.get(id)!);
      case "frame":
        return frameBoxes.get(id)!;
      case "edge":
        return pointBounds(routes.get(id)!);
      case "label":
        return labelAt.has(p.arrow) ? labelBox(el, labelAt.get(p.arrow)!) : null;
      case "follow":
        return moves.has(p.root) ? shift(boundsOf(el), moves.get(p.root)!) : null;
      default:
        return null;
    }
  };
  const layoutArea = union(live.flatMap((el) => laidOutBounds(el) ?? []));
  // The layout's top-left corner goes where the drawing's was (notes placed by tidy left out, so running
  // it again changes nothing).
  const placedByTidy = (el: El) => {
    const p = planOf(el.id as string);
    return p.kind === "note" || p.kind === "noteArrow" || (p.kind === "follow" && planOf(p.root)?.kind === "note");
  };
  const drawing = union(live.filter((el) => !placedByTidy(el)).map(boundsOf));
  const offset = { x: drawing.minX - layoutArea.minX, y: drawing.minY - layoutArea.minY };
  const placed = shift(layoutArea, offset);

  // The rest goes below, to the layout's left edge, keeping its arrangement.
  const rest = live.filter((el) => {
    const p = planOf(el.id as string);
    return p.kind === "follow" && p.root === REST;
  });
  const restArea = rest.length ? union(rest.map(boundsOf)) : null;
  const restMove = restArea ? { x: placed.minX - restArea.minX, y: placed.maxY + REST_GAP - restArea.minY } : { x: 0, y: 0 };
  const finalMoves = new Map<string, Point>([[REST, restMove]]);
  for (const [id, d] of moves) finalMoves.set(id, add(d, offset));

  // Everything but the notes, placed.
  const changes = new Map<string, Record<string, unknown>>();
  for (const el of live) {
    const id = el.id as string;
    const p = planOf(id);
    const change = placeChange(el, p, { finalMoves, frameBoxes, routes, labelAt, offset });
    if (change) changes.set(id, change);
  }

  // The notes, next to their shapes, clear of everything else and of each other.
  const notes = live.filter((el) => planOf(el.id as string).kind === "note");
  if (notes.length) {
    const others = live.filter((el) => !placedByTidy(el) && planOf(el.id as string).kind !== "split");
    const obstacles = noteObstacles(others.map((el) => withChange(el, changes.get(el.id as string))));
    const unanchored: El[] = [];
    for (const note of notes) {
      const { anchor } = planOf(note.id as string) as Extract<Plan, { kind: "note" }>;
      if (!anchor) {
        unanchored.push(note);
        continue;
      }
      const shape = withChange(get(anchor), changes.get(anchor));
      const kept = shift(boundsOf(note), finalMoves.get(rootOfEnd(anchor)) ?? { x: 0, y: 0 });
      const size = { width: num(note.width), height: num(note.height) };
      const spot = isClear(obstacles, kept) ? kept : spotNear(boundsOf(shape), size, obstacles);
      if (!spot) {
        unanchored.push(note);
        continue;
      }
      obstacles.boxes.push(spot);
      finalMoves.set(note.id as string, { x: spot.minX - num(note.x), y: spot.minY - num(note.y) });
    }
    const sizes = unanchored.map((note) => ({ width: num(note.width), height: num(note.height) }));
    stackNotes(sizes, besideArea(placed), obstacles).forEach((spot, i) => {
      const note = unanchored[i];
      finalMoves.set(note.id as string, { x: spot.minX - num(note.x), y: spot.minY - num(note.y) });
    });
  }
  for (const el of live) {
    const id = el.id as string;
    const p = planOf(id);
    if (p.kind === "note" || (p.kind === "follow" && planOf(p.root)?.kind === "note")) {
      const d = finalMoves.get(p.kind === "note" ? id : p.root)!;
      changes.set(id, { x: num(el.x) + d.x, y: num(el.y) + d.y });
    } else if (p.kind === "noteArrow") {
      const note = withChange(get(p.note), changes.get(p.note));
      const shape = withChange(get(p.anchor), changes.get(p.anchor));
      changes.set(id, polyline(noteArrowEnds(boundsOf(note), shape)));
    } else if (p.kind === "split") {
      changes.set(id, splitChange(el, finalMoves.get(rootOfEnd(p.start))!, finalMoves.get(rootOfEnd(p.end))!));
    }
  }
  // Split arrows' labels, at their arrows' new middles.
  for (const el of live) {
    const p = planOf(el.id as string);
    if (p.kind !== "label" || planOf(p.arrow).kind !== "split") continue;
    const mid = middleOf(absolutePoints(withChange(get(p.arrow), changes.get(p.arrow))));
    changes.set(el.id as string, { x: mid.x - num(el.width) / 2, y: mid.y - num(el.height) / 2 });
  }

  const focus = live
    .filter((el) => {
      const p = planOf(el.id as string);
      if (p.kind === "split") return false;
      if (p.kind === "label") return planOf(p.arrow).kind !== "split";
      return !(p.kind === "follow" && p.root === REST);
    })
    .map((el) => el.id as string);

  const out = elements.map((el) => {
    if (!isEl(el) || el.isDeleted === true || typeof el.id !== "string") return el;
    const change = changes.get(el.id);
    if (!change) return el;
    const differs = Object.entries(change).some(([key, value]) => !same(el[key], value));
    return differs ? changedElement(el, change) : el;
  });
  return { elements: out, focus };
}

interface Placement {
  finalMoves: ReadonlyMap<string, Point>;
  frameBoxes: ReadonlyMap<string, Bounds>;
  routes: ReadonlyMap<string, Point[]>;
  labelAt: ReadonlyMap<string, Point>;
  offset: Point;
}

/** An element's new geometry from its plan; null for what is placed afterwards (notes, split arrows). */
function placeChange(el: El, p: Plan, { finalMoves, frameBoxes, routes, labelAt, offset }: Placement) {
  const id = el.id as string;
  switch (p.kind) {
    case "node":
    case "follow": {
      const d = finalMoves.get(p.kind === "node" ? id : p.root);
      return d ? { x: num(el.x) + d.x, y: num(el.y) + d.y } : null;
    }
    case "frame": {
      const b = shift(frameBoxes.get(id)!, offset);
      return { x: b.minX, y: b.minY, width: widthOf(b), height: heightOf(b) };
    }
    case "edge":
      return {
        ...polyline(routes.get(id)!.map((pt) => add(pt, offset))),
        // Plain bindings (an elbow arrow's fixed point goes), aimed at the shapes' middles as the routes are.
        startBinding: plainBinding(el.startBinding, true),
        endBinding: plainBinding(el.endBinding, true),
        elbowed: false,
        ...unelbowed(el),
      };
    case "label": {
      const at = labelAt.get(p.arrow);
      if (!at) return null;
      const mid = add(at, offset);
      return { x: mid.x - num(el.width) / 2, y: mid.y - num(el.height) / 2 };
    }
    default:
      return null;
  }
}

/**
 * An arrow bound at both ends to things that moved apart: each point moves by a blend of its ends' moves.
 * An elbow arrow becomes a straight one between its moved ends (its right angles would not survive).
 */
function splitChange(el: El, from: Point, to: Point): Record<string, unknown> {
  const all = absolutePoints(el);
  const points = el.elbowed === true ? [all[0], all[all.length - 1]] : all;
  const lengths = points.map((pt, i) => (i ? Math.hypot(pt.x - points[i - 1].x, pt.y - points[i - 1].y) : 0));
  const total = lengths.reduce((sum, l) => sum + l, 0);
  let along = 0;
  const moved = points.map((pt, i) => {
    along += lengths[i];
    const t = total > 0 ? along / total : i / Math.max(1, points.length - 1);
    return { x: pt.x + from.x + (to.x - from.x) * t, y: pt.y + from.y + (to.y - from.y) * t };
  });
  return {
    ...polyline(moved),
    startBinding: plainBinding(el.startBinding, false),
    endBinding: plainBinding(el.endBinding, false),
    ...unelbowed(el),
  };
}

/** An arrow's geometry for absolute points: x and y at its first point, the rest relative to it. */
function polyline(points: readonly Point[]): Record<string, unknown> {
  const { x, y } = points[0];
  const relative = points.map((pt) => [pt.x - x, pt.y - y]);
  const xs = relative.map((pt) => pt[0]);
  const ys = relative.map((pt) => pt[1]);
  return { x, y, points: relative, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/** A binding without an elbow arrow's fixed point; aimed at the middle (`centred`) for a routed edge. */
function plainBinding(binding: unknown, centred: boolean): unknown {
  if (!isEl(binding)) return binding;
  const kept: El = centred ? { ...binding, focus: 0, gap: BINDING_GAP } : { ...binding };
  delete kept.fixedPoint;
  return kept;
}

/** What makes an elbow arrow a plain, rounded one (nothing for an arrow that is not elbowed). */
function unelbowed(el: El): Record<string, unknown> {
  if (el.elbowed !== true) return {};
  return { elbowed: false, roundness: ROUND_ARROW, fixedSegments: undefined, startIsSpecial: undefined, endIsSpecial: undefined };
}

/** The element as it will be once `change` is applied (for reading its new geometry). */
const withChange = (el: El, change: Record<string, unknown> | undefined): El => (change ? { ...el, ...change } : el);

/** Equal values, numbers within a rounding error (arrays and objects compared deeply). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= EPSILON;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (isEl(a) && isEl(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((key) => same(a[key], b[key]));
  }
  return a === b;
}

