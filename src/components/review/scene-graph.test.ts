import { describe, expect, it } from "vitest";
import {
  connections,
  edgeNear,
  farEnd,
  highlightedIds,
  inView,
  labelSize,
  nodeAt,
  placeCard,
  revealView,
  sameNode,
  sceneFlow,
  sceneGraph,
  type SceneElement,
} from "./scene-graph";

const shape = (id: string, x: number, y: number, extra: Partial<SceneElement> = {}): SceneElement => ({
  id,
  type: "rectangle",
  x,
  y,
  width: 140,
  height: 64,
  ...extra,
});
const label = (id: string, containerId: string, text: string, fontSize = 16): SceneElement => ({
  id,
  type: "text",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  containerId,
  text,
  fontSize,
});
const arrow = (id: string, from: string | null, to: string | null, points: [number, number][]): SceneElement => ({
  id,
  type: "arrow",
  x: points[0][0],
  y: points[0][1],
  width: 0,
  height: 0,
  points: points.map(([x, y]) => [x - points[0][0], y - points[0][1]]),
  startBinding: from ? { elementId: from } : null,
  endBinding: to ? { elementId: to } : null,
});

// client -> lb -> api, api -> db (labelled), a free note, a deleted shape and an unbound arrow.
const elements: SceneElement[] = [
  shape("client", 0, 100),
  label("client-t", "client", "Mobile /\nweb clients"),
  shape("lb", 300, 100),
  label("lb-t", "lb", "Load balancer"),
  shape("api", 600, 100),
  label("api-t", "api", "API"),
  shape("db", 900, 100, { type: "ellipse" }),
  label("db-t", "db", "Postgres"),
  arrow("a1", "client", "lb", [
    [140, 132],
    [300, 132],
  ]),
  arrow("a2", "lb", "api", [
    [440, 132],
    [600, 132],
  ]),
  arrow("a3", "api", "db", [
    [740, 132],
    [900, 132],
  ]),
  label("a3-t", "a3", "reads,\nwrites", 20),
  { ...label("note", "", "Fail open on timeout", 36), containerId: null },
  shape("gone", 0, 400, { isDeleted: true }),
  arrow("loose", "api", null, [
    [670, 164],
    [670, 300],
  ]),
];

describe("sceneGraph", () => {
  const graph = sceneGraph(elements);

  it("takes each shape with its label as a node", () => {
    expect(graph.nodes.map((n) => n.id)).toEqual(["client", "lb", "api", "db"]);
    const client = graph.nodes[0];
    expect(client.label).toBe("Mobile / web clients");
    expect(client.bounds).toEqual({ minX: 0, minY: 100, maxX: 140, maxY: 164 });
    expect(client.elementIds).toEqual(["client", "client-t"]);
  });

  it("joins a label's lines back, without a space where a word was broken after _, - or /", () => {
    const g = sceneGraph([
      shape("k", 0, 0),
      label("k-t", "k", "Kafka: messages (key\n= conversation_\nid)"),
      shape("g", 300, 0),
      label("g-t", "g", "Phone /\nDesktop / Web\n(conns/\nhost, read-\nthrough)"),
    ]);
    expect(g.nodes.map((n) => n.label)).toEqual([
      "Kafka: messages (key = conversation_id)",
      "Phone / Desktop / Web (conns/host, read-through)",
    ]);
  });

  it("takes each arrow bound at both ends as an edge, with its label and its points in the scene", () => {
    expect(graph.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["client>lb", "lb>api", "api>db"]);
    const reads = graph.edges[2];
    expect(reads.label).toBe("reads, writes");
    expect(reads.points).toEqual([
      { x: 740, y: 132 },
      { x: 900, y: 132 },
    ]);
    expect(reads.elementIds).toEqual(["a3", "a3-t"]);
  });
});

describe("labelSize", () => {
  it("is the smallest font size of the labels in shapes and on arrows, whatever the notes' size", () => {
    expect(labelSize(elements)).toBe(16);
    expect(labelSize(elements.filter((e) => e.type !== "text" || e.id === "a3-t" || e.id === "note"))).toBe(20);
  });

  it("falls back to free text, then to Excalidraw's small size", () => {
    expect(labelSize([shape("a", 0, 0), { ...label("n", "", "note", 28), containerId: null }])).toBe(28);
    expect(labelSize([shape("a", 0, 0)])).toBe(16);
  });
});

