import { changedElement } from "./element-update";
import { graphElements } from "./extract";
import { layoutBoxes, type BoxEdge, type BoxNode, type BoxShape } from "./layout";
import { elementsById, isMarker } from "./markers";

/**
 * Tidy up: lays the drawn design out left to right with the reference diagrams' layout engine (see
 * `layoutBoxes`), as a pure function of the scene's elements (framework-free).
 *
 * - The nodes and edges are the graph extraction's (component shapes, generic shapes with a label,
 *   arrows bound to nodes at both ends; see `graphElements`). Nodes keep their size and look; the
 *   layout's top-left corner goes where the drawing's was.
 * - Edges get the routed points, from outline to outline, with their bindings kept (focused on the
 *   shapes' middles, as the routes are). Elbow arrows become plain ones. An edge's label goes to its new
 *   middle, where Excalidraw puts it.
 * - Bound text moves with its container. Free text whose centre is inside a node or within 40 units of
 *   it moves with that node, as does anything else drawn entirely inside a node, and an arrow bound at one
 *   end moves with what it is bound to. An arrow bound at both ends, not an edge, keeps both ends where
 *   they were on what they are bound to. A "?" note (see markers.ts) moves with the shape it is about.
 * - A frame around nodes stays around them: its nodes are laid out together, and the frame is fitted
 *   around everything in it (what else is in it keeps its place relative to the frame's corner).
 * - Everything else keeps its arrangement and moves below the layout, to its left edge.
 *
 * Deleted elements are left as they are. Moved elements are copies with their version bumped; the input
 * is never changed.
 */

type El = Record<string, unknown>;

interface Point {
  x: number;
  y: number;
}

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Free text whose centre is this close to a node (scene units) moves with it. */
const NEAR_NODE = 40;
/** Hand-drawn labels are larger and unwrapped: room a little looser than the reference drawings'. */
const SPACING = { nodesep: 48, ranksep: 64, edgesep: 24 };
/** Between the layout and what goes below it. */
const REST_GAP = 80;
/** Around what a frame holds, beyond the layout's own room around its nodes. */
const FRAME_PADDING = 16;
/** An edge's ends sit on its shapes' outlines; Excalidraw keeps a bound end at least this far off. */
const BINDING_GAP = 1;
/** Excalidraw's proportional roundness, its default for arrows. */
const ROUND_ARROW = { type: 2 };
const EPSILON = 1e-6;

const isEl = (v: unknown): v is El => typeof v === "object" && v !== null;
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const boundId = (binding: unknown): string | undefined => (isEl(binding) ? str(binding.elementId) : undefined);
const isFrame = (el: El | undefined) => el?.type === "frame" || el?.type === "magicframe";

function relativePoints(el: El): [number, number][] | null {
  if (!Array.isArray(el.points)) return null;
  const points = el.points.filter(
    (p): p is [number, number] => Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number",
  );
  return points.length ? points : null;
}

function absolutePoints(el: El): Point[] {
  return (relativePoints(el) ?? []).map(([px, py]) => ({ x: num(el.x) + px, y: num(el.y) + py }));
}

const pointBounds = (points: readonly Point[]): Bounds => ({
  minX: Math.min(...points.map((p) => p.x)),
  minY: Math.min(...points.map((p) => p.y)),
  maxX: Math.max(...points.map((p) => p.x)),
  maxY: Math.max(...points.map((p) => p.y)),
});

/** An element's box: its points' for lines, arrows and freehand drawing. */
function boundsOf(el: El): Bounds {
  const points = absolutePoints(el);
  if (points.length) return pointBounds(points);
  const x = num(el.x);
  const y = num(el.y);
  return { minX: x, minY: y, maxX: x + num(el.width), maxY: y + num(el.height) };
}

