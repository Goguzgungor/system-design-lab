import { Graph as DagreGraph, layout } from "@dagrejs/dagre";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import { COMPONENT_CATEGORY_BY_ID, COMPONENT_NAME_BY_ID } from "@/lib/content/constants";
import type { Graph } from "@/lib/content/schema";
import { SIZE_FOR, shapeFor } from "./styles";
import { componentSkeleton } from "./skeletons";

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

/** Rough size of an arrow label (Excalifont, 14px), so the layout leaves room for it between shapes. */
function edgeLabelSize(label: string): { width: number; height: number } {
  return { width: Math.ceil(label.length * 7.5) + 12, height: 24 };
}

export function layoutGraph(graph: Graph): {
  nodes: Record<string, Box>;
  /** Routed polyline per edge (same order as `graph.edges`), from the source boundary to the target boundary. */
  edges: Point[][];
  width: number;
  height: number;
} {
  const g = new DagreGraph();
  g.setGraph({ rankdir: graph.direction, nodesep: 60, ranksep: 110 });
  g.setDefaultEdgeLabel(() => ({}));
  const sizes: Record<string, { width: number; height: number }> = {};
  for (const n of graph.nodes) {
    sizes[n.id] = SIZE_FOR(shapeFor(COMPONENT_CATEGORY_BY_ID[n.type]));
    g.setNode(n.id, { ...sizes[n.id] });
  }
  for (const e of graph.edges) {
    g.setEdge(e.from, e.to, e.label ? { ...edgeLabelSize(e.label), labelpos: "c" } : {});
  }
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
  const edges = graph.edges.map((e) => g.edge(e.from, e.to).points.map(({ x, y }: Point) => ({ x, y })));
  for (const p of edges.flat()) {
    width = Math.max(width, p.x);
    height = Math.max(height, p.y);
  }
  return { nodes, edges, width, height };
}

export function referenceSkeletons(graph: Graph): ExcalidrawElementSkeleton[] {
  const { nodes, edges } = layoutGraph(graph);
  const out: ExcalidrawElementSkeleton[] = [];
  for (const n of graph.nodes) {
    const name = COMPONENT_NAME_BY_ID[n.type];
    const base = n.label ?? name;
    const label = n.note ? `${base}\n(${n.note})` : base;
    const { x, y } = nodes[n.id];
    out.push(componentSkeleton({ id: n.type, name }, { x, y }, { elementId: `ref-${n.id}`, label }));
  }
  graph.edges.forEach((e, i) => {
    // Binding alone does not move an arrow, so it follows the routed polyline explicitly.
    const route = edges[i];
    const { x, y } = route[0];
    const points = route.map((p) => [p.x - x, p.y - y]);
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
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
      ...(e.label ? { label: { text: e.label, fontSize: 14 } } : {}),
    } as ExcalidrawElementSkeleton);
  });
  return out;
}
