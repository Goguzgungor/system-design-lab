import type { Size } from "@/components/diagram/fit";
import { LABEL_FONT_SIZE, type Direction } from "@/lib/canvas/layout";
import { FIT_PADDING, type Bounds, type Flow, type View } from "./compare-view";

/**
 * A drawing read as a graph, for tracing it in a read-only pane: its shapes (nodes) and the arrows
 * bound at both ends (edges), each with its label.
 */

/** What these helpers read of an Excalidraw element (Excalidraw's elements have all of it). */
export interface SceneElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
  containerId?: string | null;
  text?: string;
  fontSize?: number;
  points?: readonly (readonly number[])[];
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  /** A palette shape's component type, as `componentId`. */
  customData?: Record<string, unknown>;
}

export interface Point {
  x: number;
  y: number;
}

export interface SceneNode {
  id: string;
  /** Its component type, for a shape from the palette. */
  component?: string;
  bounds: Bounds;
  /** The shape's text on one line ("" without one). */
  label: string;
  /** The shape and its text. */
  elementIds: string[];
}

export interface SceneEdge {
  id: string;
  from: string;
  to: string;
  /** The arrow's text on one line ("" without one). */
  label: string;
  /** The arrow's points in scene coordinates. */
  points: Point[];
  /** The arrow and its text. */
  elementIds: string[];
}

export interface SceneGraph {
  nodes: SceneNode[];
  edges: SceneEdge[];
}

const SHAPES = new Set(["rectangle", "ellipse", "diamond"]);
/** Excalidraw's small font size, its default for labels. */
const SMALL_FONT_SIZE = LABEL_FONT_SIZE;

/**
 * A label's lines joined back into one: lines broken inside a word (after `_`, `-` or `/`, see
 * wrapText) join without a space.
 */
const oneLine = (text: string | undefined) =>
  (text ?? "")
    .replace(/(\S[_\-/])\n/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

export function sceneGraph(elements: readonly SceneElement[]): SceneGraph {
  const visible = elements.filter((e) => !e.isDeleted);
  const texts = new Map<string, SceneElement>();
  for (const e of visible) if (e.type === "text" && e.containerId) texts.set(e.containerId, e);

  const nodes: SceneNode[] = visible
    .filter((e) => SHAPES.has(e.type))
    .map((e) => {
      const text = texts.get(e.id);
      const component = e.customData?.componentId;
      return {
        id: e.id,
        ...(typeof component === "string" ? { component } : {}),
        bounds: { minX: e.x, minY: e.y, maxX: e.x + e.width, maxY: e.y + e.height },
        label: oneLine(text?.text),
        elementIds: text ? [e.id, text.id] : [e.id],
      };
    });
  const ids = new Set(nodes.map((n) => n.id));

  const edges: SceneEdge[] = [];
  for (const e of visible) {
    const from = e.startBinding?.elementId;
    const to = e.endBinding?.elementId;
    if (e.type !== "arrow" || !from || !to || !ids.has(from) || !ids.has(to) || !e.points?.length) continue;
    const text = texts.get(e.id);
    edges.push({
      id: e.id,
      from,
      to,
      label: oneLine(text?.text),
      points: e.points.map(([px, py]) => ({ x: e.x + px, y: e.y + py })),
      elementIds: text ? [e.id, text.id] : [e.id],
    });
  }
  return { nodes, edges };
}

/**
 * The font size a drawing's labels read at, in scene px: the smallest of the text in its shapes and
 * on its arrows (a large free-text note says nothing about them), else of any text.
 */
export function labelSize(elements: readonly SceneElement[]): number {
  const texts = elements.filter((e) => !e.isDeleted && e.type === "text" && e.fontSize);
  const bound = texts.filter((e) => e.containerId);
  const sizes = (bound.length ? bound : texts).map((e) => e.fontSize!);
  return sizes.length ? Math.min(...sizes) : SMALL_FONT_SIZE;
}

/**
 * Where a drawing's flow starts: at the shapes arrows leave but none enter or, where every shape
 * is on a loop, at its clients; left to right or top to bottom as the arrows leaving them mostly run
 * (entries in order across the flow). None without arrows or such a start.
 */
export function sceneFlow(graph: SceneGraph): Flow | undefined {
  const entered = new Set(graph.edges.map((e) => e.to));
  const left = new Set(graph.edges.map((e) => e.from));
  let starts = graph.nodes.filter((n) => left.has(n.id) && !entered.has(n.id));
  if (starts.length === 0) starts = graph.nodes.filter((n) => n.component === "client" && left.has(n.id));
  if (starts.length === 0) return undefined;
  const ids = new Set(starts.map((n) => n.id));
  let across = 0;
  let down = 0;
  for (const { from, points } of graph.edges) {
    if (!ids.has(from)) continue;
    const first = points[0];
    const last = points[points.length - 1];
    across += Math.abs(last.x - first.x);
    down += Math.abs(last.y - first.y);
  }
  const direction: Direction = across >= down ? "LR" : "TB";
  const entries = starts.map((n) => n.bounds);
  entries.sort((a, b) => (direction === "LR" ? a.minY - b.minY : a.minX - b.minX));
  return { direction, entries };
}

const area = (b: Bounds) => (b.maxX - b.minX) * (b.maxY - b.minY);
const contains = (b: Bounds, p: Point) => p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;

/** The shape under a scene point: the innermost where shapes nest. */
export function nodeAt(graph: SceneGraph, point: Point): SceneNode | null {
  let best: SceneNode | null = null;
  for (const node of graph.nodes) {
    if (contains(node.bounds, point) && (!best || area(node.bounds) < area(best.bounds))) best = node;
  }
  return best;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Of `edges`, the one passing nearest a scene point, if within `tolerance` (scene px). */
export function edgeNear(edges: readonly SceneEdge[], point: Point, tolerance: number): SceneEdge | null {
  let best: SceneEdge | null = null;
  let bestDistance = tolerance;
  for (const edge of edges) {
    for (let i = 0; i + 1 < edge.points.length; i++) {
      const distance = distanceToSegment(point, edge.points[i], edge.points[i + 1]);
      if (distance <= bestDistance) {
        best = edge;
        bestDistance = distance;
      }
    }
  }
  return best;
}

export interface Connection {
  edge: SceneEdge;
  /** The shape at the edge's other end. */
  other: SceneNode;
  /** Whether the edge leaves the node (else it enters it). */
  outgoing: boolean;
}

/** A node's edges: those it sends along, then those it receives, each with the shape at the other end. */
export function connections(graph: SceneGraph, nodeId: string): Connection[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const list = (outgoing: boolean) =>
    graph.edges
      .filter((e) => e.from !== e.to && (outgoing ? e.from : e.to) === nodeId)
      .map((edge) => ({ edge, other: byId.get(outgoing ? edge.to : edge.from)!, outgoing }));
  return [...list(true), ...list(false)];
}

/**
 * The node of `graph` that is `before`'s node `id` again, once the scene is built anew (a reference
 * laid out in the other direction gets new element ids): the one with its label. None for an
 * unlabelled node.
 */
export function sameNode(before: SceneGraph, id: string, graph: SceneGraph): string | null {
  const label = before.nodes.find((n) => n.id === id)?.label;
  return (label && graph.nodes.find((n) => n.label === label)?.id) || null;
}

/** Elements that stay at full strength while a node is highlighted: it, its edges and its neighbours. */
export function highlightedIds(graph: SceneGraph, nodeId: string): Set<string> {
  const ids = new Set(graph.nodes.find((n) => n.id === nodeId)?.elementIds ?? []);
  for (const { edge, other } of connections(graph, nodeId)) {
    edge.elementIds.forEach((id) => ids.add(id));
    other.elementIds.forEach((id) => ids.add(id));
  }
  return ids;
}

const centre = (b: Bounds): Point => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });

