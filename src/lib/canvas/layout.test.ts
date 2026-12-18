/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseQuestion } from "@/lib/content/parse";
import type { Graph } from "@/lib/content/schema";
import { LABEL_FONT_SIZE, layoutGraph, referenceSkeletons } from "./layout";
import { textWidth } from "./text";

const graph: Graph = {
  direction: "LR",
  nodes: [
    { id: "c", type: "client" },
    { id: "lb", type: "load-balancer", label: "Edge LB", note: "L7" },
    { id: "db", type: "sql-db" },
  ],
  edges: [
    { from: "c", to: "lb", style: "solid" },
    { from: "lb", to: "db", style: "dashed", label: "async" },
  ],
};

describe("layoutGraph", () => {
  it("gives every node finite coordinates and increasing x for an LR chain", () => {
    const l = layoutGraph(graph);
    for (const b of Object.values(l.nodes)) {
      for (const v of Object.values(b)) expect(Number.isFinite(v)).toBe(true);
    }
    expect(l.nodes.c.x).toBeLessThan(l.nodes.lb.x);
    expect(l.nodes.lb.x).toBeLessThan(l.nodes.db.x);
    expect(l.width).toBeGreaterThan(0);
    expect(l.height).toBeGreaterThan(0);
  });

  it("wraps a long arrow label and leaves room between shapes for it", () => {
    const label = "replicate asynchronously";
    const labelled: Graph = { ...graph, edges: [{ from: "c", to: "lb", style: "solid", label }] };
    const { nodes, labels } = layoutGraph(labelled);
    const lines = labels.edges[0]!.split("\n");
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe(label);
    const widest = Math.max(...lines.map((l) => textWidth(l, LABEL_FONT_SIZE)));
    expect(nodes.lb.x - (nodes.c.x + nodes.c.width)).toBeGreaterThan(widest);
  });

  it("makes a shape tall enough for a long wrapped label", () => {
    const long: Graph = {
      ...graph,
      nodes: graph.nodes.map((n) =>
        n.id === "lb" ? { ...n, label: "Regional load balancer for every edge site", note: "L7, TLS termination" } : n,
      ),
    };
    const short = layoutGraph(graph);
    const { nodes, labels } = layoutGraph(long);
    const lines = labels.nodes.lb.split("\n");
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) expect(textWidth(line, LABEL_FONT_SIZE)).toBeLessThan(nodes.lb.width - 10);
    expect(nodes.lb.height).toBeGreaterThan(short.nodes.lb.height);
    expect(nodes.lb.height).toBeGreaterThanOrEqual(lines.length * LABEL_FONT_SIZE * 1.25 + 10);
  });

  it("widens a shape for a word that cannot break, instead of splitting it", () => {
    const word = "AuroraServerlessCluster";
    const long: Graph = { ...graph, nodes: graph.nodes.map((n) => (n.id === "db" ? { ...n, label: word } : n)) };
    const { nodes, labels } = layoutGraph(long);
    expect(labels.nodes.db).toBe(word);
    // The text fits the square inscribed in the ellipse, less Excalidraw's padding.
    expect(Math.round((nodes.db.width / 2) * Math.SQRT2) - 10).toBeGreaterThanOrEqual(textWidth(word, LABEL_FONT_SIZE));
  });

  it("lays the graph out in the requested direction instead of its own", () => {
    const own = layoutGraph(graph);
    const tb = layoutGraph(graph, { direction: "TB" });
    expect(own.direction).toBe("LR");
    expect(tb.direction).toBe("TB");
    expect(tb.nodes.c.y).toBeLessThan(tb.nodes.lb.y);
    expect(tb.nodes.lb.y).toBeLessThan(tb.nodes.db.y);
    expect(tb.width).toBeLessThan(own.width);
  });

  it("routes no arrow through a shape it does not connect", () => {
    // Small enough to read, and plain dagre routes cut through a neighbour here in both directions.
    const busy: Graph = {
      direction: "LR",
      nodes: [
        { id: "worker", type: "worker" },
        { id: "stream", type: "event-stream" },
        { id: "gateway", type: "api-gateway" },
        { id: "db", type: "sql-db" },
        { id: "cache", type: "cache" },
      ],
      edges: [
        { from: "stream", to: "db", style: "solid" },
        { from: "worker", to: "gateway", style: "solid", label: "add to seen filter" },
        { from: "worker", to: "db", style: "solid", label: "reads" },
        { from: "stream", to: "gateway", style: "solid", label: "score" },
        { from: "gateway", to: "cache", style: "solid", label: "fan out" },
      ],
    };
    const inside = (p: { x: number; y: number }, b: { x: number; y: number; width: number; height: number }) =>
      p.x > b.x + 2 && p.x < b.x + b.width - 2 && p.y > b.y + 2 && p.y < b.y + b.height - 2;
    for (const direction of ["LR", "TB"] as const) {
      const { nodes, edges } = layoutGraph(busy, { direction });
      busy.edges.forEach((edge, i) => {
        const route = edges[i];
        for (const [id, box] of Object.entries(nodes)) {
          if (id === edge.from || id === edge.to) continue;
          for (let k = 0; k + 1 < route.length; k++) {
            for (let t = 0; t <= 1; t += 0.01) {
              const p = { x: route[k].x + (route[k + 1].x - route[k].x) * t, y: route[k].y + (route[k + 1].y - route[k].y) * t };
              expect(inside(p, box), `${direction}: ${edge.from}->${edge.to} through ${id}`).toBe(false);
            }
          }
        }
      });
    }
  });

  it("keeps two edges between the same pair of shapes apart", () => {
    const parallel: Graph = {
      direction: "LR",
      nodes: [
        { id: "a", type: "service" },
        { id: "b", type: "sql-db" },
      ],
      edges: [
        { from: "a", to: "b", style: "solid", label: "writes" },
        { from: "a", to: "b", style: "dashed", label: "nightly export" },
      ],
    };
    const { edges } = layoutGraph(parallel);
    expect(edges).toHaveLength(2);
    expect(edges[0]).not.toEqual(edges[1]);
    const arrows = (referenceSkeletons(parallel) as unknown as Record<string, any>[]).filter((e) => e.type === "arrow");
    expect(arrows.map((a) => a.label.text.replace(/\n/g, " "))).toEqual(["writes", "nightly export"]);
    // Each label sits on its own route, so they do not overlap.
    const middle = (route: { x: number; y: number }[]) => route[Math.floor(route.length / 2)];
    expect(Math.abs(middle(edges[0]).y - middle(edges[1]).y)).toBeGreaterThan(LABEL_FONT_SIZE);
  });
});

