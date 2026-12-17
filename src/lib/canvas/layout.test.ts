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

  it("labels nodes with label and note", () => {
    const els = referenceSkeletons(graph) as unknown as Record<string, any>[];
    const lb = els.find((e) => e.id === "ref-lb")!;
    expect(lb.label.text).toBe("Edge LB\n(L7)");
    expect(els.find((e) => e.id === "ref-db")!.type).toBe("ellipse");
    expect(els.find((e) => e.id === "ref-c")!.label.text).toBe("Client");
  });
});
