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

export function layoutGraph(graph: Graph): {
  nodes: Record<string, Box>;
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
  for (const e of graph.edges) g.setEdge(e.from, e.to);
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
  return { nodes, width, height };
}

export function referenceSkeletons(graph: Graph): ExcalidrawElementSkeleton[] {
  const { nodes } = layoutGraph(graph);
  const out: ExcalidrawElementSkeleton[] = [];
  for (const n of graph.nodes) {
    const name = COMPONENT_NAME_BY_ID[n.type];
    const base = n.label ?? name;
    const label = n.note ? `${base}\n(${n.note})` : base;
    const { x, y } = nodes[n.id];
    out.push(componentSkeleton({ id: n.type, name }, { x, y }, { elementId: `ref-${n.id}`, label }));
  }
  for (const e of graph.edges) {
    out.push({
      type: "arrow",
      x: 0,
      y: 0,
      start: { id: `ref-${e.from}` },
      end: { id: `ref-${e.to}` },
      endArrowhead: "arrow",
      strokeColor: "#1e1e1e",
      ...(e.style === "dashed" ? { strokeStyle: "dashed" } : {}),
      ...(e.label ? { label: { text: e.label, fontSize: 14 } } : {}),
    } as ExcalidrawElementSkeleton);
  }
  return out;
}
