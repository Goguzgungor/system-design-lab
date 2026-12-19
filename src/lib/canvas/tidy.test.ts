/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import messy from "./__fixtures__/messy-scene.json";
import { FRAME_TITLE_ROOM, tidyElements, tidyScene } from "./tidy";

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
  { id: "a-sql", from: "api", to: "db", labelId: "a-sql-label" },
  { id: "a-read", from: "api", to: "db", labelId: "a-read-label" },
];
const EDGE_LABELS = EDGES.flatMap((e) => (e.labelId ? [e.labelId] : []));
/** What is not part of the graph and does not go with a shape. */
const REST = ["far-note", "line", "scribble", "logo"];
/** An arrow from a shape to something of the rest. */
const SPLIT = ["a-split"];
/** The ? note in the frame: its box, label and arrow. */
const FRAME_NOTE = ["fm", "fm-text", "fm-arrow"];
/** Text that goes with a shape: free text near it, and the free text labelling it. */
const ATTACHED_TEXT = { "near-db": "db", "auth-text": "auth" } as Record<string, string>;
/** The laid-out part: everything but the rest and the arrow into it. */
const laidOut = (elements: El[]) => elements.filter((e) => !e.isDeleted && !REST.includes(e.id) && !SPLIT.includes(e.id));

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
    expect(labels.map((e) => e.containerId).sort()).toEqual(["api", "client", "db", "fm", "lb"]);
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

  it("puts each arrow's label at its middle, where the layout made room for it", () => {
    const after = byId(tidied());
    for (const edge of EDGES.filter((e) => e.labelId)) {
      const label = after.get(edge.labelId!)!;
      expect(label.containerId).toBe(edge.id);
      const mid = middle(absolute(after.get(edge.id)!));
      expect(Math.abs(label.x + label.width / 2 - mid.x), edge.id).toBeLessThanOrEqual(2);
      expect(Math.abs(label.y + label.height / 2 - mid.y), edge.id).toBeLessThanOrEqual(2);
      // Clear of every shape (and of the frame's own outline), and of the other labels.
      for (const id of NODES) expect(overlap(boxOf(label), boxOf(after.get(id)!)), `${edge.labelId} / ${id}`).toBe(false);
      for (const other of EDGE_LABELS) {
        if (other !== edge.labelId) expect(overlap(boxOf(label), boxOf(after.get(other)!)), `${edge.labelId} / ${other}`).toBe(false);
      }
    }
    // The two arrows between the API and the database are apart.
    expect(middle(absolute(after.get("a-sql")!))).not.toEqual(middle(absolute(after.get("a-read")!)));
  });

  it("keeps room for the text that goes with a shape: it never lands on another shape", () => {
    const after = byId(tidied());
    for (const [text, owner] of Object.entries(ATTACHED_TEXT)) {
      for (const id of NODES) {
        if (id !== owner) expect(overlap(boxOf(after.get(text)!), boxOf(after.get(id)!)), `${text} / ${id}`).toBe(false);
      }
    }
    // Nor an arrow sticking out of a shape.
    for (const id of NODES) {
      if (id !== "api") expect(overlap(boxOf(after.get("a-loose")!), boxOf(after.get(id)!)), `a-loose / ${id}`).toBe(false);
    }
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
    const layout = union(laidOut(out).map(boxOf));
    for (const id of REST) expect(boxOf(after.get(id)!).minY).toBeGreaterThan(layout.maxY);
  });

  it("puts the layout's top-left corner where the drawing's was", () => {
    const input = scene();
    const drawing = union(input.filter((e) => !e.isDeleted).map(boxOf));
    const out = tidied(input);
    const layout = union(laidOut(out).map(boxOf));
    expect(Math.abs(layout.minX - drawing.minX)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.minY - drawing.minY)).toBeLessThanOrEqual(1);
  });

  it("keeps a frame around everything in it, with its name, and room for the name above it", () => {
    const after = tidied();
    const frame = after.find((e) => e.id === "backend")!;
    expect(frame.name).toBe("Backend");
    const members = after.filter((e) => e.frameId === "backend");
    expect(members.map((e) => e.id).sort()).toEqual(
      ["a-read", "a-read-label", "a-sql", "a-sql-label", "api", "api-label", "db", "db-label", "fm", "fm-arrow", "fm-text", "frame-icon"].sort(),
    );
    for (const member of members) expect(inside(boxOf(member), boxOf(frame)), member.id).toBe(true);
    // Nothing else is drawn inside it (but text that goes with one of its shapes, kept by it), nor where
    // its name goes, just above it.
    const box = boxOf(frame);
    const title = { ...box, minY: box.minY - FRAME_TITLE_ROOM, maxY: box.minY };
    for (const el of after) {
      if (el.isDeleted || el.frameId === "backend" || el.id === "backend" || Array.isArray(el.points)) continue;
      expect(overlap(boxOf(el), title), `${el.id} / title`).toBe(false);
      if (el.id === "near-db") continue;
      expect(overlap(boxOf(el), box), el.id).toBe(false);
    }
  });

  it("keeps an image and a ? note in a frame as they were, inside it", () => {
    const before = byId(scene());
    const after = byId(tidied());
    const frame = boxOf(after.get("backend")!);
    const icon = after.get("frame-icon")!;
    for (const key of ["type", "width", "height", "fileId", "status", "scale", "crop", "frameId"]) {
      expect(icon[key], key).toEqual(before.get("frame-icon")![key]);
    }
    expect(inside(boxOf(icon), frame)).toBe(true);
    // The note keeps its look, its label, its place by the database and its arrow to it.
    const db = delta(before.get("db")!, after.get("db")!);
    for (const id of FRAME_NOTE) {
      expect(after.get(id)!.frameId, id).toBe("backend");
      expect(after.get(id)!.customData, id).toEqual(before.get(id)!.customData);
      expectMove(delta(before.get(id)!, after.get(id)!), db);
    }
    expect(after.get("fm-arrow")!.startBinding.elementId).toBe("fm");
    expect(after.get("fm-arrow")!.endBinding.elementId).toBe("db");
    expect(after.get("db")!.boundElements).toEqual(before.get("db")!.boundElements);
    expect(inside(boxOf(after.get("fm-text")!), boxOf(after.get("fm")!))).toBe(true);
  });

  it("makes an elbow arrow from a shape to the rest a plain one, still bound at both ends", () => {
    const before = byId(scene());
    const after = byId(tidied());
    const arrow = after.get("a-split")!;
    expect(arrow.elbowed).toBe(false);
    expect(arrow.roundness).toEqual({ type: 2 });
    expect(arrow.startBinding.elementId).toBe("client");
    expect(arrow.endBinding.elementId).toBe("logo");
    expect(arrow.startBinding.fixedPoint).toBeUndefined();
    expect(arrow.endBinding.fixedPoint).toBeUndefined();
    for (const key of ["fixedSegments", "startIsSpecial", "endIsSpecial"]) expect(arrow[key], key).toBeUndefined();
    // Straight from end to end (its right angles would not survive the move), the ends going with what
    // they are bound to.
    expect(arrow.points).toHaveLength(2);
    expect(arrow.points[0]).toEqual([0, 0]);
    const points = absolute(arrow);
    const was = absolute(before.get("a-split")!);
    expectMove({ x: points[0].x - was[0].x, y: points[0].y - was[0].y }, delta(before.get("client")!, after.get("client")!));
    const [end, wasEnd] = [points[points.length - 1], was[was.length - 1]];
    expectMove({ x: end.x - wasEnd.x, y: end.y - wasEnd.y }, delta(before.get("logo")!, after.get("logo")!));
  });

  it("names what to fit the view to: the laid-out part and its notes, not the rest", () => {
    const result = tidyScene(scene())!;
    const focus = new Set(result.focus);
    for (const id of [...NODES, ...EDGES.map((e) => e.id), ...EDGE_LABELS, "backend", ...FRAME_NOTE, "near-db", "a-loose"]) {
      expect(focus.has(id), id).toBe(true);
    }
    for (const id of [...REST, ...SPLIT, "gone"]) expect(focus.has(id), id).toBe(false);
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

  it("puts a ? note next to the shape it is about, clear of everything, and never lays it out", () => {
    const input = [...scene(), ...note("m", "api", { x: 900, y: 300 })];
    input.find((e) => e.id === "api")!.boundElements.push({ type: "arrow", id: "m-arrow" });
    const out = tidied(input);
    const after = byId(out);
    const m = boxOf(after.get("m")!);
    const api = boxOf(after.get("api")!);
    // Beside the API, clear of every other element (the frame included).
    expect(gap(m, api)).toBeLessThan(400);
    for (const el of out) {
      if (el.isDeleted || ["m", "m-text", "m-arrow"].includes(el.id) || Array.isArray(el.points)) continue;
      expect(overlap(m, boxOf(el)), el.id).toBe(false);
    }
    expect(inside(boxOf(after.get("m-text")!), m)).toBe(true);
    // Its arrow runs from the note to the API, still bound to both.
    const arrow = after.get("m-arrow")!;
    expect(arrow.startBinding.elementId).toBe("m");
    expect(arrow.endBinding.elementId).toBe("api");
    const ends = absolute(arrow);
    expect(offOutline(ends[0], m)).toBeLessThanOrEqual(1);
    expect(offOutline(ends[ends.length - 1], api)).toBeLessThanOrEqual(6);
    // The rest of the layout is the same as without the note.
    const plain = byId(tidied());
    for (const id of NODES) {
      expect(after.get(id)!.x - after.get("client")!.x).toBeCloseTo(plain.get(id)!.x - plain.get("client")!.x, 6);
      expect(after.get(id)!.y - after.get("client")!.y).toBeCloseTo(plain.get(id)!.y - plain.get("client")!.y, 6);
    }
    expect(tidyScene(input)!.focus).toEqual(expect.arrayContaining(["m", "m-text", "m-arrow"]));
  });

  it("keeps a ? note where it was next to its shape when that place is still clear", () => {
    // Two shapes and an arrow; the note 60 right of the second.
    const input = [
      ...simpleShape("a", 0, 0),
      ...simpleShape("b", 400, 300),
      edge("ab", "a", "b"),
      ...note("n", "b", { x: 640, y: 306 }),
    ];
    input.find((e) => e.id === "b")!.boundElements.push({ type: "arrow", id: "n-arrow" });
    const before = byId(input);
    const after = byId(tidied(input));
    const b = delta(before.get("b")!, after.get("b")!);
    expect(Math.hypot(b.x, b.y)).toBeGreaterThan(1);
    for (const id of ["n", "n-text"]) expectMove(delta(before.get(id)!, after.get(id)!), b);
  });

  it("stacks a ? note about nothing to the right of the layout", () => {
    const input = [...scene(), ...note("u", null, { x: -500, y: -500 })];
    const out = tidied(input);
    const after = byId(out);
    const layout = union(laidOut(out).filter((e) => !["u", "u-text"].includes(e.id)).map(boxOf));
    const u = boxOf(after.get("u")!);
    expect(u.minX).toBeGreaterThan(layout.maxX);
    expect(u.minY).toBeGreaterThanOrEqual(layout.minY - 1);
    expect(u.minY).toBeLessThan(layout.maxY);
    // Run again: it stays.
    const again = byId(tidied(out));
    expect(again.get("u")!.x).toBeCloseTo(after.get("u")!.x, 6);
    expect(again.get("u")!.y).toBeCloseTo(after.get("u")!.y, 6);
  });
});

