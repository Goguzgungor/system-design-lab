/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import {
  MARKER_FONT_SIZE,
  MARKER_STYLE,
  bindMarkerArrows,
  designElements,
  hasMarkers,
  isMarker,
  markerAnchors,
  placeMarkers,
  removeMarkers,
} from "./markers";
import { LINE_HEIGHT, wrapText } from "./text";

describe("isMarker", () => {
  const rect = { id: "m", type: "rectangle", customData: { sdlMarker: true } };
  const label = { id: "m-text", type: "text", containerId: "m" };
  const all = new Map<string, unknown>([
    ["m", rect],
    ["m-text", label],
  ]);

  it("recognises the flag, and text bound to a flagged container", () => {
    expect(isMarker(rect)).toBe(true);
    expect(isMarker({ id: "a", type: "arrow", customData: { sdlMarker: true } })).toBe(true);
    expect(isMarker(label, all)).toBe(true);
    // Without the scene, bound text is only a marker by its own flag.
    expect(isMarker(label)).toBe(false);
    expect(isMarker({ ...label, customData: { sdlMarker: true } })).toBe(true);
  });

  it("rejects everything else", () => {
    expect(isMarker({ id: "c", type: "rectangle", customData: { componentId: "cache" } })).toBe(false);
    expect(isMarker({ id: "c", type: "rectangle", customData: { sdlMarker: "yes" } })).toBe(false);
    expect(isMarker({ id: "t", type: "text", containerId: "c" }, new Map([["c", { id: "c" }]]))).toBe(false);
    expect(isMarker(null)).toBe(false);
    expect(isMarker("m")).toBe(false);
  });
});

type El = Record<string, any>;
type Box = { minX: number; minY: number; maxX: number; maxY: number };

const shape = (id: string, x: number, y: number, extra: El = {}): El => ({
  id,
  type: "rectangle",
  x,
  y,
  width: 180,
  height: 72,
  isDeleted: false,
  version: 3,
  versionNonce: 7,
  boundElements: [],
  ...extra,
});
const component = (id: string, x: number, y: number) => shape(id, x, y, { customData: { componentId: "service" } });

function boxOf(e: El): Box {
  if (Array.isArray(e.points)) {
    const xs = e.points.map((p: number[]) => e.x + p[0]);
    const ys = e.points.map((p: number[]) => e.y + p[1]);
    return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  }
  return { minX: e.x, minY: e.y, maxX: e.x + e.width, maxY: e.y + e.height };
}
const overlap = (a: Box, b: Box) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
const boxes = (skeletons: unknown[]) => (skeletons as El[]).filter((s) => s.type === "rectangle");
const arrows = (skeletons: unknown[]) => (skeletons as El[]).filter((s) => s.type === "arrow");
const offOutline = (p: { x: number; y: number }, b: Box) => {
  const within = p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;
  if (!within) return Math.hypot(Math.max(b.minX - p.x, 0, p.x - b.maxX), Math.max(b.minY - p.y, 0, p.y - b.maxY));
  return Math.min(p.x - b.minX, b.maxX - p.x, p.y - b.minY, b.maxY - p.y);
};

