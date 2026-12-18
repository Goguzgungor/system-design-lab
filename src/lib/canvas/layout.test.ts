/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import type { Graph } from "@/lib/content/schema";
import { layoutGraph, referenceSkeletons } from "./layout";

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

  it("leaves room between shapes for an arrow label", () => {
    const label = "replicate asynchronously"; // 24 characters
    const labelled: Graph = { ...graph, edges: [{ from: "c", to: "lb", style: "solid", label }] };
    const { nodes } = layoutGraph(labelled);
    expect(nodes.lb.x - (nodes.c.x + nodes.c.width)).toBeGreaterThan(label.length * 7);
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
