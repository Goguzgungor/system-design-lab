import { Graph as DagreGraph, layout } from "@dagrejs/dagre";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import { COMPONENT_CATEGORY_BY_ID, COMPONENT_NAME_BY_ID } from "@/lib/content/constants";
import type { Graph } from "@/lib/content/schema";
import { shapeFor, type Shape } from "./styles";
import { componentSkeleton } from "./skeletons";
import { wrapText } from "./text";

export type Direction = Graph["direction"];

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

export interface LayoutOptions {
  /**
   * Lays the graph out in this direction instead of its own. Opt-in: the inline reference diagram
   * turns a wide LR graph top-to-bottom when its column is too narrow; a canvas that can pan
   * keeps the graph's own direction by leaving this out.
   */
  direction?: Direction;
}

/** Font size of every label in a reference drawing, on shapes and on arrows. */
export const LABEL_FONT_SIZE = 16;

// Excalidraw keeps bound text this far inside its container.
const BOUND_TEXT_PADDING = 5;
// Allowance for small differences between this measurement and the browser's.
const MEASURE_SLACK = 4;
// Space above and below the text in a shape.
const SHAPE_TEXT_MARGIN = 12;
const RECT_WIDTH = 140;
const RECT_MIN_HEIGHT = 64;
const ELLIPSE_WIDTH = 170;
const ELLIPSE_MIN_HEIGHT = 80;
// Arrow labels wrap at this width instead of pushing shapes apart. A label takes a rank of its own
// between the shapes it joins, so left to right it widens the drawing (narrow labels, more lines)
// and top to bottom it heightens it (wide labels, fewer lines). Excalidraw wraps arrow labels only
// past 11 font sizes (176px here), so it keeps these line breaks.
const EDGE_LABEL_MAX_WIDTH: Record<Direction, number> = { LR: 64, TB: 104 };
// Room dagre keeps around an arrow label, on top of its text (width × height). Spacing is tight (see
// SPACING), so labels get the room instead: mostly along the flow, where other arrows bend past a
// label's rank and would cross its text, and some across it, between neighbouring arrows.
const EDGE_LABEL_ROOM: Record<Direction, { width: number; height: number }> = {
  LR: { width: 36, height: 24 },
  TB: { width: 16, height: 32 },
};

// Tight enough that an arrow between neighbouring ranks stays short (its label sits near both
// ends), with room for its arrowhead; `edgesep` keeps arrows (and their labels) apart where they run
// side by side. Top to bottom, shapes of a rank sit closer together: there the drawing's width runs
// out first. Tuned on all 40 references for short arrows with no more labels crossed by other
// arrows than the looser spacing before it.
const SPACING: Record<Direction, { nodesep: number; ranksep: number; edgesep: number }> = {
  LR: { nodesep: 24, ranksep: 36, edgesep: 16 },
  TB: { nodesep: 20, ranksep: 24, edgesep: 20 },
};

/**
 * Shape that holds its label, wrapped to the shape's width, without Excalidraw growing or
 * rewrapping it: taller for more lines, wider for a word that cannot break.
 */
function shapeLayout(shape: Shape, label: string): { width: number; height: number; text: string } {
  const inset = 2 * BOUND_TEXT_PADDING + MEASURE_SLACK;
  if (shape === "ellipse") {
    // Excalidraw fits bound text in the square inscribed in the ellipse.
    const t = wrapText(label, LABEL_FONT_SIZE, Math.round((ELLIPSE_WIDTH / 2) * Math.SQRT2) - inset);
    const width = Math.max(ELLIPSE_WIDTH, Math.ceil((t.width + inset) * Math.SQRT2) + 1);
    const height = Math.ceil((t.height + 2 * BOUND_TEXT_PADDING) * Math.SQRT2) + SHAPE_TEXT_MARGIN;
    return { width, height: Math.max(ELLIPSE_MIN_HEIGHT, height), text: t.text };
  }
  const t = wrapText(label, LABEL_FONT_SIZE, RECT_WIDTH - inset);
  const width = Math.max(RECT_WIDTH, Math.ceil(t.width) + inset);
  const height = Math.ceil(t.height) + 2 * (BOUND_TEXT_PADDING + SHAPE_TEXT_MARGIN);
  return { width, height: Math.max(RECT_MIN_HEIGHT, height), text: t.text };
}

function nodeLabel(node: Graph["nodes"][number]): string {
  const base = node.label ?? COMPONENT_NAME_BY_ID[node.type];
  return node.note ? `${base}\n(${node.note})` : base;
}

const AXES = {
  TB: { main: "y", cross: "x", mainSize: "height", crossSize: "width" },
  LR: { main: "x", cross: "y", mainSize: "width", crossSize: "height" },
} as const;
// How far a rerouted arrow runs straight out of its shape, past the deepest shape of the rank.
const PORT_STUB = 14;
// Share of a shape's side that the arrows leaving or entering it spread over.
const PORT_SPREAD = 0.6;

