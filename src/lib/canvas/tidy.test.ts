/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import messy from "./__fixtures__/messy-scene.json";
import { tidyElements } from "./tidy";

type El = Record<string, any>;
type Point = { x: number; y: number };
type Box = { minX: number; minY: number; maxX: number; maxY: number };

const scene = (): El[] => structuredClone(messy) as El[];
const byId = (elements: readonly unknown[]) => new Map((elements as El[]).map((e) => [e.id as string, e]));

const NODES = ["auth", "client", "lb", "api", "db"];
/** Arrows bound at both ends, with the shape each starts and ends at. */
const EDGES = [
  { id: "a-https", from: "client", to: "lb", labelId: "a-https-label" },
  { id: "a-elbow", from: "lb", to: "api" },
  { id: "a-sql", from: "api", to: "db" },
];
/** What is not part of the graph and does not go with a shape. */
const REST = ["far-note", "line", "scribble", "logo"];

const absolute = (e: El): Point[] => (e.points as number[][]).map(([px, py]) => ({ x: e.x + px, y: e.y + py }));

function boxOf(e: El): Box {
  if (Array.isArray(e.points)) {
    const ps = absolute(e);
    return {
      minX: Math.min(...ps.map((p) => p.x)),
      minY: Math.min(...ps.map((p) => p.y)),
      maxX: Math.max(...ps.map((p) => p.x)),
      maxY: Math.max(...ps.map((p) => p.y)),
    };
  }
  return { minX: e.x, minY: e.y, maxX: e.x + e.width, maxY: e.y + e.height };
}

const union = (boxes: Box[]): Box => ({
  minX: Math.min(...boxes.map((b) => b.minX)),
  minY: Math.min(...boxes.map((b) => b.minY)),
  maxX: Math.max(...boxes.map((b) => b.maxX)),
  maxY: Math.max(...boxes.map((b) => b.maxY)),
});

const overlap = (a: Box, b: Box) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
const inside = (inner: Box, outer: Box, slack = 0.5) =>
  inner.minX >= outer.minX - slack &&
  inner.minY >= outer.minY - slack &&
  inner.maxX <= outer.maxX + slack &&
  inner.maxY <= outer.maxY + slack;

/** Distance from a point to a box's outline (0 on it). */
function offOutline(p: Point, b: Box): number {
  const within = p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;
  if (!within) return Math.hypot(Math.max(b.minX - p.x, 0, p.x - b.maxX), Math.max(b.minY - p.y, 0, p.y - b.maxY));
  return Math.min(p.x - b.minX, b.maxX - p.x, p.y - b.minY, b.maxY - p.y);
}

