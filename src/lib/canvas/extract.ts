import { COMPONENT_NAME_BY_ID, type ComponentId } from "@/lib/content/constants";
import { withoutMarkers } from "./markers";

export interface ExtractedNode {
  elementId: string;
  componentId: ComponentId | null;
  label: string;
}
export interface ExtractedEdge {
  from: string;
  to: string;
  label: string;
  dashed: boolean;
  direction: "forward" | "both" | "none";
}
export interface ExtractedGraph {
  nodes: ExtractedNode[];
  edges: ExtractedEdge[];
  /** Arrows not bound to a node at both ends, and lines (which never bind; their ends are matched by position). */
  looseArrows: {
    label: string;
    /** Drawn with the line tool: no direction. */
    line?: true;
    /** Raw bound element ids (may point at non-nodes). */
    from?: string;
    to?: string;
    /** Resolved display names for the bound ends; undefined when the end is unbound. */
    fromLabel?: string;
    toLabel?: string;
  }[];
  /** Free text, and named frames (with the nodes inside them). */
  annotations: string[];
}

type El = Record<string, unknown>;

const GENERIC_SHAPES = new Set(["rectangle", "ellipse", "diamond"]);

function isEl(v: unknown): v is El {
  return typeof v === "object" && v !== null;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function textOf(el: El): string {
  return oneLine(str(el.originalText) ?? str(el.text) ?? "");
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function centreInside(text: El, shape: El): boolean {
  const cx = num(text.x) + num(text.width) / 2;
  const cy = num(text.y) + num(text.height) / 2;
  const x = num(shape.x);
  const y = num(shape.y);
  if (num(shape.width) <= 0 || num(shape.height) <= 0) return false;
  return cx >= x && cx <= x + num(shape.width) && cy >= y && cy <= y + num(shape.height);
}

function componentIdOf(el: El): ComponentId | null {
  const cd = el.customData;
  if (!isEl(cd)) return null;
  const id = cd.componentId;
  return typeof id === "string" && Object.hasOwn(COMPONENT_NAME_BY_ID, id) ? (id as ComponentId) : null;
}

function bindingId(b: unknown): string | undefined {
  return isEl(b) ? str(b.elementId) : undefined;
}

interface Point {
  x: number;
  y: number;
}

/** A line end this close to a shape (in scene units) counts as touching it. */
const LINE_END_REACH = 24;

/** The ends of an open line (a line-tool connector); null for a closed one (a drawn shape) or junk. */
function lineEnds(el: El): [Point, Point] | null {
  const points = el.points;
  if (!Array.isArray(points) || points.length < 2 || el.polygon === true) return null;
  const at = (p: unknown): Point | null =>
    Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number"
      ? { x: num(el.x) + p[0], y: num(el.y) + p[1] }
      : null;
  const start = at(points[0]);
  const end = at(points[points.length - 1]);
  if (!start || !end) return null;
  if (points.length > 2 && start.x === end.x && start.y === end.y) return null;
  return [start, end];
}

/** Distance from a point to a shape's box (0 inside). */
function distanceTo(p: Point, shape: El): number {
  const dx = Math.max(num(shape.x) - p.x, 0, p.x - (num(shape.x) + num(shape.width)));
  const dy = Math.max(num(shape.y) - p.y, 0, p.y - (num(shape.y) + num(shape.height)));
  return Math.hypot(dx, dy);
}

/** Which elements make up the graph: what tidy lays out (see tidy.ts). */
export interface GraphElements {
  /** The node shapes, in drawing order, each with the free text inside it that labels it (if any). */
  nodes: { elementId: string; labelTextId?: string }[];
  /** The arrows bound to a node at both ends; `from` and `to` as in ExtractedEdge (its direction). */
  edges: { arrowId: string; from: string; to: string }[];
}

interface SceneReading {
  graph: ExtractedGraph;
  elements: GraphElements;
}

/**
 * The design drawn on the canvas, as a graph: component shapes and labelled generic shapes are its
 * nodes, arrows bound to nodes at both ends its edges. "?" notes (see markers.ts) are never part of it.
 */
export function extractGraph(elements: readonly unknown[]): ExtractedGraph {
  return readScene(elements).graph;
}

/** The elements that make up the graph `extractGraph` reads, chosen by the same rules. */
export function graphElements(elements: readonly unknown[]): GraphElements {
  return readScene(elements).elements;
}

function readScene(elements: readonly unknown[]): SceneReading {
  const live = withoutMarkers(elements).filter(
    (e): e is El => isEl(e) && e.isDeleted !== true && typeof e.id === "string",
  );

  // Bound text keyed by container id (first non-empty wins).
  const textByContainer = new Map<string, string>();
  const freeTexts: { el: El; text: string }[] = [];
  for (const el of live) {
    if (el.type !== "text") continue;
    const text = textOf(el);
    const containerId = str(el.containerId);
    if (containerId) {
      if (text && !textByContainer.has(containerId)) textByContainer.set(containerId, text);
    } else if (text) {
      freeTexts.push({ el, text });
    }
  }

  const consumed = new Set<El>();
  const nodes: ExtractedNode[] = [];
  const nodeElements: GraphElements["nodes"] = [];
  const nodeIds = new Set<string>();
  for (const el of live) {
    const id = el.id as string;
    const type = str(el.type) ?? "";
    const componentId = componentIdOf(el);
    const bound = textByContainer.get(id);
    if (componentId) {
      nodes.push({ elementId: id, componentId, label: bound ?? COMPONENT_NAME_BY_ID[componentId] });
      nodeElements.push({ elementId: id });
    } else if (GENERIC_SHAPES.has(type)) {
      let label = bound;
      let labelTextId: string | undefined;
      if (!label) {
        const inside = freeTexts.find((t) => !consumed.has(t.el) && centreInside(t.el, el));
        if (inside) {
          consumed.add(inside.el);
          label = inside.text;
          labelTextId = inside.el.id as string;
        }
      }
      if (!label) continue;
      nodes.push({ elementId: id, componentId: null, label });
      nodeElements.push(labelTextId ? { elementId: id, labelTextId } : { elementId: id });
    } else {
      continue;
    }
    nodeIds.add(id);
  }

  const annotations = freeTexts.filter((t) => !consumed.has(t.el)).map((t) => t.text);

  const byId = new Map(live.map((el) => [el.id as string, el]));
  for (const el of live) {
    if (el.type !== "frame" && el.type !== "magicframe") continue;
    const name = oneLine(str(el.name) ?? "");
    if (!name) continue;
    const inside = nodes.filter((n) => byId.get(n.elementId)?.frameId === el.id).map((n) => n.label);
    annotations.push(inside.length ? `Frame "${name}" around: ${inside.join(", ")}` : `Frame "${name}"`);
  }
  const nodeLabel = new Map(nodes.map((n) => [n.elementId, n.label]));
  const nameOf = (id: string): string => {
    const known = nodeLabel.get(id);
    if (known) return known;
    const el = byId.get(id);
    if (!el) return "unknown element";
    if (el.type === "text") return textOf(el) || "unlabelled text";
    if (el.type === "frame" || el.type === "magicframe") return oneLine(str(el.name) ?? "") || "frame";
    return "unlabelled shape";
  };

  const edges: ExtractedEdge[] = [];
  const edgeElements: GraphElements["edges"] = [];
  const looseArrows: ExtractedGraph["looseArrows"] = [];
  const nodeShapes = nodes.flatMap((n): El[] => {
    const shape = byId.get(n.elementId);
    return shape ? [shape] : [];
  });
  /** The node a line end touches (the nearest within reach). */
  const nodeAt = (p: Point): string | undefined => {
    let best: { id: string; distance: number } | undefined;
    for (const shape of nodeShapes) {
      const distance = distanceTo(p, shape);
      if (distance <= LINE_END_REACH && (!best || distance < best.distance)) best = { id: shape.id as string, distance };
    }
    return best?.id;
  };
  for (const el of live) {
    if (el.type === "line") {
      const ends = lineEnds(el);
      if (!ends) continue;
      const [from, to] = ends.map(nodeAt);
      looseArrows.push({
        label: "",
        line: true,
        ...(from ? { from, fromLabel: nameOf(from) } : {}),
        ...(to ? { to, toLabel: nameOf(to) } : {}),
      });
      continue;
    }
    if (el.type !== "arrow") continue;
    const from = bindingId(el.startBinding);
    const to = bindingId(el.endBinding);
    const label = textByContainer.get(el.id as string) ?? "";
    if (from && to && nodeIds.has(from) && nodeIds.has(to)) {
      const startHead = el.startArrowhead != null;
      const endHead = el.endArrowhead != null;
      const dashed = el.strokeStyle === "dashed";
      if (startHead && endHead) edges.push({ from, to, label, dashed, direction: "both" });
      else if (startHead) edges.push({ from: to, to: from, label, dashed, direction: "forward" });
      else if (endHead) edges.push({ from, to, label, dashed, direction: "forward" });
      else edges.push({ from, to, label, dashed, direction: "none" });
      const edge = edges[edges.length - 1];
      edgeElements.push({ arrowId: el.id as string, from: edge.from, to: edge.to });
    } else {
      looseArrows.push({
        label,
        ...(from ? { from, fromLabel: nameOf(from) } : {}),
        ...(to ? { to, toLabel: nameOf(to) } : {}),
      });
    }
  }

  return {
    graph: { nodes, edges, looseArrows, annotations },
    elements: { nodes: nodeElements, edges: edgeElements },
  };
}

export function graphToText(g: ExtractedGraph): string {
  const counts = new Map<string, number>();
  for (const n of g.nodes) counts.set(n.label, (counts.get(n.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  const labelOf = new Map<string, string>();
  for (const n of g.nodes) {
    if ((counts.get(n.label) ?? 0) > 1) {
      const i = (seen.get(n.label) ?? 0) + 1;
      seen.set(n.label, i);
      labelOf.set(n.elementId, `${n.label} #${i}`);
    } else {
      labelOf.set(n.elementId, n.label);
    }
  }

  const lines: string[] = ["Components:"];
  if (g.nodes.length === 0) lines.push("- (none)");
  for (const n of g.nodes) {
    const kind = n.componentId ? COMPONENT_NAME_BY_ID[n.componentId] : "custom";
    lines.push(`- [${kind}] ${labelOf.get(n.elementId)}`);
  }
  lines.push("", "Connections:");
  if (g.edges.length === 0) lines.push("- (none)");
  for (const e of g.edges) {
    const label = e.label ? ` (${e.label})` : "";
    const dashed = e.dashed ? " [async]" : "";
    const arrow = e.direction === "both" ? "↔" : e.direction === "none" ? "—" : "→";
    lines.push(`- ${labelOf.get(e.from)} ${arrow} ${labelOf.get(e.to)}${label}${dashed}`);
  }
  const loose = (heading: string, items: ExtractedGraph["looseArrows"], arrow: string) => {
    if (items.length === 0) return;
    lines.push("", heading);
    for (const a of items) {
      const from = (a.from && labelOf.get(a.from)) || a.fromLabel || "(nothing)";
      const to = (a.to && labelOf.get(a.to)) || a.toLabel || "(nothing)";
      lines.push(`- ${from} ${arrow} ${to}${a.label ? ` (${a.label})` : ""}`);
    }
  };
  loose("Unconnected arrows:", g.looseArrows.filter((a) => !a.line), "→");
  loose("Lines (drawn with the line tool, not attached to shapes):", g.looseArrows.filter((a) => a.line), "—");
  if (g.annotations.length > 0) {
    lines.push("", "Annotations:");
    for (const t of g.annotations) lines.push(`- ${t}`);
  }
  return lines.join("\n");
}
