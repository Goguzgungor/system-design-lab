import { describe, expect, it } from "vitest";
import { layoutBoxes, type BoxNode } from "./layout";

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

/** Distance from a point to a box's outline (0 on it). */
function offOutline(p: Point, b: Box): number {
  const inside = p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
  const dx = Math.max(b.x - p.x, 0, p.x - (b.x + b.width));
  const dy = Math.max(b.y - p.y, 0, p.y - (b.y + b.height));
  if (!inside) return Math.hypot(dx, dy);
  return Math.min(p.x - b.x, b.x + b.width - p.x, p.y - b.y, b.y + b.height - p.y);
}

describe("layoutBoxes", () => {
  it("lays a chain of three boxes out left to right, each edge from boundary to boundary", () => {
    const nodes: BoxNode[] = [
      { id: "a", width: 180, height: 72, shape: "rectangle" },
      { id: "b", width: 160, height: 90, shape: "ellipse" },
      { id: "c", width: 120, height: 60, shape: "diamond" },
    ];
    const edges = [
      { from: "a", to: "b", label: { width: 60, height: 20 } },
      { from: "b", to: "c" },
    ];
    const { nodes: boxes, edges: routes } = layoutBoxes(nodes, edges, "LR");
    expect(boxes.a.x).toBeLessThan(boxes.b.x);
    expect(boxes.b.x).toBeLessThan(boxes.c.x);
    for (const n of nodes) expect([boxes[n.id].width, boxes[n.id].height]).toEqual([n.width, n.height]);
    edges.forEach((e, i) => {
      const route = routes[i];
      expect(offOutline(route[0], boxes[e.from])).toBeLessThanOrEqual(1);
      expect(offOutline(route[route.length - 1], boxes[e.to])).toBeLessThanOrEqual(1);
    });
  });

  it("keeps a group's boxes together inside the group's box", () => {
    const nodes: BoxNode[] = ["a", "b", "c", "d"].map((id) => ({ id, width: 140, height: 64, shape: "rectangle" }));
    const edges = [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "a", to: "d" },
    ];
    const { nodes: boxes, groups } = layoutBoxes(nodes, edges, "LR", { groups: [{ id: "g", children: ["b", "c"] }] });
    const g = groups.g;
    for (const id of ["b", "c"]) {
      const b = boxes[id];
      expect(b.x).toBeGreaterThan(g.x);
      expect(b.y).toBeGreaterThan(g.y);
      expect(b.x + b.width).toBeLessThan(g.x + g.width);
      expect(b.y + b.height).toBeLessThan(g.y + g.height);
    }
    for (const id of ["a", "d"]) {
      const b = boxes[id];
      const overlaps = b.x < g.x + g.width && g.x < b.x + b.width && b.y < g.y + g.height && g.y < b.y + b.height;
      expect(overlaps).toBe(false);
    }
  });
});
