import { graphElements, type GraphElements } from "./extract";
import { area, boundsOf, contains, distanceTo, gapBetween, isEl, type El } from "./geometry";
import { elementsById, isMarker } from "./markers";

/**
 * Tidy's first step: what each element of the scene goes with, before any geometry is worked out (see
 * tidy.ts for the rules as the candidate sees them). Framework-free.
 */

/** Free text whose centre is this close to a node (scene units) goes with it. */
export const NEAR_NODE = 40;

/** How an element is moved. */
export type Plan =
  /** A node: placed by the layout. */
  | { kind: "node" }
  /** A frame around nodes: fitted around them and what goes with them. */
  | { kind: "frame" }
  /** An edge: given its routed points. */
  | { kind: "edge" }
  /** An arrow bound at both ends to things that move apart: each end goes with its own. */
  | { kind: "split"; start: string; end: string }
  /** The label of an edge or of a split arrow: put at its arrow's new middle. */
  | { kind: "label"; arrow: string }
  /** A "?" note: put next to the shape it is about once everything else is placed (null: about nothing). */
  | { kind: "note"; anchor: string | null }
  /** A note's arrow to its shape: drawn again between them once the note is placed. */
  | { kind: "noteArrow"; note: string; anchor: string }
  /** Moved as a whole, as `root` is: a node, a frame, a note, or the rest (REST). */
  | { kind: "follow"; root: string };

/** The root of everything that moves below the layout. */
export const REST = "\u0000rest";