describe("sceneFlow", () => {
  it("runs left to right from the shapes nothing points at", () => {
    const flow = sceneFlow(sceneGraph(elements));
    expect(flow?.direction).toBe("LR");
    expect(flow?.entries).toEqual([{ minX: 0, minY: 100, maxX: 140, maxY: 164 }]);
  });

  it("runs top to bottom when the arrows mostly point down, its entries ordered left to right", () => {
    const flow = sceneFlow(
      sceneGraph([
        shape("b", 300, 0),
        shape("a", 0, 0),
        shape("c", 150, 300),
        arrow("x", "a", "c", [
          [70, 64],
          [220, 300],
        ]),
        arrow("y", "b", "c", [
          [370, 64],
          [220, 300],
        ]),
      ]),
    );
    expect(flow?.direction).toBe("TB");
    expect(flow?.entries.map((e) => e.minX)).toEqual([0, 300]);
  });

  it("starts from the clients when every shape is on a loop, in the direction their arrows leave", () => {
    // client -> lb -> api -> push (below) -> client: no shape without an incoming arrow. Most of the
    // arrows' run is vertical, but the flow leaves the client sideways.
    const flow = sceneFlow(
      sceneGraph([
        shape("client", 0, 100, { customData: { componentId: "client" } }),
        shape("lb", 300, 100),
        shape("api", 600, 100),
        shape("push", 600, 700),
        shape("apns", 0, 700),
        arrow("a", "client", "lb", [
          [140, 132],
          [300, 132],
        ]),
        arrow("b", "lb", "api", [
          [440, 132],
          [600, 132],
        ]),
        arrow("c", "api", "push", [
          [670, 164],
          [670, 700],
        ]),
        arrow("d", "push", "apns", [
          [600, 732],
          [140, 732],
        ]),
        arrow("e", "apns", "client", [
          [70, 700],
          [70, 164],
        ]),
      ]),
    );
    expect(flow?.direction).toBe("LR");
    expect(flow?.entries).toEqual([{ minX: 0, minY: 100, maxX: 140, maxY: 164 }]);
  });

  it("has no start on a loop without clients", () => {
    const loop = sceneGraph([
      shape("a", 0, 0),
      shape("b", 300, 0),
      arrow("x", "a", "b", [
        [140, 32],
        [300, 32],
      ]),
      arrow("y", "b", "a", [
        [300, 50],
        [140, 50],
      ]),
    ]);
    expect(sceneFlow(loop)).toBeUndefined();
  });

  it("has no flow without edges", () => {
    expect(sceneFlow(sceneGraph([shape("a", 0, 0)]))).toBeUndefined();
  });
});

describe("hit testing", () => {
  const graph = sceneGraph([...elements, shape("inner", 610, 110, { width: 40, height: 30 })]);

  it("finds the shape under a point, the innermost of nested ones", () => {
    expect(nodeAt(graph, { x: 50, y: 120 })?.id).toBe("client");
    expect(nodeAt(graph, { x: 620, y: 120 })?.id).toBe("inner");
    expect(nodeAt(graph, { x: 220, y: 300 })).toBeNull();
  });

  it("finds the edge passing within a tolerance of a point, the nearest first", () => {
    expect(edgeNear(graph.edges, { x: 220, y: 138 }, 8)?.id).toBe("a1");
    expect(edgeNear(graph.edges, { x: 220, y: 150 }, 8)).toBeNull();
    expect(edgeNear(graph.edges.slice(1), { x: 220, y: 138 }, 8)).toBeNull();
  });
});

describe("connections", () => {
  const graph = sceneGraph(elements);

  it("lists what a node sends to, then what it receives from, with the shape at the other end", () => {
    const list = connections(graph, "api");
    expect(list.map((c) => [c.outgoing, c.other.id, c.edge.label])).toEqual([
      [true, "db", "reads, writes"],
      [false, "lb", ""],
    ]);
  });

  it("highlights the node, its arrows with their labels and its neighbours with theirs", () => {
    expect([...highlightedIds(graph, "api")].sort()).toEqual(
      ["api", "api-t", "a2", "a3", "a3-t", "db", "db-t", "lb", "lb-t"].sort(),
    );
  });

  it("follows an edge to the end farther from where it was clicked", () => {
    const edge = graph.edges[0];
    expect(farEnd(graph, edge, { x: 150, y: 132 }).id).toBe("lb");
    expect(farEnd(graph, edge, { x: 290, y: 132 }).id).toBe("client");
  });
});

