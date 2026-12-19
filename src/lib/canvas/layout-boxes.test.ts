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

  it("keeps room around a box for what goes with it, and still routes its arrows from its own outline", () => {
    const nodes: BoxNode[] = [
      { id: "a", width: 180, height: 72, shape: "rectangle" },
      // Text 16 below b and a little wider than it, and an arrow sticking out to its right.
      { id: "b", width: 180, height: 72, shape: "rectangle", margin: { top: 0, right: 150, bottom: 41, left: 10 } },
      { id: "c", width: 180, height: 72, shape: "rectangle" },
      { id: "d", width: 180, height: 72, shape: "rectangle" },
    ];
    const edges = [
      { from: "a", to: "b" },
      { from: "a", to: "c" },
      { from: "b", to: "d" },
    ];
    const { nodes: boxes, edges: routes } = layoutBoxes(nodes, edges, "LR");
    const footprint = (n: BoxNode) => {
      const b = boxes[n.id];
      const m = n.margin ?? { top: 0, right: 0, bottom: 0, left: 0 };
      return { x: b.x - m.left, y: b.y - m.top, width: b.width + m.left + m.right, height: b.height + m.top + m.bottom };
    };
    const apart = (p: Box, q: Box) => p.x >= q.x + q.width || q.x >= p.x + p.width || p.y >= q.y + q.height || q.y >= p.y + p.height;
    for (const n of nodes) {
      expect([boxes[n.id].width, boxes[n.id].height]).toEqual([n.width, n.height]);
      for (const m of nodes) if (m !== n) expect(apart(footprint(n), footprint(m)), `${n.id} / ${m.id}`).toBe(true);
    }
    edges.forEach((e, i) => {
      const route = routes[i];
      expect(offOutline(route[0], boxes[e.from])).toBeLessThanOrEqual(1);
      expect(offOutline(route[route.length - 1], boxes[e.to])).toBeLessThanOrEqual(1);
    });
  });

  it("makes room for each arrow label at its arrow's middle, apart from the boxes and from each other", () => {
    const nodes: BoxNode[] = [
      { id: "api", width: 180, height: 72, shape: "rectangle" },
      { id: "db", width: 180, height: 84, shape: "ellipse" },
      { id: "cache", width: 180, height: 72, shape: "rectangle" },
    ];
    const label = { width: 50, height: 25 };
    // Two labelled arrows between the same two boxes (reads and writes), and one more.
    const edges = [
      { from: "api", to: "db", label },
      { from: "api", to: "db", label: { width: 70, height: 25 } },
      { from: "api", to: "cache", label },
    ];
    const { nodes: boxes, edges: routes, labels } = layoutBoxes(nodes, edges, "LR");
    const labelBox = (i: number) => {
      const size = edges[i].label;
      const at = labels[i]!;
      return { x: at.x - size.width / 2, y: at.y - size.height / 2, width: size.width, height: size.height };
    };
    const apart = (p: Box, q: Box) => p.x >= q.x + q.width || q.x >= p.x + p.width || p.y >= q.y + q.height || q.y >= p.y + p.height;
    edges.forEach((_, i) => {
      // Excalidraw puts a label on its arrow's middle point (the routes have an odd number of points).
      const route = routes[i];
      expect(route.length % 2).toBe(1);
      expect(route[(route.length - 1) / 2]).toEqual(labels[i]);
      for (const id of Object.keys(boxes)) expect(apart(labelBox(i), boxes[id]), `label ${i} / ${id}`).toBe(true);
    });
    expect(labels[0]).not.toEqual(labels[1]);
    expect(apart(labelBox(0), labelBox(1))).toBe(true);
    expect(apart(labelBox(0), labelBox(2)) && apart(labelBox(1), labelBox(2))).toBe(true);
  });
});