export interface TidyPlan {
  graph: GraphElements;
  /** The live elements, by id. */
  byId: ReadonlyMap<string, El>;
  /** Every live element's plan. */
  plans: ReadonlyMap<string, Plan>;
  /** Each frame around nodes, with its nodes. */
  frameNodes: ReadonlyMap<string, readonly string[]>;
  /** Each node's frame (when it is in a frame around nodes). */
  frameOfNode: ReadonlyMap<string, string>;
  /** The label of each element that has one (bound text, by its container). */
  boundText: ReadonlyMap<string, El>;
  /** What moves an arrow's end bound to `id`: its node, frame or note, else the rest. */
  rootOfEnd(id: string): string;
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
export const boundId = (binding: unknown): string | undefined => (isEl(binding) ? str(binding.elementId) : undefined);
export const isFrame = (el: El | undefined) => el?.type === "frame" || el?.type === "magicframe";

/** The plan of every live element, or null when the scene has no node to lay out. */
export function planTidy(elements: readonly unknown[]): TidyPlan | null {
  const graph = graphElements(elements);
  if (!graph.nodes.length) return null;

  const all = elementsById(elements);
  const live = elements.filter((e): e is El => isEl(e) && e.isDeleted !== true && typeof e.id === "string");
  const byId = new Map(live.map((el) => [el.id as string, el]));
  const get = (id: string) => byId.get(id)!;
  const nodeIds = graph.nodes.map((n) => n.elementId);
  const isNode = new Set(nodeIds);
  const edges = new Set(graph.edges.map((e) => e.arrowId));
  const marker = (el: El) => isMarker(el, all);

  const boundText = new Map<string, El>();
  for (const el of live) {
    const container = str(el.containerId);
    if (el.type === "text" && container && byId.has(container) && !boundText.has(container)) boundText.set(container, el);
  }
  const frameOf = (el: El): string | undefined => {
    const id = str(el.frameId);
    return id && isFrame(byId.get(id)) ? id : undefined;
  };
  const frameNodes = new Map<string, string[]>();
  const frameOfNode = new Map<string, string>();
  for (const id of nodeIds) {
    const frame = frameOf(get(id));
    if (!frame) continue;
    frameNodes.set(frame, [...(frameNodes.get(frame) ?? []), id]);
    frameOfNode.set(id, frame);
  }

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
  /** The nearest of a frame's nodes: what anything else in the frame goes with. */
  const nearestOf = (el: El, candidates: readonly string[]): string => {
    const own = boundsOf(el);
    return candidates.reduce((best, id) =>
      gapBetween(own, nodeBounds.get(id)!) < gapBetween(own, nodeBounds.get(best)!) ? id : best,
    );
  };
  /** The shape a note is about: where its arrow points, else what it remembers. */
  const noteAnchor = (note: El): string | undefined => {
    for (const el of live) {
      if (el.type !== "arrow" || !marker(el) || boundId(el.startBinding) !== note.id) continue;
      const end = boundId(el.endBinding);
      if (end && byId.has(end) && !marker(get(end))) return end;
    }
    const remembered = isEl(note.customData) ? str(note.customData.anchorId) : undefined;
    return remembered && byId.has(remembered) && !marker(get(remembered)) ? remembered : undefined;
  };
  const isNote = (el: El) => marker(el) && el.type !== "arrow" && el.type !== "text";

  /** What an element goes with: another element's id, or REST; null for an arrow bound at both ends. */
  const ownerOf = (el: El): string | null => {
    const container = str(el.containerId);
    if (el.type === "text" && container && byId.has(container)) return container;
    if (el.type === "arrow") {
      const [start, end] = [boundId(el.startBinding), boundId(el.endBinding)].map((b) => (b && byId.has(b) ? b : undefined));
      if (start && end && start !== end) return null;
      if (start ?? end) return (start ?? end)!;
    }
    const frame = frameOf(el);
    if (frame && frameNodes.has(frame)) {
      // In a frame around nodes: with one of its nodes, so the frame keeps it and the layout makes room.
      const members = frameNodes.get(frame)!;
      const anchor = isNote(el) ? noteAnchor(el) : undefined;
      if (anchor && members.includes(anchor)) return anchor;
      return nodeFor(el, members) ?? nearestOf(el, members);
    }
    if (frame) return frame;
    if (isFrame(el)) return REST;
    return nodeFor(el, nodeIds) ?? REST;
  };

  const plans = new Map<string, Plan>();
  const rootOfEnd = (id: string): string => {
    const plan = planOf(id);
    if (plan.kind === "follow") return plan.root;
    return plan.kind === "node" || plan.kind === "frame" || plan.kind === "note" ? id : REST;
  };
  const planOf = (id: string, seen: Set<string> = new Set()): Plan => {
    const known = plans.get(id);
    if (known) return known;
    const el = get(id);
    let plan: Plan;
    if (isNode.has(id)) plan = { kind: "node" };
    else if (frameNodes.has(id)) plan = { kind: "frame" };
    else if (edges.has(id)) plan = { kind: "edge" };
    else if (isNote(el) && !(frameOf(el) && frameNodes.has(frameOf(el)!))) {
      // A note outside the layout's frames: placed next to its shape, or beside the layout when it is
      // about nothing; about something of the rest, it goes with the rest.
      const anchor = noteAnchor(el);
      if (!anchor) plan = { kind: "note", anchor: null };
      else {
        plans.set(id, { kind: "follow", root: REST }); // Breaks a cycle through the anchor, if any.
        plan = rootOfEnd(anchor) === REST ? { kind: "follow", root: REST } : { kind: "note", anchor };
      }
    } else {
      const owner = ownerOf(el);
      if (owner === null) {
        const [start, end] = [boundId(el.startBinding)!, boundId(el.endBinding)!];
        const startPlan = planOf(start);
        if (marker(el) && startPlan.kind === "note" && startPlan.anchor === end) {
          plan = { kind: "noteArrow", note: start, anchor: end };
        } else {
          // Bound at both ends; when both ends go one way, it moves as a whole.
          const [from, to] = [rootOfEnd(start), rootOfEnd(end)];
          plan = from === to ? { kind: "follow", root: from } : { kind: "split", start, end };
        }
      } else if (owner === REST || seen.has(owner)) {
        plan = { kind: "follow", root: REST };
      } else {
        seen.add(id);
        const up = planOf(owner, seen);
        if (up.kind === "follow") plan = up;
        else if (up.kind === "node" || up.kind === "frame" || up.kind === "note") plan = { kind: "follow", root: owner };
        else if (el.type === "text" && (up.kind === "edge" || up.kind === "split")) plan = { kind: "label", arrow: owner };
        // Only labels are bound to arrows; anything else on one moves with the rest.
        else plan = { kind: "follow", root: REST };
      }
    }
    plans.set(id, plan);
    return plan;
  };
  for (const el of live) planOf(el.id as string);

  return { graph, byId, plans, frameNodes, frameOfNode, boundText, rootOfEnd };
}