describe("sameNode", () => {
  it("finds a shape again in its scene built anew (new ids), by its label", () => {
    const before = sceneGraph([shape("a", 0, 0), label("a-t", "a", "API"), shape("b", 0, 200), label("b-t", "b", "DB")]);
    const after = sceneGraph([shape("x", 300, 0), label("x-t", "x", "DB"), shape("y", 0, 0), label("y-t", "y", "API")]);
    expect(sameNode(before, "b", after)).toBe("x");
    expect(sameNode(before, "a", after)).toBe("y");
  });

  it("finds no unlabelled, missing or since removed shape", () => {
    const before = sceneGraph([shape("a", 0, 0), shape("b", 0, 200), label("b-t", "b", "DB")]);
    const after = sceneGraph([shape("x", 300, 0), shape("y", 0, 0), label("y-t", "y", "API")]);
    expect(sameNode(before, "a", after)).toBeNull();
    expect(sameNode(before, "gone", after)).toBeNull();
    expect(sameNode(before, "b", after)).toBeNull();
  });
});

describe("placeCard", () => {
  // Screen px: a 600×400 pane (less an 8px inset), a 200×100 card, 8px from its shape.
  const area = { minX: 8, minY: 8, maxX: 592, maxY: 392 };
  const card = { width: 200, height: 100 };
  const box = (minX: number, minY: number, maxX = minX + 100, maxY = minY + 50) => ({ minX, minY, maxX, maxY });

  it("goes right of its shape, level with it, where there is room", () => {
    expect(placeCard(box(100, 150), card, area, [], 8)).toEqual({ left: 208, top: 150 });
  });

  it("goes left of a shape near the right edge, kept inside the pane", () => {
    expect(placeCard(box(380, 340), card, area, [], 8)).toEqual({ left: 172, top: 292 });
  });

  it("goes where it covers none of the shape's neighbours", () => {
    // Near the right edge, with a neighbour on its left: below it instead.
    const neighbour = box(200, 150);
    expect(placeCard(box(380, 150), card, area, [neighbour], 8)).toEqual({ left: 380, top: 208 });
  });

  it("covers a neighbour rather than leave the pane, then keeps below the shape inside it", () => {
    const everywhere = box(0, 0, 600, 400);
    expect(placeCard(box(100, 150), card, area, [everywhere], 8)).toEqual({ left: 208, top: 150 });
    const wide = { minX: 0, minY: 0, maxX: 560, maxY: 380 };
    expect(placeCard(wide, card, area, [], 8)).toEqual({ left: 8, top: 292 });
  });
});

describe("revealView", () => {
  const viewport = { width: 600, height: 400 };
  const node = { minX: 1000, minY: 500, maxX: 1140, maxY: 564 };
  const middle = (view: { zoom: number; scrollX: number; scrollY: number }) => ({
    x: viewport.width / 2 / view.zoom - view.scrollX,
    y: viewport.height / 2 / view.zoom - view.scrollY,
  });

  it("centres a shape, zoomed in to the legible zoom when the view is smaller", () => {
    const view = revealView(node, { zoom: 0.2, scrollX: 0, scrollY: 0 }, viewport, 0.6875);
    expect(view.zoom).toBe(0.6875);
    expect(middle(view)).toEqual({ x: 1070, y: 532 });
    expect(inView(node, view, viewport)).toBe(true);
  });

  it("keeps a larger zoom", () => {
    expect(revealView(node, { zoom: 1.5, scrollX: 0, scrollY: 0 }, viewport, 0.6875).zoom).toBe(1.5);
  });

  it("zooms out to show a larger area whole, but not below the legible zoom", () => {
    const edge = { minX: 0, minY: 0, maxX: 700, maxY: 300 };
    const whole = revealView(edge, { zoom: 1, scrollX: 0, scrollY: 0 }, viewport, 0.6875);
    expect(whole.zoom).toBeLessThan(1);
    expect(inView(edge, whole, viewport)).toBe(true);
    const huge = { minX: 0, minY: 0, maxX: 3000, maxY: 300 };
    expect(revealView(huge, { zoom: 1, scrollX: 0, scrollY: 0 }, viewport, 0.6875).zoom).toBe(0.6875);
  });
});