/** Whether segment a-b passes through the box (ignoring a 2px rim, so touching does not count). */
function crossesBox(a: Point, b: Point, box: Box): boolean {
  const inset = 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  // Liang-Barsky clipping against the box.
  for (const [p, q] of [
    [-dx, a.x - (box.x + inset)],
    [dx, box.x + box.width - inset - a.x],
    [-dy, a.y - (box.y + inset)],
    [dy, box.y + box.height - inset - a.y],
  ]) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/**
 * Dagre aims every arrow at the centre of its shapes, so an arrow to a far-off rank leaves at a
 * shallow angle and can cut through a neighbour in the same rank. Such an arrow is rerouted to
 * leave (or enter) straight through the side facing the flow, spread along that side, and to turn
 * only once it is clear of the whole rank. A rerouted arrow gains one point at each end, so its
 * middle (where Excalidraw puts the label, and where dagre made room for it) stays where it was.
 */
function attachPorts(
  graph: Graph,
  direction: Direction,
  nodes: Record<string, Box>,
  shapes: Record<string, Shape>,
  routes: Point[][],
): Point[][] {
  const { main, cross, mainSize, crossSize } = AXES[direction];
  const point = (m: number, c: number): Point => (main === "y" ? { x: c, y: m } : { x: m, y: c });
  const mid = (b: Box, axis: "x" | "y") => b[axis] + b[axis === "x" ? "width" : "height"] / 2;

  // Shapes of one rank share their centre along the flow; record how far the rank reaches.
  const rankOf = (id: string) => Math.round(mid(nodes[id], main));
  const reach = new Map<number, { low: number; high: number }>();
  for (const id of Object.keys(nodes)) {
    const b = nodes[id];
    const r = reach.get(rankOf(id)) ?? { low: Infinity, high: -Infinity };
    reach.set(rankOf(id), { low: Math.min(r.low, b[main]), high: Math.max(r.high, b[main] + b[mainSize]) });
  }

  interface End {
    edge: number;
    node: string;
    /** +1: the side facing down (or right) the flow, -1: the side facing up (or left). */
    side: 1 | -1;
    /** Cross-axis position the arrow heads to from here; orders the ports along the side. */
    toward: number;
    at: "start" | "end";
    reroute: boolean;
  }
  const groups = new Map<string, End[]>();
  graph.edges.forEach((e, i) => {
    const route = routes[i];
    if (e.from === e.to) return;
    const others = Object.keys(nodes).filter((id) => id !== e.from && id !== e.to);
    const hits = (a: Point, b: Point) => others.some((id) => crossesBox(a, b, nodes[id]));
    const [first, next] = route;
    const [previous, last] = route.slice(-2);
    const ends: End[] = [
      {
        edge: i,
        node: e.from,
        side: next[main] >= mid(nodes[e.from], main) ? 1 : -1,
        toward: next[cross],
        at: "start",
        reroute: hits(first, next),
      },
      {
        edge: i,
        node: e.to,
        side: previous[main] >= mid(nodes[e.to], main) ? 1 : -1,
        toward: previous[cross],
        at: "end",
        reroute: hits(previous, last),
      },
    ];
    for (const end of ends) {
      const key = `${end.node} ${end.side}`;
      groups.set(key, [...(groups.get(key) ?? []), end]);
    }
  });

  const starts = new Map<number, Point[]>();
  const finishes = new Map<number, Point[]>();
  for (const group of groups.values()) {
    group.sort((p, q) => p.toward - q.toward);
    group.forEach((end, k) => {
      if (!end.reroute) return;
      const b = nodes[end.node];
      const c = b[cross] + b[crossSize] * ((1 - PORT_SPREAD) / 2 + (PORT_SPREAD * (k + 1)) / (group.length + 1));
      let depth = b[mainSize] / 2;
      if (shapes[end.node] === "ellipse") {
        const t = (c - mid(b, cross)) / (b[crossSize] / 2);
        depth *= Math.sqrt(Math.max(0, 1 - t * t));
      }
      const r = reach.get(rankOf(end.node))!;
      const port = point(mid(b, main) + end.side * depth, c);
      const stub = point(end.side === 1 ? r.high + PORT_STUB : r.low - PORT_STUB, c);
      if (end.at === "start") starts.set(end.edge, [port, stub]);
      else finishes.set(end.edge, [stub, port]);
    });
  }

  const half = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  return routes.map((route, i) => {
    const start = starts.get(i);
    const finish = finishes.get(i);
    if (!start && !finish) return route;
    const out = [...(start ?? [route[0]]), ...route.slice(1, -1), ...(finish ?? [route[route.length - 1]])];
    // The other end gains a point too, halfway along its segment, so the middle stays put.
    if (!start) out.splice(1, 0, half(out[0], out[1]));
    if (!finish) out.splice(out.length - 1, 0, half(out[out.length - 2], out[out.length - 1]));
    return out;
  });
}

export function layoutGraph(
  graph: Graph,
  options: LayoutOptions = {},
): {
  direction: Direction;
  nodes: Record<string, Box>;
  /** Routed polyline per edge (same order as `graph.edges`), from the source boundary to the target boundary. */
  edges: Point[][];
  /** Label text with the line breaks the layout made room for. */
  labels: { nodes: Record<string, string>; edges: (string | undefined)[] };
  width: number;
  height: number;
} {
  const direction = options.direction ?? graph.direction;
  // A multigraph keeps parallel edges between the same two shapes apart (each with its own label).
  const g = new DagreGraph({ multigraph: true });
  g.setGraph({ rankdir: direction, ...SPACING[direction] });
  g.setDefaultEdgeLabel(() => ({}));

  const sizes: Record<string, { width: number; height: number }> = {};
  const shapes: Record<string, Shape> = {};
  const labels = { nodes: {} as Record<string, string>, edges: [] as (string | undefined)[] };
  for (const n of graph.nodes) {
    shapes[n.id] = shapeFor(COMPONENT_CATEGORY_BY_ID[n.type]);
    const { text, ...size } = shapeLayout(shapes[n.id], nodeLabel(n));
    sizes[n.id] = size;
    labels.nodes[n.id] = text;
    g.setNode(n.id, { ...size });
  }
  graph.edges.forEach((e, i) => {
    if (!e.label) {
      labels.edges.push(undefined);
      g.setEdge(e.from, e.to, {}, String(i));
      return;
    }
    const t = wrapText(e.label, LABEL_FONT_SIZE, EDGE_LABEL_MAX_WIDTH[direction]);
    labels.edges.push(t.text);
    // Sized so dagre keeps the label clear of shapes and of other labels.
    const room = {
      width: Math.ceil(t.width) + EDGE_LABEL_ROOM[direction].width,
      height: Math.ceil(t.height) + EDGE_LABEL_ROOM[direction].height,
    };
    g.setEdge(e.from, e.to, { ...room, labelpos: "c" }, String(i));
  });
  layout(g);

  const nodes: Record<string, Box> = {};
  let width = 0;
  let height = 0;
  for (const n of graph.nodes) {
    const p = g.node(n.id);
    const { width: w, height: h } = sizes[n.id];
    const box = { x: p.x - w / 2, y: p.y - h / 2, width: w, height: h };
    nodes[n.id] = box;
    width = Math.max(width, box.x + w);
    height = Math.max(height, box.y + h);
  }
  const routes = graph.edges.map((e, i) => {
    const routed = g.edge({ v: e.from, w: e.to, name: String(i) });
    if (e.label) {
      width = Math.max(width, routed.x + routed.width / 2);
      height = Math.max(height, routed.y + routed.height / 2);
    }
    return routed.points.map(({ x, y }: Point) => ({ x, y }));
  });
  const edges = attachPorts(graph, direction, nodes, shapes, routes);
  for (const p of edges.flat()) {
    width = Math.max(width, p.x);
    height = Math.max(height, p.y);
  }
  return { direction, nodes, edges, labels, width, height };
}

export function referenceSkeletons(graph: Graph, options: LayoutOptions = {}): ExcalidrawElementSkeleton[] {
  const { nodes, edges, labels } = layoutGraph(graph, options);
  const out: ExcalidrawElementSkeleton[] = [];
  for (const n of graph.nodes) {
    const { x, y, width, height } = nodes[n.id];
    out.push(
      componentSkeleton(
        { id: n.type, name: COMPONENT_NAME_BY_ID[n.type] },
        { x, y },
        { elementId: `ref-${n.id}`, label: labels.nodes[n.id], size: { width, height } },
      ),
    );
  }
  graph.edges.forEach((e, i) => {
    // Binding alone does not move an arrow, so it follows the routed polyline explicitly.
    const route = edges[i];
    const { x, y } = route[0];
    const points = route.map((p) => [p.x - x, p.y - y]);
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const label = labels.edges[i];
    out.push({
      type: "arrow",
      x,
      y,
      points,
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
      roundness: { type: 2 },
      start: { id: `ref-${e.from}` },
      end: { id: `ref-${e.to}` },
      endArrowhead: "arrow",
      strokeColor: "#1e1e1e",
      ...(e.style === "dashed" ? { strokeStyle: "dashed" } : {}),
      ...(label ? { label: { text: label, fontSize: LABEL_FONT_SIZE } } : {}),
    } as ExcalidrawElementSkeleton);
  });
  return out;
}