/** Where Excalidraw puts an arrow's label: its middle point, or the middle of its middle segment. */
function middle(points: Point[]): Point {
  const n = points.length;
  if (n % 2 === 1) return points[(n - 1) / 2];
  const [a, b] = [points[n / 2 - 1], points[n / 2]];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

const delta = (before: El, after: El) => ({ x: after.x - before.x, y: after.y - before.y });
function expectMove(actual: Point, expected: Point) {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
}

function tidied(input: El[] = scene()): El[] {
  const out = tidyElements(input);
  expect(out).not.toBeNull();
  return out as El[];
}

describe("tidyElements on a messy drawing", () => {
  it("keeps every element, in order, and leaves the deleted one untouched", () => {
    const input = scene();
    const out = tidied(input);
    expect(out.map((e) => e.id)).toEqual(input.map((e) => e.id));
    expect(byId(out).get("gone")).toBe(input.find((e) => e.id === "gone"));
  });

  it("lays the shapes out without overlaps, left to right along the arrows", () => {
    const after = byId(tidied());
    const boxes = NODES.map((id) => boxOf(after.get(id)!));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j]), `${NODES[i]} / ${NODES[j]}`).toBe(false);
    }
    for (const edge of EDGES) expect(after.get(edge.from)!.x).toBeLessThan(after.get(edge.to)!.x);
  });

  it("keeps the shapes' sizes and looks", () => {
    const before = byId(scene());
    const after = byId(tidied());
    for (const id of NODES) {
      const look = { ...before.get(id)! };
      for (const key of ["x", "y", "version", "versionNonce", "updated"]) delete look[key];
      expect(after.get(id)).toMatchObject(look);
    }
  });

  it("keeps every label in its shape", () => {
    const after = tidied();
    const all = byId(after);
    const labels = after.filter((e) => e.type === "text" && e.containerId && all.get(e.containerId)?.type !== "arrow");
    expect(labels.map((e) => e.containerId).sort()).toEqual(["api", "client", "db", "lb"]);
    for (const label of labels) expect(inside(boxOf(label), boxOf(all.get(label.containerId)!))).toBe(true);
    // The shape labelled by free text inside it keeps that text inside.
    expect(inside(boxOf(all.get("auth-text")!), boxOf(all.get("auth")!))).toBe(true);
  });

  it("routes each arrow between its shapes, bindings kept and no longer elbowed", () => {
    const before = byId(scene());
    const after = byId(tidied());
    for (const edge of EDGES) {
      const arrow = after.get(edge.id)!;
      expect(arrow.startBinding.elementId).toBe(edge.from);
      expect(arrow.endBinding.elementId).toBe(edge.to);
      expect(arrow.elbowed).toBe(false);
      expect(arrow.startBinding.fixedPoint).toBeUndefined();
      expect(arrow.points[0]).toEqual([0, 0]);
      const points = absolute(arrow);
      expect(offOutline(points[0], boxOf(after.get(edge.from)!))).toBeLessThanOrEqual(2);
      expect(offOutline(points[points.length - 1], boxOf(after.get(edge.to)!))).toBeLessThanOrEqual(2);
      // The shapes still list the arrow.
      for (const end of [edge.from, edge.to]) {
        expect(after.get(end)!.boundElements).toEqual(before.get(end)!.boundElements);
      }
    }
  });

  it("puts the arrow's label at its middle", () => {
    const after = byId(tidied());
    const label = after.get("a-https-label")!;
    expect(label.containerId).toBe("a-https");
    const mid = middle(absolute(after.get("a-https")!));
    expect(Math.abs(label.x + label.width / 2 - mid.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(label.y + label.height / 2 - mid.y)).toBeLessThanOrEqual(2);
  });

  it("moves free text next to a shape, and an arrow bound only to it, with that shape", () => {
    const before = byId(scene());
    const after = byId(tidied());
    const db = delta(before.get("db")!, after.get("db")!);
    const api = delta(before.get("api")!, after.get("api")!);
    expect(Math.hypot(db.x, db.y)).toBeGreaterThan(1);
    expectMove(delta(before.get("near-db")!, after.get("near-db")!), db);
    expectMove(delta(before.get("a-loose")!, after.get("a-loose")!), api);
    expect(after.get("a-loose")!.points).toEqual(before.get("a-loose")!.points);
    expect(after.get("a-loose")!.startBinding.elementId).toBe("api");
  });

  it("keeps what is not part of the graph together, below the layout", () => {
    const before = byId(scene());
    const out = tidied();
    const after = byId(out);
    const moved = REST.map((id) => delta(before.get(id)!, after.get(id)!));
    for (const d of moved) {
      expect(d.x).toBeCloseTo(moved[0].x, 6);
      expect(d.y).toBeCloseTo(moved[0].y, 6);
    }
    const layout = union(out.filter((e) => !e.isDeleted && !REST.includes(e.id)).map(boxOf));
    for (const id of REST) expect(boxOf(after.get(id)!).minY).toBeGreaterThan(layout.maxY);
  });

  it("puts the layout's top-left corner where the drawing's was", () => {
    const input = scene();
    const drawing = union(input.filter((e) => !e.isDeleted).map(boxOf));
    const out = tidied(input);
    const layout = union(out.filter((e) => !e.isDeleted && !REST.includes(e.id)).map(boxOf));
    expect(Math.abs(layout.minX - drawing.minX)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.minY - drawing.minY)).toBeLessThanOrEqual(1);
  });

  it("keeps a frame around everything in it, with its name", () => {
    const after = tidied();
    const frame = after.find((e) => e.id === "backend")!;
    expect(frame.name).toBe("Backend");
    const members = after.filter((e) => e.frameId === "backend");
    expect(members.map((e) => e.id).sort()).toEqual(["a-sql", "api", "api-label", "db", "db-label"]);
    for (const member of members) expect(inside(boxOf(member), boxOf(frame)), member.id).toBe(true);
    // No shape outside the frame is drawn inside it.
    for (const id of ["auth", "client", "lb"]) expect(overlap(boxOf(after.find((e) => e.id === id)!), boxOf(frame))).toBe(false);
  });

  it("bumps the version of everything it moves and never changes its input", () => {
    const input = scene();
    const copy = structuredClone(input);
    const out = tidied(input);
    expect(input).toEqual(copy);
    const before = byId(copy);
    for (const el of out) {
      const old = before.get(el.id)!;
      const moved = el.x !== old.x || el.y !== old.y || JSON.stringify(el.points) !== JSON.stringify(old.points);
      if (moved) {
        expect(el.version, el.id).toBeGreaterThan(old.version);
        expect(el.versionNonce, el.id).not.toBe(old.versionNonce);
      } else {
        expect(el.version, el.id).toBe(old.version);
      }
    }
  });

  it("changes nothing when run again", () => {
    const once = tidied();
    const twice = tidied(once);
    const first = byId(once);
    for (const el of twice) {
      const was = first.get(el.id)!;
      expect(Math.abs(el.x - was.x), el.id).toBeLessThanOrEqual(1);
      expect(Math.abs(el.y - was.y), el.id).toBeLessThanOrEqual(1);
      if (Array.isArray(el.points)) {
        (el.points as number[][]).forEach(([px, py], i) => {
          expect(Math.abs(px - was.points[i][0]), el.id).toBeLessThanOrEqual(1);
          expect(Math.abs(py - was.points[i][1]), el.id).toBeLessThanOrEqual(1);
        });
      }
    }
  });
});

