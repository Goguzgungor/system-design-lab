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
  direction: "forward" | "both" | "none";
}
export interface ExtractedGraph {
  nodes: ExtractedNode[];
  edges: ExtractedEdge[];
  looseArrows: {
    label: string;
    /** Raw bound element ids (may point at non-nodes). */
    from?: string;
    to?: string;
    /** Resolved display names for the bound ends; undefined when the end is unbound. */
    fromLabel?: string;
    toLabel?: string;
  }[];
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

export function extractGraph(elements: readonly unknown[]): ExtractedGraph {
  const live = elements.filter((e): e is El => isEl(e) && e.isDeleted !== true && typeof e.id === "string");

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
  const nodeIds = new Set<string>();
  for (const el of live) {
    const id = el.id as string;
    const type = str(el.type) ?? "";
    const componentId = componentIdOf(el);
    const bound = textByContainer.get(id);
    if (componentId) {
      nodes.push({ elementId: id, componentId, label: bound ?? COMPONENT_NAME_BY_ID[componentId] });
    } else if (GENERIC_SHAPES.has(type)) {
      let label = bound;
      if (!label) {
        const inside = freeTexts.find((t) => !consumed.has(t.el) && centreInside(t.el, el));
        if (inside) {
          consumed.add(inside.el);
          label = inside.text;
        }
      }
      if (!label) continue;
      nodes.push({ elementId: id, componentId: null, label });
    } else {
      continue;
    }
    nodeIds.add(id);
  }

  const annotations = freeTexts.filter((t) => !consumed.has(t.el)).map((t) => t.text);

  const byId = new Map(live.map((el) => [el.id as string, el]));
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
  const looseArrows: ExtractedGraph["looseArrows"] = [];
  for (const el of live) {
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
    } else {
      looseArrows.push({
        label,
        ...(from ? { from, fromLabel: nameOf(from) } : {}),
        ...(to ? { to, toLabel: nameOf(to) } : {}),
      });
    }
  }

  return { nodes, edges, looseArrows, annotations };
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
  if (g.looseArrows.length > 0) {
    lines.push("", "Unconnected arrows:");
    for (const a of g.looseArrows) {
      const from = (a.from && labelOf.get(a.from)) || a.fromLabel || "(nothing)";
      const to = (a.to && labelOf.get(a.to)) || a.toLabel || "(nothing)";
      lines.push(`- ${from} → ${to}${a.label ? ` (${a.label})` : ""}`);
    }
  }
  if (g.annotations.length > 0) {
    lines.push("", "Annotations:");
    for (const t of g.annotations) lines.push(`- ${t}`);
  }
  return lines.join("\n");
}