/** The end of an edge farther from a scene point (where it was clicked): the one to follow it to. */
export function farEnd(graph: SceneGraph, edge: SceneEdge, point: Point): SceneNode {
  const from = graph.nodes.find((n) => n.id === edge.from)!;
  const to = graph.nodes.find((n) => n.id === edge.to)!;
  const distance = (n: SceneNode) => Math.hypot(centre(n.bounds).x - point.x, centre(n.bounds).y - point.y);
  return distance(to) >= distance(from) ? to : from;
}

/**
 * Where a card about a shape goes (its top left corner; screen px, as all its arguments): beside the
 * shape (right, then left) or else below or above it, `gap` away, at the first of those places that
 * stays inside `area` and covers none of `avoid` (the shape's neighbours); failing that, the first
 * inside `area`; failing that, below the shape, moved inside `area`.
 */
export function placeCard(
  shape: Bounds,
  card: Size,
  area: Bounds,
  avoid: readonly Bounds[],
  gap: number,
): { left: number; top: number } {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const level = clamp(shape.minY, area.minY, area.maxY - card.height);
  const aligned = clamp(shape.minX, area.minX, area.maxX - card.width);
  const places = [
    { left: shape.maxX + gap, top: level },
    { left: shape.minX - gap - card.width, top: level },
    { left: aligned, top: shape.maxY + gap },
    { left: aligned, top: shape.minY - gap - card.height },
  ];
  const inside = ({ left, top }: { left: number; top: number }) =>
    left >= area.minX && top >= area.minY && left + card.width <= area.maxX && top + card.height <= area.maxY;
  const covers = ({ left, top }: { left: number; top: number }, b: Bounds) =>
    left < b.maxX && b.minX < left + card.width && top < b.maxY && b.minY < top + card.height;
  const fitting = places.filter(inside);
  return (
    fitting.find((place) => !avoid.some((b) => covers(place, b))) ??
    fitting[0] ?? { left: aligned, top: Math.max(area.minY, clamp(shape.maxY + gap, area.minY, area.maxY - card.height)) }
  );
}

/** Whether an area shows completely in a view. */
export function inView(bounds: Bounds, view: View, viewport: Size): boolean {
  return (
    (bounds.minX + view.scrollX) * view.zoom >= 0 &&
    (bounds.minY + view.scrollY) * view.zoom >= 0 &&
    (bounds.maxX + view.scrollX) * view.zoom <= viewport.width &&
    (bounds.maxY + view.scrollY) * view.zoom <= viewport.height
  );
}

/**
 * A view centred on an area: at the current zoom, or at `minZoom` (labels legible) if that is larger,
 * zoomed out as far as needed to show the area whole but never below `minZoom`.
 */
export function revealView(bounds: Bounds, view: View, viewport: Size, minZoom: number): View {
  const fit = Math.min(
    (viewport.width - 2 * FIT_PADDING) / Math.max(1, bounds.maxX - bounds.minX),
    (viewport.height - 2 * FIT_PADDING) / Math.max(1, bounds.maxY - bounds.minY),
  );
  const zoom = Math.max(minZoom, Math.min(Math.max(view.zoom, minZoom), fit));
  const middle = centre(bounds);
  return { zoom, scrollX: viewport.width / 2 / zoom - middle.x, scrollY: viewport.height / 2 / zoom - middle.y };
}