/** A ? note at `at` (box, label and, about a shape, an arrow to it). */
function note(id: string, anchor: string | null, at: Point): El[] {
  const flag = { sdlMarker: true };
  const base = scene().find((e) => e.id === "auth")!;
  const out: El[] = [
    {
      ...base,
      id,
      x: at.x,
      y: at.y,
      width: 220,
      height: 60,
      customData: anchor ? { ...flag, anchorId: anchor } : flag,
      strokeStyle: "dashed",
      boundElements: [{ type: "text", id: `${id}-text` }, ...(anchor ? [{ type: "arrow", id: `${id}-arrow` }] : [])],
    },
    {
      ...scene().find((e) => e.id === "lb-label")!,
      id: `${id}-text`,
      containerId: id,
      x: at.x + 10,
      y: at.y + 17.5,
      width: 200,
      text: "? What if it fails?",
      originalText: "? What if it fails?",
      customData: flag,
    },
  ];
  if (anchor) {
    out.push({
      ...scene().find((e) => e.id === "a-https")!,
      id: `${id}-arrow`,
      x: at.x,
      y: at.y + 30,
      points: [
        [0, 0],
        [-60, 20],
      ],
      boundElements: null,
      startBinding: { elementId: id, focus: 0, gap: 1 },
      endBinding: { elementId: anchor, focus: 0, gap: 4 },
      strokeStyle: "dashed",
      customData: { ...flag, anchorId: anchor },
    });
  }
  return out;
}

function simpleShape(id: string, x: number, y: number): El[] {
  const base = scene().find((e) => e.id === "lb")!;
  const label = scene().find((e) => e.id === "lb-label")!;
  return [
    { ...base, id, x, y, boundElements: [{ type: "text", id: `${id}-label` }] },
    { ...label, id: `${id}-label`, containerId: id, x: x + 25, y: y + 24 },
  ];
}

function edge(id: string, from: string, to: string): El {
  const base = scene().find((e) => e.id === "a-elbow")!;
  return {
    ...base,
    id,
    elbowed: false,
    roundness: { type: 2 },
    points: [
      [0, 0],
      [100, 100],
    ],
    startBinding: { elementId: from, focus: 0, gap: 4 },
    endBinding: { elementId: to, focus: 0, gap: 4 },
  };
}

/** How far apart two boxes are (0 when they touch or overlap). */
function gap(a: Box, b: Box): number {
  return Math.hypot(Math.max(b.minX - a.maxX, 0, a.minX - b.maxX), Math.max(b.minY - a.maxY, 0, a.minY - b.maxY));
}
