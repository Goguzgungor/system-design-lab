import { COMPONENT_NAME_BY_ID, type ComponentId } from "@/lib/content/constants";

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
}
export interface ExtractedGraph {
  nodes: ExtractedNode[];
  edges: ExtractedEdge[];
  looseArrows: { label: string; from?: string; to?: string }[];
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

function componentIdOf(el: El): ComponentId | null {
  const cd = el.customData;
  if (!isEl(cd)) return null;
  const id = cd.componentId;
  return typeof id === "string" && Object.hasOwn(COMPONENT_NAME_BY_ID, id) ? (id as ComponentId) : null;
}

function bindingId(b: unknown): string | undefined {
  return isEl(b) ? str(b.elementId) : undefined;
}

export function extractGraph(elements: readonly unknown[]): ExtractedGraph {
  const live = elements.filter((e): e is El => isEl(e) && e.isDeleted !== true && typeof e.id === "string");

  // Bound text keyed by container id (first non-empty wins).
  const textByContainer = new Map<string, string>();
  const annotations: string[] = [];
  for (const el of live) {
    if (el.type !== "text") continue;
    const text = (str(el.text) ?? "").trim();
    const containerId = str(el.containerId);
    if (containerId) {
      if (text && !textByContainer.has(containerId)) textByContainer.set(containerId, text);
    } else if (text) {
      annotations.push(text);
    }
  }

  const nodes: ExtractedNode[] = [];
  const nodeIds = new Set<string>();
  for (const el of live) {
    const id = el.id as string;
    const type = str(el.type) ?? "";
    const componentId = componentIdOf(el);
    const bound = textByContainer.get(id);
    if (componentId) {
      nodes.push({ elementId: id, componentId, label: bound ?? COMPONENT_NAME_BY_ID[componentId] });
    } else if (GENERIC_SHAPES.has(type) && bound) {
      nodes.push({ elementId: id, componentId: null, label: bound });
    } else {
      continue;
    }
    nodeIds.add(id);
  }

  const edges: ExtractedEdge[] = [];
  const looseArrows: ExtractedGraph["looseArrows"] = [];
  for (const el of live) {
    if (el.type !== "arrow") continue;
    const from = bindingId(el.startBinding);
    const to = bindingId(el.endBinding);
    const label = textByContainer.get(el.id as string) ?? "";
    if (from && to && nodeIds.has(from) && nodeIds.has(to)) {
      edges.push({ from, to, label, dashed: el.strokeStyle === "dashed" });
    } else {
      looseArrows.push({
        label,
        ...(from && nodeIds.has(from) ? { from } : {}),
        ...(to && nodeIds.has(to) ? { to } : {}),
      });
    }
  }

  return { nodes, edges, looseArrows, annotations };
}

export function graphToText(g: ExtractedGraph): string {
  const labelOf = new Map(g.nodes.map((n) => [n.elementId, n.label]));
  const lines: string[] = ["Components:"];
  if (g.nodes.length === 0) lines.push("- (none)");
  for (const n of g.nodes) {
    const kind = n.componentId ? COMPONENT_NAME_BY_ID[n.componentId] : "custom";
    lines.push(`- [${kind}] ${n.label}`);
  }
  lines.push("", "Connections:");
  if (g.edges.length === 0) lines.push("- (none)");
  for (const e of g.edges) {
    const label = e.label ? ` (${e.label})` : "";
    const dashed = e.dashed ? " [async]" : "";
    lines.push(`- ${labelOf.get(e.from)} → ${labelOf.get(e.to)}${label}${dashed}`);
  }
  if (g.looseArrows.length > 0) {
    lines.push("", "Unconnected arrows:");
    for (const a of g.looseArrows) {
      const from = a.from ? (labelOf.get(a.from) ?? "?") : "(nothing)";
      const to = a.to ? (labelOf.get(a.to) ?? "?") : "(nothing)";
      lines.push(`- ${from} → ${to}${a.label ? ` (${a.label})` : ""}`);
    }
  }
  if (g.annotations.length > 0) {
    lines.push("", "Annotations:");
    for (const t of g.annotations) lines.push(`- ${t}`);
  }
  return lines.join("\n");
}