const shift = (b: Bounds, d: Point): Bounds => ({ minX: b.minX + d.x, minY: b.minY + d.y, maxX: b.maxX + d.x, maxY: b.maxY + d.y });
const grow = (b: Bounds, by: number): Bounds => ({ minX: b.minX - by, minY: b.minY - by, maxX: b.maxX + by, maxY: b.maxY + by });
const union = (boxes: readonly Bounds[]): Bounds => ({
  minX: Math.min(...boxes.map((b) => b.minX)),
  minY: Math.min(...boxes.map((b) => b.minY)),
  maxX: Math.max(...boxes.map((b) => b.maxX)),
  maxY: Math.max(...boxes.map((b) => b.maxY)),
});
const area = (b: Bounds) => (b.maxX - b.minX) * (b.maxY - b.minY);
const contains = (outer: Bounds, inner: Bounds) =>
  inner.minX >= outer.minX && inner.minY >= outer.minY && inner.maxX <= outer.maxX && inner.maxY <= outer.maxY;
const distanceTo = (p: Point, b: Bounds) =>
  Math.hypot(Math.max(b.minX - p.x, 0, p.x - b.maxX), Math.max(b.minY - p.y, 0, p.y - b.maxY));
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });

/** Where Excalidraw puts an arrow's label: its middle point, or the middle of its middle segment. */
function middleOf(points: readonly Point[]): Point {
  const n = points.length;
  if (n % 2 === 1) return points[(n - 1) / 2];
  const [a, b] = [points[n / 2 - 1], points[n / 2]];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** The box a turned shape takes up, so the layout keeps it clear of its neighbours. */
function turnedSize(el: El): { width: number; height: number } {
  const angle = num(el.angle);
  const [w, h] = [num(el.width), num(el.height)];
  if (!angle) return { width: w, height: h };
  const [c, s] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
  return { width: w * c + h * s, height: w * s + h * c };
}

const outline = (type: unknown): BoxShape => (type === "ellipse" ? "ellipse" : type === "diamond" ? "diamond" : "rectangle");

/** How an element is moved. */
type Plan =
  /** A node: placed by the layout. */
  | { kind: "node" }
  /** A frame around nodes: fitted around what it holds. */
  | { kind: "frame" }
  /** An edge: given its routed points. */
  | { kind: "edge" }
  /** An arrow bound at both ends to things that move apart: each end goes with its own. */
  | { kind: "split"; start: string; end: string }
  /** The label of an edge or of a split arrow: put at its arrow's new middle. */
  | { kind: "label"; arrow: string }
  /** Moved as a whole, as `root` is (a node, a frame around nodes, or the rest). */
  | { kind: "follow"; root: string };

/** The root of everything that moves below the layout. */
const REST = "\u0000rest";

export function tidyElements(elements: readonly unknown[]): unknown[] | null {
  const graph = graphElements(elements);
  if (!graph.nodes.length) return null;

  const all = elementsById(elements);
  const live = elements.filter((e): e is El => isEl(e) && e.isDeleted !== true && typeof e.id === "string");
  const byId = new Map(live.map((el) => [el.id as string, el]));
  const get = (id: string) => byId.get(id)!;
  const nodeIds = graph.nodes.map((n) => n.elementId);
  const isNode = new Set(nodeIds);
  const edges = new Map(graph.edges.map((e) => [e.arrowId, e]));

  const boundText = new Map<string, El>();
  for (const el of live) {
    const container = str(el.containerId);
    if (el.type === "text" && container && byId.has(container) && !boundText.has(container)) boundText.set(container, el);
  }
  const frameOf = (el: El): string | undefined => {
    const id = str(el.frameId);
    return id && isFrame(byId.get(id)) ? id : undefined;
  };
  // Frames around nodes: their nodes are laid out together.
  const frameNodes = new Map<string, string[]>();
  for (const id of nodeIds) {
    const frame = frameOf(get(id));
    if (frame) frameNodes.set(frame, [...(frameNodes.get(frame) ?? []), id]);
  }

  // The layout, in its own coordinates (moved into place further down).
  const layout = layoutBoxes(
    nodeIds.map((id): BoxNode => ({ id, shape: outline(get(id).type), ...turnedSize(get(id)) })),
    graph.edges.map((e): BoxEdge => {
      const label = boundText.get(e.arrowId);
      return label ? { from: e.from, to: e.to, label: { width: num(label.width), height: num(label.height) } } : e;
    }),
    "LR",
    { spacing: SPACING, groups: [...frameNodes].map(([id, children]) => ({ id, children })) },
  );
  /** How far each node and frame around nodes moves, in the layout's coordinates. */
  const laidOut = new Map<string, Point>();
  for (const id of nodeIds) {
    const el = get(id);
    const box = layout.nodes[id];
    laidOut.set(id, {
      x: box.x + box.width / 2 - num(el.width) / 2 - num(el.x),
      y: box.y + box.height / 2 - num(el.height) / 2 - num(el.y),
    });
  }
  for (const frame of frameNodes.keys()) {
    const box = layout.groups[frame];
    laidOut.set(frame, { x: box.x - num(get(frame).x), y: box.y - num(get(frame).y) });
  }
  // Routes from each arrow's start to its end (an edge drawn backwards runs against the layout's direction).
  const routes = new Map<string, Point[]>();
  graph.edges.forEach((e, i) => {
    const route = layout.edges[i];
    routes.set(e.arrowId, boundId(get(e.arrowId).startBinding) === e.from ? route : [...route].reverse());
  });

  // The node something goes with: free text whose centre is inside a node or near it, anything else
  // drawn entirely inside one (the innermost).
  const nodeBounds = new Map(nodeIds.map((id) => [id, boundsOf(get(id))]));
  const nodeFor = (el: El, candidates: readonly string[]): string | undefined => {
    if (isFrame(el) || el.type === "selection") return undefined;
    const own = boundsOf(el);
    let best: { id: string; distance: number; area: number } | undefined;
    for (const id of candidates) {
      const node = nodeBounds.get(id)!;
      let distance: number;
      if (el.type === "text") {
        distance = distanceTo({ x: (own.minX + own.maxX) / 2, y: (own.minY + own.maxY) / 2 }, node);
        if (distance > NEAR_NODE) continue;
      } else {
        if (!contains(node, own)) continue;
        distance = 0;
      }
      if (!best || distance < best.distance || (distance === best.distance && area(node) < best.area)) {
        best = { id, distance, area: area(node) };
      }
    }
    return best?.id;
  };
  const markerAnchor = (marker: El): string | undefined => {
    for (const el of live) {
      if (el.type !== "arrow" || !isMarker(el, all) || boundId(el.startBinding) !== marker.id) continue;
      const end = boundId(el.endBinding);
      if (end && byId.has(end) && !isMarker(get(end), all)) return end;
    }
    const remembered = isEl(marker.customData) ? str(marker.customData.anchorId) : undefined;
    return remembered && byId.has(remembered) && !isMarker(get(remembered), all) ? remembered : undefined;
  };

  /** What an element goes with: another element's id, or REST; null for the layout's own elements and split arrows. */
  const ownerOf = (el: El): string | null => {
    const id = el.id as string;
    if (isNode.has(id) || frameNodes.has(id) || edges.has(id)) return null;
    const container = str(el.containerId);
    if (el.type === "text" && container && byId.has(container)) return container;
    if (isMarker(el, all) && el.type !== "arrow") return markerAnchor(el) ?? REST;
    if (el.type === "arrow") {
      const [start, end] = [boundId(el.startBinding), boundId(el.endBinding)].map((b) => (b && byId.has(b) ? b : undefined));
      if (start && end && start !== end) return null;
      if (start ?? end) return (start ?? end)!;
    }
    const frame = frameOf(el);
    if (frame) return frameNodes.has(frame) ? (nodeFor(el, frameNodes.get(frame)!) ?? frame) : frame;
    if (isFrame(el)) return REST;
    return nodeFor(el, nodeIds) ?? REST;
  };

  // Follow each element's owners to what moves it: a node, a frame around nodes, the rest, or an arrow
  // that is rerouted (then it is that arrow's label).
  const plans = new Map<string, Plan>();
  /** What moves an arrow's end: the node or frame around nodes it goes with, else the rest. */
  const rootOfEnd = (id: string): string => {
    const plan = planOf(id);
    return plan.kind === "follow" ? plan.root : plan.kind === "node" || plan.kind === "frame" ? id : REST;
  };
  const planOf = (id: string, seen: Set<string> = new Set()): Plan => {
    const known = plans.get(id);
    if (known) return known;
    const el = get(id);
    let plan: Plan;
    if (isNode.has(id)) plan = { kind: "node" };
    else if (frameNodes.has(id)) plan = { kind: "frame" };
    else if (edges.has(id)) plan = { kind: "edge" };
    else {
      const owner = ownerOf(el);
      if (owner === null) {
        // Bound at both ends; when both ends go one way, it moves as a whole.
        const [start, end] = [boundId(el.startBinding)!, boundId(el.endBinding)!];
        const [from, to] = [rootOfEnd(start), rootOfEnd(end)];
        plan = from === to ? { kind: "follow", root: from } : { kind: "split", start, end };
      } else if (owner === REST || seen.has(owner)) {
        plan = { kind: "follow", root: REST };
      } else {
        seen.add(id);
        const up = planOf(owner, seen);
        if (up.kind === "follow") plan = up;
        else if (up.kind === "node" || up.kind === "frame") plan = { kind: "follow", root: owner };
        else if (el.type === "text") plan = { kind: "label", arrow: owner };
        // Only labels are bound to arrows; anything else on one moves with the rest.
        else plan = { kind: "follow", root: REST };
      }
    }
    plans.set(id, plan);
    return plan;
  };
  for (const el of live) planOf(el.id as string);

  // The laid-out part, in the layout's coordinates.
  const labelBox = (label: El, points: readonly Point[]): Bounds => {
    const mid = middleOf(points);
    const [w, h] = [num(label.width), num(label.height)];
    return { minX: mid.x - w / 2, minY: mid.y - h / 2, maxX: mid.x + w / 2, maxY: mid.y + h / 2 };
  };
  const laidOutBounds = (id: string): Bounds | null => {
    const el = get(id);
    const plan = plans.get(id)!;
    switch (plan.kind) {
      case "node": {
        const box = layout.nodes[id];
        return { minX: box.x, minY: box.y, maxX: box.x + box.width, maxY: box.y + box.height };
      }
      case "edge":
        return pointBounds(routes.get(id)!);
      case "label":
        return edges.has(plan.arrow) ? labelBox(el, routes.get(plan.arrow)!) : null;
      case "follow":
        return plan.root === REST ? null : shift(boundsOf(el), laidOut.get(plan.root)!);
      default:
        return null;
    }
  };
  // Each frame around nodes, fitted around the layout's room for its nodes and everything in it.
  const frameBoxes = new Map<string, Bounds>();
  for (const frame of frameNodes.keys()) {
    const group = layout.groups[frame];
    const held = live.filter((el) => frameOf(el) === frame).flatMap((el) => laidOutBounds(el.id as string) ?? []);
    frameBoxes.set(
      frame,
      union([
        { minX: group.x, minY: group.y, maxX: group.x + group.width, maxY: group.y + group.height },
        ...held.map((b) => grow(b, FRAME_PADDING)),
      ]),
    );
  }
  const laidOutParts = live.flatMap((el) => {
    const id = el.id as string;
    return frameBoxes.get(id) ?? laidOutBounds(id) ?? [];
  });
  const layoutArea = union(laidOutParts);
  const drawing = union(live.map(boundsOf));
  const offset = { x: drawing.minX - layoutArea.minX, y: drawing.minY - layoutArea.minY };
  const placed = shift(layoutArea, offset);

  // The rest goes below, to the layout's left edge, keeping its arrangement.
  const rest = live.filter((el) => {
    const plan = plans.get(el.id as string)!;
    return plan.kind === "follow" && plan.root === REST;
  });
  const restArea = rest.length ? union(rest.map(boundsOf)) : null;
  const restMove = restArea
    ? { x: placed.minX - restArea.minX, y: placed.maxY + REST_GAP - restArea.minY }
    : { x: 0, y: 0 };
  const moveOf = (root: string): Point => (root === REST ? restMove : add(laidOut.get(root)!, offset));
  const endMove = (id: string): Point => moveOf(rootOfEnd(id));

  /** Each element's new geometry (and, for edges, what else changes). */
  const changesOf = (el: El, newPoints: Map<string, Point[]>): Record<string, unknown> => {
    const id = el.id as string;
    const plan = plans.get(id)!;
    switch (plan.kind) {
      case "node":
      case "follow": {
        const d = plan.kind === "node" ? moveOf(id) : moveOf(plan.root);
        return { x: num(el.x) + d.x, y: num(el.y) + d.y };
      }
      case "frame": {
        const box = shift(frameBoxes.get(id)!, offset);
        return { x: box.minX, y: box.minY, width: box.maxX - box.minX, height: box.maxY - box.minY };
      }
      case "edge":
      case "split": {
        const points = newPoints.get(id)!;
        const { x, y } = points[0];
        const relative = points.map((p) => [p.x - x, p.y - y]);
        const xs = relative.map((p) => p[0]);
        const ys = relative.map((p) => p[1]);
        const geometry = {
          x,
          y,
          points: relative,
          width: Math.max(...xs) - Math.min(...xs),
          height: Math.max(...ys) - Math.min(...ys),
        };
        if (plan.kind === "split") return geometry;
        // Plain bindings (an elbow arrow's fixed point goes), aimed at the shapes' middles as the routes are.
        const binding = (b: unknown) => {
          if (!isEl(b)) return b;
          const kept: El = { ...b, focus: 0, gap: BINDING_GAP };
          delete kept.fixedPoint;
          return kept;
        };
        return {
          ...geometry,
          startBinding: binding(el.startBinding),
          endBinding: binding(el.endBinding),
          elbowed: false,
          ...(el.elbowed === true ? { roundness: ROUND_ARROW } : {}),
          fixedSegments: undefined,
          startIsSpecial: undefined,
          endIsSpecial: undefined,
        };
      }
      case "label": {
        const mid = middleOf(newPoints.get(plan.arrow)!);
        return { x: mid.x - num(el.width) / 2, y: mid.y - num(el.height) / 2 };
      }
    }
  };

  // New points of the rerouted arrows: edges get their routes; a split arrow's points each move by a
  // blend of its two ends' moves, by how far along the arrow they are.
  const newPoints = new Map<string, Point[]>();
  for (const [id, plan] of plans) {
    if (plan.kind === "edge") newPoints.set(id, routes.get(id)!.map((p) => add(p, offset)));
    if (plan.kind !== "split") continue;
    const points = absolutePoints(get(id));
    const [from, to] = [endMove(plan.start), endMove(plan.end)];
    const lengths = points.map((p, i) => (i ? Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0));
    const total = lengths.reduce((sum, l) => sum + l, 0);
    let along = 0;
    newPoints.set(
      id,
      points.map((p, i) => {
        along += lengths[i];
        const t = total > 0 ? along / total : i / Math.max(1, points.length - 1);
        return { x: p.x + from.x + (to.x - from.x) * t, y: p.y + from.y + (to.y - from.y) * t };
      }),
    );
  }

  return elements.map((el) => {
    if (!isEl(el) || el.isDeleted === true || typeof el.id !== "string" || !plans.has(el.id)) return el;
    const changes = changesOf(el, newPoints);
    const differs = Object.entries(changes).some(([key, value]) => !same(el[key], value));
    return differs ? changedElement(el, changes) : el;
  });
}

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