describe("layoutGraph on the densest references", () => {
  const load = (slug: string) => {
    const file = path.resolve(import.meta.dirname, `../../../content/questions/${slug}.md`);
    const parsed = parseQuestion(`${slug}.md`, fs.readFileSync(file, "utf8"));
    if (!parsed.value) throw new Error(parsed.errors.join("; "));
    return parsed.value.graph;
  };
  type Point = { x: number; y: number };
  const length = (route: Point[]) =>
    route.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - route[i].x, p.y - route[i].y), 0);

  // Measured before the spacing was tightened: chat-system left to right was 3281×1057 with a
  // 3431 px arrow, top to bottom 1272×2374 with a 2748 px one; rate-limiter left to right 1864×464,
  // top to bottom 576×1360.
  it("keeps the chat system's drawing and its longest arrows shorter in both directions", () => {
    const graph = load("chat-system");
    const lr = layoutGraph(graph, { direction: "LR" });
    const tb = layoutGraph(graph, { direction: "TB" });
    expect(lr.width).toBeLessThan(3000);
    expect(Math.max(...lr.edges.map(length))).toBeLessThan(3250);
    expect(tb.height).toBeLessThan(2250);
    expect(Math.max(...tb.edges.map(length))).toBeLessThan(2700);
  });

  it("keeps the rate limiter's drawing narrower left to right and shorter top to bottom", () => {
    const graph = load("rate-limiter");
    expect(layoutGraph(graph, { direction: "LR" }).width).toBeLessThan(1750);
    expect(layoutGraph(graph, { direction: "TB" }).height).toBeLessThan(1250);
  });

  it("keeps arrow labels clear of other arrows over every question, as before it was tightened", () => {
    // A label sits at its arrow's middle point (Excalidraw's place for it); another arrow passing
    // through its text counts once. Before the spacing was tightened all 40 references had 30 such
    // crossings left to right and 20 top to bottom; the first tightening doubled them.
    const dir = path.resolve(import.meta.dirname, "../../../content/questions");
    const slugs = fs.readdirSync(dir).filter((n) => n.endsWith(".md") && !n.startsWith("_")).map((n) => n.slice(0, -3));
    const through = (a: Point, b: Point, box: { minX: number; minY: number; maxX: number; maxY: number }) => {
      // Liang–Barsky: whether segment a-b enters the box.
      let t0 = 0;
      let t1 = 1;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      for (const [p, q] of [
        [-dx, a.x - box.minX],
        [dx, box.maxX - a.x],
        [-dy, a.y - box.minY],
        [dy, box.maxY - a.y],
      ]) {
        if (p === 0) {
          if (q < 0) return false;
          continue;
        }
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
        if (t0 > t1) return false;
      }
      return true;
    };
    const middle = (route: Point[]): Point => {
      const n = route.length;
      if (n % 2 === 1) return route[(n - 1) / 2];
      const [a, b] = [route[n / 2 - 1], route[n / 2]];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    const crossings = (direction: "LR" | "TB") => {
      let count = 0;
      for (const slug of slugs) {
        const { edges, labels } = layoutGraph(load(slug), { direction });
        edges.forEach((route, i) => {
          const text = labels.edges[i];
          if (!text) return;
          const lines = text.split("\n");
          const width = Math.max(...lines.map((line) => textWidth(line, LABEL_FONT_SIZE)));
          const height = lines.length * LABEL_FONT_SIZE * 1.25;
          const c = middle(route);
          // The text's box, less a 2px rim.
          const box = { minX: c.x - width / 2 + 2, minY: c.y - height / 2 + 2, maxX: c.x + width / 2 - 2, maxY: c.y + height / 2 - 2 };
          edges.forEach((other, j) => {
            if (j !== i && other.slice(1).some((p, k) => through(other[k], p, box))) count++;
          });
        });
      }
      return count;
    };
    expect(crossings("LR")).toBeLessThanOrEqual(30);
    expect(crossings("TB")).toBeLessThanOrEqual(20);
  });

  it("wraps arrow labels wider top to bottom (where height runs out) than left to right", () => {
    const graph = load("chat-system");
    const lines = (direction: "LR" | "TB") =>
      layoutGraph(graph, { direction })
        .labels.edges.filter((label): label is string => !!label)
        .flatMap((label) => label.split("\n"));
    const widest = (direction: "LR" | "TB") => Math.max(...lines(direction).map((l) => textWidth(l, LABEL_FONT_SIZE)));
    expect(widest("TB")).toBeGreaterThan(widest("LR"));
    expect(lines("TB").length).toBeLessThan(lines("LR").length);
  });
});