describe("tidyElements", () => {
  it("returns null when nothing on the canvas is a node", () => {
    const input = scene().filter((e) => REST.includes(e.id) || e.id === "near-db");
    expect(tidyElements(input)).toBeNull();
    expect(tidyElements([])).toBeNull();
  });

  it("moves a ? note with the shape it is about, and never lays it out", () => {
    const flag = { sdlMarker: true };
    const marker: El[] = [
      {
        ...scene().find((e) => e.id === "auth"),
        id: "m",
        x: 900,
        y: 300,
        width: 220,
        height: 60,
        customData: flag,
        strokeStyle: "dashed",
        boundElements: [
          { type: "text", id: "m-text" },
          { type: "arrow", id: "m-arrow" },
        ],
      },
      {
        ...scene().find((e) => e.id === "api-label"),
        id: "m-text",
        containerId: "m",
        frameId: null,
        x: 910,
        y: 317.5,
        width: 200,
        text: "? What if it fails?",
        originalText: "? What if it fails?",
        customData: flag,
      },
      {
        ...scene().find((e) => e.id === "a-sql"),
        id: "m-arrow",
        frameId: null,
        x: 900,
        y: 330,
        points: [
          [0, 0],
          [-80, 86],
        ],
        startBinding: { elementId: "m", focus: 0, gap: 1 },
        endBinding: { elementId: "api", focus: 0, gap: 4 },
        strokeStyle: "dashed",
        customData: flag,
      },
    ];
    const input = [...scene(), ...marker];
    input.find((e) => e.id === "api")!.boundElements.push({ type: "arrow", id: "m-arrow" });
    const before = byId(input);
    const after = byId(tidied(input));
    const api = delta(before.get("api")!, after.get("api")!);
    for (const id of ["m", "m-text", "m-arrow"]) expectMove(delta(before.get(id)!, after.get(id)!), api);
    expect(after.get("m-arrow")!.points).toEqual(before.get("m-arrow")!.points);
    // The rest of the layout is the same as without the note.
    const plain = byId(tidied());
    for (const id of NODES) {
      expect(after.get(id)!.x - after.get("client")!.x).toBeCloseTo(plain.get(id)!.x - plain.get("client")!.x, 6);
      expect(after.get(id)!.y - after.get("client")!.y).toBeCloseTo(plain.get(id)!.y - plain.get("client")!.y, 6);
    }
  });
});
