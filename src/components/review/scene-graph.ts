import type { Size } from "@/components/diagram/fit";
import { LABEL_FONT_SIZE, type Direction } from "@/lib/canvas/layout";
import { withoutMarkers } from "@/lib/canvas/markers";
import { FIT_PADDING, type Bounds, type Flow, type View, type ViewMode } from "./compare-view";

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

/** The drawing's graph; "?" notes from Find gaps are not part of the design, so not part of it. */
export function sceneGraph(elements: readonly SceneElement[]): SceneGraph {
  const visible = (withoutMarkers(elements) as SceneElement[]).filter((e) => !e.isDeleted);
  const texts = new Map<string, SceneElement>();
  for (const e of visible) if (e.type === "text" && e.containerId) texts.set(e.containerId, e);
  // A component shape's badge (see withBadges) goes with its shape.
  const badges = new Map<string, string>();
  for (const e of visible) {
    const of = e.customData?.badgeOf;
    if (e.type === "image" && typeof of === "string") badges.set(of, e.id);
  }

  const nodes: SceneNode[] = visible
    .filter((e) => SHAPES.has(e.type))
    .map((e) => {
      const text = texts.get(e.id);
      const badge = badges.get(e.id);
      const component = e.customData?.componentId;
      return {
        id: e.id,
        ...(typeof component === "string" ? { component } : {}),
        bounds: { minX: e.x, minY: e.y, maxX: e.x + e.width, maxY: e.y + e.height },
        label: oneLine(text?.text),
        elementIds: [e.id, ...(text ? [text.id] : []), ...(badge ? [badge] : [])],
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

/** How far a point is from an area (0 inside it). */
const distanceTo = (b: Bounds, p: Point) =>
  Math.hypot(Math.max(b.minX - p.x, 0, p.x - b.maxX), Math.max(b.minY - p.y, 0, p.y - b.maxY));

/** The shape nearest a scene point: the one under it, else the closest; none in an empty drawing. */
export function nearestNode(graph: SceneGraph, point: Point): SceneNode | null {
  let best: SceneNode | null = null;
  for (const node of graph.nodes) {
    if (!best || distanceTo(node.bounds, point) < distanceTo(best.bounds, point)) best = node;
  }
  return nodeAt(graph, point) ?? best;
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
 * Where a view is, in terms that survive its drawing being built anew (a reference laid out in the
 * other direction gets new ids and positions) or its pane coming back: its mode, the shape whose
 * highlight is kept, and, for a view the owner moved, the shape nearest its middle. Shapes go by
 * label.
 */
export interface Place {
  mode: ViewMode;
  pinned: string | null;
  centre: string | null;
  /** Which of the shapes with that label it was, in the drawing's order (0 when it has no twin). */
  pinnedRank: number;
  centreRank: number;
}

/** A view's place: see Place. */
export function placeOf(
  graph: SceneGraph,
  { view, size, mode, pinned, moved }: { view: View; size: Size; mode: ViewMode; pinned: string | null; moved: boolean },
): Place {
  const labelOf = (node: SceneNode | null | undefined) => node?.label || null;
  const rankOf = (node: SceneNode | null | undefined) =>
    node?.label ? graph.nodes.filter((n) => n.label === node.label).findIndex((n) => n.id === node.id) : 0;
  const middle = { x: size.width / 2 / view.zoom - view.scrollX, y: size.height / 2 / view.zoom - view.scrollY };
  const pinnedNode = pinned ? graph.nodes.find((n) => n.id === pinned) : null;
  const centreNode = moved ? nearestNode(graph, middle) : null;
  return {
    mode,
    pinned: labelOf(pinnedNode),
    centre: labelOf(centreNode),
    pinnedRank: rankOf(pinnedNode),
    centreRank: rankOf(centreNode),
  };
}

/**
 * A place found again in a drawing: the shape to keep highlighted, and the shape to open the view
 * on (the highlighted one, else the one that was in the middle), if they are still there.
 */
export function restorePlace(graph: SceneGraph, place: Place): { pinned: string | null; anchor: SceneNode | null } {
  // Of several shapes with one label, the one of the same rank (the last if there are fewer now).
  const find = (label: string | null, rank: number) => {
    const same = label ? graph.nodes.filter((n) => n.label === label) : [];
    return same[Math.min(rank, same.length - 1)] ?? null;
  };
  const pinned = find(place.pinned, place.pinnedRank);
  return { pinned: pinned?.id ?? null, anchor: pinned ?? find(place.centre, place.centreRank) };
}

/** An element's own look, as a highlight changes it. */
export interface ElementStyle {
  opacity: number;
  strokeWidth: number;
}

/**
 * Every element's style with `shown` highlighted: its shape, arrows and neighbours keep their own
 * (its arrows a little thicker), everything else is dimmed to `dimmed` opacity (never made more
 * opaque). With nothing shown, every element's own style, from `base`.
 */
export function highlightStyles(
  graph: SceneGraph,
  shown: string | null,
  base: ReadonlyMap<string, ElementStyle>,
  dimmed: number,
): Map<string, ElementStyle> {
  const kept = shown ? highlightedIds(graph, shown) : null;
  const arrows = new Set(shown ? connections(graph, shown).map((c) => c.edge.id) : []);
  const styles = new Map<string, ElementStyle>();
  for (const [id, own] of base) {
    styles.set(id, {
      opacity: kept && !kept.has(id) ? Math.min(own.opacity, dimmed) : own.opacity,
      strokeWidth: arrows.has(id) ? own.strokeWidth + 1 : own.strokeWidth,
    });
  }
  return styles;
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

/** A card cut shorter than this (its title and a connection) is not worth showing cut. */
const MIN_CUT_CARD = 72;

/**
 * Where a card about a shape goes (its top left corner; screen px, as all its arguments): beside the
 * shape (right, then left) or else below or above it, `gap` away, at the first of those places that
 * stays inside `area`, clear of every `blocked` area (an open list), and covers none of `avoid` (the
 * shape's neighbours); failing that, the first inside and clear; failing that, below or above the
 * shape (where there is more room), clear, with its `height` cut to that room; failing that, the
 * first inside; failing that, below the shape, moved inside `area`.
 */
export function placeCard(
  shape: Bounds,
  card: Size,
  area: Bounds,
  { avoid = [], blocked = [], gap }: { avoid?: readonly Bounds[]; blocked?: readonly Bounds[]; gap: number },
): { left: number; top: number; height?: number } {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const level = clamp(shape.minY, area.minY, area.maxY - card.height);
  const aligned = clamp(shape.minX, area.minX, area.maxX - card.width);
  const places = [
    { left: shape.maxX + gap, top: level },
    { left: shape.minX - gap - card.width, top: level },
    { left: aligned, top: shape.maxY + gap },
    { left: aligned, top: shape.minY - gap - card.height },
  ];
  const inside = ({ left, top }: { left: number; top: number }, height = card.height) =>
    left >= area.minX && top >= area.minY && left + card.width <= area.maxX && top + height <= area.maxY;
  const covers = ({ left, top }: { left: number; top: number }, b: Bounds, height = card.height) =>
    left < b.maxX && b.minX < left + card.width && top < b.maxY && b.minY < top + height;
  const fitting = places.filter((place) => inside(place));
  const clear = fitting.filter((place) => !blocked.some((b) => covers(place, b)));
  const whole = clear.find((place) => !avoid.some((b) => covers(place, b))) ?? clear[0];
  if (whole) return whole;

  const below = area.maxY - (shape.maxY + gap);
  const above = shape.minY - gap - area.minY;
  const height = Math.min(card.height, Math.max(below, above));
  if (height >= MIN_CUT_CARD) {
    const top = below >= above ? shape.maxY + gap : shape.minY - gap - height;
    // Aligned with the shape, else just beside a blocked area.
    const cut = [aligned, ...blocked.flatMap((b) => [b.minX - card.width, b.maxX])]
      .map((left) => ({ left, top }))
      .find((place) => inside(place, height) && !blocked.some((b) => covers(place, b, height)));
    if (cut) return { ...cut, height };
  }
  return (
    fitting[0] ?? { left: aligned, top: Math.max(area.minY, clamp(shape.maxY + gap, area.minY, area.maxY - card.height)) }
  );
}

/** Where a scene area shows in a view, in screen px from the pane's top-left corner. */
export function screenBox(bounds: Bounds, view: View): Bounds {
  return {
    minX: (bounds.minX + view.scrollX) * view.zoom,
    minY: (bounds.minY + view.scrollY) * view.zoom,
    maxX: (bounds.maxX + view.scrollX) * view.zoom,
    maxY: (bounds.maxY + view.scrollY) * view.zoom,
  };
}

/** The area covering every one of `areas`. */
export function union(areas: readonly Bounds[]): Bounds {
  return {
    minX: Math.min(...areas.map((b) => b.minX)),
    minY: Math.min(...areas.map((b) => b.minY)),
    maxX: Math.max(...areas.map((b) => b.maxX)),
    maxY: Math.max(...areas.map((b) => b.maxY)),
  };
}

/** The area covering points. */
export const pointBounds = (points: readonly Point[]): Bounds =>
  union(points.map((p) => ({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y })));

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
 * zoomed out as far as needed to show the area whole but never below `minZoom`. Centred in `room`
 * (screen px; default the whole pane): the part of the pane that nothing covers.
 */
export function revealView(
  bounds: Bounds,
  view: View,
  viewport: Size,
  minZoom: number,
  room: Bounds = { minX: 0, minY: 0, maxX: viewport.width, maxY: viewport.height },
): View {
  const fit = Math.min(
    (room.maxX - room.minX - 2 * FIT_PADDING) / Math.max(1, bounds.maxX - bounds.minX),
    (room.maxY - room.minY - 2 * FIT_PADDING) / Math.max(1, bounds.maxY - bounds.minY),
  );
  const zoom = Math.max(minZoom, Math.min(Math.max(view.zoom, minZoom), fit));
  const middle = centre(bounds);
  return {
    zoom,
    scrollX: (room.minX + room.maxX) / 2 / zoom - middle.x,
    scrollY: (room.minY + room.maxY) / 2 / zoom - middle.y,
  };
}

/**
 * A view opened again on a shape (one kept highlighted, or the middle of where the owner had moved
 * to): `opening`, the view its mode opens, if that shows the whole drawing; else that view's zoom
 * centred on the shape.
 */
export function openOn(opening: View, shape: Bounds, drawing: Bounds, viewport: Size): View {
  return inView(drawing, opening, viewport) ? opening : revealView(shape, opening, viewport, opening.zoom);
}

/** The boxes of a drawing's shapes and free text (its notes): what a view tries to show whole. */
export function contentBoxes(elements: readonly SceneElement[]): Bounds[] {
  return elements
    .filter((e) => !e.isDeleted && (SHAPES.has(e.type) || (e.type === "text" && !e.containerId)))
    .map((e) => ({ minX: e.x, minY: e.y, maxX: e.x + e.width, maxY: e.y + e.height }));
}