describe("referenceSkeletons", () => {
  it("emits one arrow per edge bound to ref ids, dashed where requested", () => {
    const els = referenceSkeletons(graph) as unknown as Record<string, any>[];
    const arrows = els.filter((e) => e.type === "arrow");
    expect(arrows).toHaveLength(2);
    expect(arrows[0].start.id).toBe("ref-c");
    expect(arrows[0].end.id).toBe("ref-lb");
    expect(arrows[0].strokeStyle).toBeUndefined();
    expect(arrows[1].strokeStyle).toBe("dashed");
    expect(arrows[1].label.text).toBe("async");
    expect(arrows[1].endArrowhead).toBe("arrow");
  });

  it("routes every arrow from its source shape to its target shape", () => {
    const near = (p: [number, number], b: { x: number; y: number; width: number; height: number }) =>
      p[0] >= b.x - 2 && p[0] <= b.x + b.width + 2 && p[1] >= b.y - 2 && p[1] <= b.y + b.height + 2;
    const tb: Graph = {
      direction: "TB",
      nodes: [...graph.nodes, { id: "cache", type: "cache" }],
      edges: [...graph.edges, { from: "c", to: "db", style: "solid" }, { from: "lb", to: "cache", style: "solid" }],
    };
    for (const g of [graph, tb]) {
      const { nodes } = layoutGraph(g);
      const arrows = (referenceSkeletons(g) as unknown as Record<string, any>[]).filter((e) => e.type === "arrow");
      g.edges.forEach((edge, i) => {
        const a = arrows[i];
        const points = a.points as [number, number][];
        expect(points.length).toBeGreaterThanOrEqual(2);
        expect(points[0]).toEqual([0, 0]);
        const absolute = points.map(([px, py]) => [a.x + px, a.y + py] as [number, number]);
        expect(near(absolute[0], nodes[edge.from])).toBe(true);
        expect(near(absolute[absolute.length - 1], nodes[edge.to])).toBe(true);
        const xs = points.map((p) => p[0]);
        const ys = points.map((p) => p[1]);
        expect(a.width).toBeCloseTo(Math.max(...xs) - Math.min(...xs));
        expect(a.height).toBeCloseTo(Math.max(...ys) - Math.min(...ys));
      });
    }
  });

  it("labels nodes with label and note", () => {
    const els = referenceSkeletons(graph) as unknown as Record<string, any>[];
    const lb = els.find((e) => e.id === "ref-lb")!;
    expect(lb.label.text).toBe("Edge LB\n(L7)");
    expect(els.find((e) => e.id === "ref-db")!.type).toBe("ellipse");
    expect(els.find((e) => e.id === "ref-c")!.label.text).toBe("Client");
  });
});