describe("placeMarkers", () => {
  const api = component("api", 0, 0);

  it("puts a note right of its component when there is room, with an arrow from the note to it", () => {
    const out = placeMarkers([{ anchorId: "api", question: "What happens when this fails?" }], [api]);
    const [note] = boxes(out);
    const [arrow] = arrows(out);
    expect(note.x).toBeGreaterThan(api.x + api.width);
    expect(note.y).toBeLessThan(api.y + api.height);
    expect(note.y + note.height).toBeGreaterThan(api.y);
    expect(note.label.text).toBe("? What happens when this fails?");
    expect(note).toMatchObject({ strokeColor: MARKER_STYLE.strokeColor, backgroundColor: MARKER_STYLE.backgroundColor, strokeStyle: "dashed" });
    expect(arrow.start).toEqual({ id: note.id });
    expect(arrow.strokeStyle).toBe("dashed");
    const start = { x: arrow.x, y: arrow.y };
    const end = { x: arrow.x + arrow.points[1][0], y: arrow.y + arrow.points[1][1] };
    expect(offOutline(start, boxOf(note))).toBeLessThanOrEqual(2);
    expect(offOutline(end, boxOf(api))).toBeLessThanOrEqual(6);
    expect(markerAnchors(out)).toEqual(new Map([[arrow.id, "api"]]));
    // The box remembers its shape too, for when its arrow is deleted.
    expect(note.customData).toEqual({ sdlMarker: true, anchorId: "api" });
  });

  it("shows a long question in full, wrapped into a taller note", () => {
    const question =
      "You resolve to the nearest region, but there's one primary. Where do far-away guests write, and how long do they wait for it?";
    expect(question.length).toBeGreaterThan(90);
    const [short] = boxes(placeMarkers([{ anchorId: null, question: "Where do the logs go?" }], [api]));
    const [tall] = boxes(placeMarkers([{ anchorId: null, question }], [api]));
    expect(tall.label.text).toBe(`? ${question}`);
    expect(tall.width).toBe(short.width);
    // Room for every wrapped line of the question (16 px Excalifont, 1.25 line height).
    const lines = wrapText(`? ${question}`, MARKER_FONT_SIZE, tall.width - 24).text.split("\n").length;
    expect(lines).toBeGreaterThanOrEqual(6);
    expect(tall.height).toBeGreaterThanOrEqual(lines * MARKER_FONT_SIZE * LINE_HEIGHT + 10);
    expect(tall.height).toBeGreaterThan(short.height);
  });

  it("puts it below when the right is taken, and never over a component's badge", () => {
    const right = component("right", 260, 0);
    const out = placeMarkers([{ anchorId: "api", question: "Where do the logs go?" }], [api, right]);
    const [note] = boxes(out);
    expect(note.y).toBeGreaterThan(api.y + api.height);
    expect(note.x).toBeLessThan(api.x + api.width);
    expect(note.x + note.width).toBeGreaterThan(api.x);

    // Right and below taken: above, clear of the badge that sits on the top edge.
    const below = component("below", 0, 120);
    const [above] = boxes(placeMarkers([{ anchorId: "api", question: "Who calls this?" }], [api, right, below]));
    expect(above.y + above.height).toBeLessThan(api.y);
    expect(overlap(boxOf(above), { minX: api.x + 14, minY: api.y - 14, maxX: api.x + 42, maxY: api.y + 14 })).toBe(false);
  });

  it("never covers anything drawn, nor another note", () => {
    const scene = [
      api,
      component("db", 420, 10),
      shape("box", -40, 160, { width: 400, height: 90 }),
      { id: "t", type: "text", x: -300, y: 20, width: 200, height: 25, isDeleted: false },
      { id: "line", type: "line", x: -60, y: -120, points: [[0, 0], [300, 0]], isDeleted: false },
      shape("gone", 230, 0, { isDeleted: true }),
    ];
    const markers = [
      { anchorId: "api", question: "What happens when this fails?" },
      { anchorId: "api", question: "How many requests per second must this take at peak?" },
      { anchorId: "db", question: "How does this grow past one machine?" },
      { anchorId: null, question: "What are the read and write rates?" },
    ];
    const out = placeMarkers(markers, scene);
    const notes = boxes(out);
    expect(notes).toHaveLength(4);
    expect(arrows(out)).toHaveLength(3);
    for (const note of notes) {
      for (const el of scene.filter((e) => !e.isDeleted)) expect(overlap(boxOf(note), boxOf(el)), `${note.label.text} / ${el.id}`).toBe(false);
      for (const other of notes) if (other !== note) expect(overlap(boxOf(note), boxOf(other))).toBe(false);
    }
  });

  it("stacks unanchored notes, and notes about something no longer there, right of the drawing", () => {
    const scene = [api, component("db", 300, 200)];
    const out = placeMarkers(
      [
        { anchorId: null, question: "What are the requirements?" },
        { anchorId: "deleted-long-ago", question: "How big does the data get?" },
      ],
      scene,
    );
    expect(arrows(out)).toHaveLength(0);
    const [first, second] = boxes(out);
    for (const note of [first, second]) expect(note.x).toBeGreaterThan(480);
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
    expect(markerAnchors(out).size).toBe(0);
    for (const note of [first, second]) expect(note.customData).toEqual({ sdlMarker: true });
  });

  it("flags every element it creates, the label included", () => {
    const out = placeMarkers(
      [
        { anchorId: "api", question: "A?" },
        { anchorId: null, question: "B?" },
      ],
      [api],
    ) as El[];
    for (const el of out) expect(el.customData.sdlMarker).toBe(true);
    for (const note of boxes(out)) {
      expect(note.label.text.startsWith("? ")).toBe(true);
      expect(note.label.customData.sdlMarker).toBe(true);
    }
  });

  it("works on an empty canvas", () => {
    const [note] = boxes(placeMarkers([{ anchorId: null, question: "Where would you start?" }], []));
    expect(Number.isFinite(note.x) && Number.isFinite(note.y)).toBe(true);
  });
});

