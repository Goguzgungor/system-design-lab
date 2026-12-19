import { graphElements } from "./extract";
import { area, boundsOf, contains, distanceTo, gapBetween, isEl, union, type Bounds, type El } from "./geometry";
import { elementsById, isMarker } from "./markers";

/**
 * Tidy's first step: what each element of the scene goes with, before any geometry is worked out (see
 * tidy.ts for the rules as the candidate sees them). Framework-free.
 */

/** Free text whose centre is this close to a node (scene units) goes with it. */
export const NEAR_NODE = 40;

/** What can be laid out with the graph without being a node of it, when an arrow joins it to one. */
const SHAPES = new Set(["rectangle", "ellipse", "diamond", "image", "embeddable", "iframe"]);

/** How an element is moved. */
export type Plan =
  /** A node (of the graph, or a shape joined to it): placed by the layout. */
  | { kind: "node" }
  /** A frame around nodes: fitted around them and what goes with them. */
  | { kind: "frame" }
  /** An edge (of the graph, or an arrow to a joined shape): given its routed points. */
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
  /**
   * What the layout places: the graph's nodes (in drawing order), then the shapes joined to them by
   * arrows that are not nodes themselves (an unlabelled box, an image), directly or through each other.
   * Those are laid out with the graph but never become part of it: the graded graph is extractGraph's.
   */
  nodes: readonly string[];
  /** What the layout routes: the graph's edges, then the arrows between laid-out shapes that are not. */
  edges: readonly { arrowId: string; from: string; to: string }[];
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
  const graphNodes = graph.nodes.map((n) => n.elementId);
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
  const addToFrame = (id: string) => {
    const frame = frameOf(get(id));
    if (!frame) return;
    frameNodes.set(frame, [...(frameNodes.get(frame) ?? []), id]);
    frameOfNode.set(id, frame);
  };
  graphNodes.forEach(addToFrame);

  // The node something goes with: free text whose centre is inside a node or near it, anything else
  // drawn entirely inside one (the innermost).
  const nodeBounds = new Map(graphNodes.map((id) => [id, boundsOf(get(id))]));
  /** The node of `candidates` that what takes up `own` goes with (text: by its centre, see above). */
  const nodeForBounds = (own: Bounds, text: boolean, candidates: readonly string[]): string | undefined => {
    let best: { id: string; distance: number; area: number } | undefined;
    for (const id of candidates) {
      const node = nodeBounds.get(id)!;
      let distance: number;
      if (text) {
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
  const nodeFor = (el: El, candidates: readonly string[]): string | undefined =>
    isFrame(el) || el.type === "selection" ? undefined : nodeForBounds(boundsOf(el), el.type === "text", candidates);
  // Shapes joined to the graph by arrows (bound at both ends; a note's arrow does not count), directly or
  // through each other: laid out with it. Not one inside a node (it goes with the node), nor one in a
  // frame the layout does not place (it goes with its frame).
  const bothEnds = (el: El): [string, string] | undefined => {
    if (el.type !== "arrow" || marker(el)) return undefined;
    const [start, end] = [boundId(el.startBinding), boundId(el.endBinding)];
    return start && end && start !== end && byId.has(start) && byId.has(end) ? [start, end] : undefined;
  };
  const neighbours = new Map<string, string[]>();
  for (const el of live) {
    const ends = bothEnds(el);
    if (!ends) continue;
    for (const [a, b] of [ends, [ends[1], ends[0]]]) neighbours.set(a, [...(neighbours.get(a) ?? []), b]);
  }
  const canJoin = (el: El): boolean => {
    if (!SHAPES.has(el.type as string) || marker(el)) return false;
    const frame = frameOf(el);
    if (frame && !frameNodes.has(frame)) return false;
    return nodeFor(el, graphNodes) === undefined;
  };
  const reached = new Set(graphNodes);
  const queue = [...graphNodes];
  while (queue.length) {
    for (const next of neighbours.get(queue.shift()!) ?? []) {
      if (reached.has(next) || !canJoin(get(next))) continue;
      reached.add(next);
      queue.push(next);
    }
  }
  const joined = live.map((el) => el.id as string).filter((id) => reached.has(id) && !graphNodes.includes(id));
  joined.forEach(addToFrame);
  for (const id of joined) nodeBounds.set(id, boundsOf(get(id)));
  const nodeIds = [...graphNodes, ...joined];
  const isNode = new Set(nodeIds);
  const graphEdges = new Set(graph.edges.map((e) => e.arrowId));
  const layoutEdges = [
    ...graph.edges,
    ...live.flatMap((el) => {
      const ends = bothEnds(el);
      if (!ends || graphEdges.has(el.id as string) || !isNode.has(ends[0]) || !isNode.has(ends[1])) return [];
      return [{ arrowId: el.id as string, from: ends[0], to: ends[1] }];
    }),
  ];
  const edges = new Set(layoutEdges.map((e) => e.arrowId));

  /** The nearest of a frame's (or a group's) nodes to what takes up `own`: what it goes with. */
  const nearestOf = (own: Bounds, candidates: readonly string[]): string => {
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

  // Excalidraw's groups (an element's `groupIds`, innermost first), with their members and their nodes.
  const groupsOf = (el: El): string[] => (Array.isArray(el.groupIds) ? el.groupIds.filter((g): g is string => typeof g === "string") : []);
  const groupMembers = new Map<string, El[]>();
  for (const el of live) for (const g of groupsOf(el)) groupMembers.set(g, [...(groupMembers.get(g) ?? []), el]);
  const groupNodes = new Map([...groupMembers].map(([g, members]) => [g, members.flatMap((m) => (isNode.has(m.id as string) ? [m.id as string] : []))]));
  /**
   * What a grouped element goes with, so its group stays together; undefined when it is in no group. Its
   * largest group without a node moves as one block (or just the element, when its own group has a node):
   * with a node of the innermost group around it that has one (the one it goes with, else the nearest);
   * else where something drawn as that block would go (inside a node, in a frame), or with the rest.
   */
  const groupOwner = (el: El): string | undefined => {
    const groups = groupsOf(el);
    if (!groups.length || isFrame(el) || marker(el)) return undefined;
    const withNode = groups.findIndex((g) => groupNodes.get(g)!.length > 0);
    const blockGroup = withNode === -1 ? groups.at(-1) : groups[withNode - 1];
    const block = blockGroup ? groupMembers.get(blockGroup)! : [el];
    const own = union(block.map(boundsOf));
    const text = block.every((m) => m.type === "text");
    if (withNode !== -1) {
      const nodes = groupNodes.get(groups[withNode])!;
      return nodeForBounds(own, text, nodes) ?? nearestOf(own, nodes);
    }
    const inNode = nodeForBounds(own, text, nodeIds);
    if (inNode) return inNode;
    const frames = new Set(block.map(frameOf));
    const frame = frames.size === 1 ? [...frames][0] : undefined;
    if (frame && frameNodes.has(frame)) {
      const members = frameNodes.get(frame)!;
      return nodeForBounds(own, text, members) ?? nearestOf(own, members);
    }
    return frame ?? REST;
  };

  /** What an element goes with: another element's id, or REST; null for an arrow bound at both ends. */
  const ownerOf = (el: El): string | null => {
    const container = str(el.containerId);
    if (el.type === "text" && container && byId.has(container)) return container;
    if (el.type === "arrow") {
      const [start, end] = [boundId(el.startBinding), boundId(el.endBinding)].map((b) => (b && byId.has(b) ? b : undefined));
      if (start && end && start !== end) return null;
      if (start ?? end) return (start ?? end)!;
    }
    const grouped = groupOwner(el);
    if (grouped) return grouped;
    const frame = frameOf(el);
    if (frame && frameNodes.has(frame)) {
      // In a frame around nodes: with one of its nodes, so the frame keeps it and the layout makes room.
      const members = frameNodes.get(frame)!;
      const anchor = isNote(el) ? noteAnchor(el) : undefined;
      if (anchor && members.includes(anchor)) return anchor;
      return nodeFor(el, members) ?? nearestOf(boundsOf(el), members);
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

  return { nodes: nodeIds, edges: layoutEdges, byId, plans, frameNodes, frameOfNode, boundText, rootOfEnd };
}