describe("bindMarkerArrows", () => {
  it("binds each note's arrow to its component, which then lists the arrow", () => {
    const api = component("api", 0, 0);
    api.boundElements = [{ type: "text", id: "api-label" }];
    const scene = [api, shape("other", 600, 0)];
    const copy = structuredClone(scene);
    // What convertToExcalidrawElements makes of placeMarkers' skeletons (ids kept).
    const converted = [
      { ...shape("m", 300, 0), customData: { sdlMarker: true }, boundElements: [{ type: "text", id: "m-text" }, { type: "arrow", id: "m-arrow" }] },
      { id: "m-text", type: "text", containerId: "m", customData: { sdlMarker: true }, isDeleted: false },
      {
        id: "m-arrow",
        type: "arrow",
        x: 300,
        y: 36,
        points: [[0, 0], [-120, 0]],
        startBinding: { elementId: "m", focus: 0, gap: 1 },
        endBinding: null,
        customData: { sdlMarker: true, anchorId: "api" },
        isDeleted: false,
      },
    ];
    const out = bindMarkerArrows(converted, new Map([["m-arrow", "api"]]), scene) as El[];
    expect(scene).toEqual(copy);
    expect(out.map((e) => e.id)).toEqual(["api", "other", "m", "m-text", "m-arrow"]);
    const arrow = out.find((e) => e.id === "m-arrow")!;
    expect(arrow.endBinding.elementId).toBe("api");
    expect(arrow.startBinding.elementId).toBe("m");
    const anchor = out.find((e) => e.id === "api")!;
    expect(anchor.boundElements).toEqual([{ type: "text", id: "api-label" }, { type: "arrow", id: "m-arrow" }]);
    expect(anchor.version).toBe(4);
    expect(out.find((e) => e.id === "other")).toBe(scene[1]);
  });
});

describe("removeMarkers", () => {
  it("deletes every note's box, label and arrow, and unlists the arrows from their components", () => {
    const api = component("api", 0, 0);
    api.boundElements = [{ type: "text", id: "api-label" }, { type: "arrow", id: "m-arrow" }, { type: "arrow", id: "real" }];
    const scene = [
      api,
      { id: "api-label", type: "text", containerId: "api", isDeleted: false, version: 1 },
      { ...shape("m", 300, 0), customData: { sdlMarker: true } },
      { id: "m-text", type: "text", containerId: "m", isDeleted: false, version: 1 },
      { id: "m-arrow", type: "arrow", customData: { sdlMarker: true }, isDeleted: false, version: 1 },
      { id: "real", type: "arrow", isDeleted: false, version: 1 },
    ];
    const out = removeMarkers(scene) as El[];
    expect(out.filter((e) => e.isDeleted).map((e) => e.id)).toEqual(["m", "m-text", "m-arrow"]);
    for (const e of out.filter((x) => x.isDeleted)) expect(e.version).toBe(scene.find((s) => s.id === e.id)!.version + 1);
    expect(out[0].boundElements).toEqual([{ type: "text", id: "api-label" }, { type: "arrow", id: "real" }]);
    expect(out[1]).toBe(scene[1]);
    expect(out[5]).toBe(scene[5]);
    expect(hasMarkers(scene)).toBe(true);
    expect(hasMarkers(out)).toBe(false);
    // Nothing to remove: the same list back.
    expect(removeMarkers(out)).toBe(out);
  });
});

describe("designElements", () => {
  it("is what is drawn: live elements that are not part of a ? note", () => {
    const scene = [
      { id: "a", type: "rectangle" },
      { id: "gone", type: "rectangle", isDeleted: true },
      { id: "m", type: "rectangle", customData: { sdlMarker: true } },
      { id: "m-text", type: "text", containerId: "m" },
      { id: "m-arrow", type: "arrow", customData: { sdlMarker: true } },
      "junk",
    ];
    expect((designElements(scene) as El[]).map((e) => e.id)).toEqual(["a"]);
  });
});
