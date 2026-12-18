import { describe, expect, it } from "vitest";
import {
  initialSceneData,
  insertionPoint,
  sceneSignature,
  toStoredScene,
  viewportCenter,
  visibleLeftEdge,
} from "./scene";

const el = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: "rectangle",
  version: 1,
  isDeleted: false,
  x: 0,
  y: 0,
  ...extra,
});

const appState = {
  viewBackgroundColor: "#ffffff",
  scrollX: -120,
  scrollY: 40,
  zoom: { value: 1.5 },
  gridSize: 20,
  gridModeEnabled: true,
  selectedElementIds: { a: true },
  openMenu: "canvas",
  width: 900,
  height: 700,
};

describe("toStoredScene", () => {
  it("keeps live elements, the saved appState subset, and only the files images still use", () => {
    const elements = [
      el("a"),
      el("gone", { isDeleted: true }),
      el("img", { type: "image", fileId: "f1" }),
      el("old-img", { type: "image", fileId: "f2", isDeleted: true }),
    ];
    const files = { f1: { id: "f1" }, f2: { id: "f2" }, f3: { id: "f3" } };

    expect(toStoredScene(elements, appState, files)).toEqual({
      elements: [elements[0], elements[2]],
      appState: {
        viewBackgroundColor: "#ffffff",
        scrollX: -120,
        scrollY: 40,
        zoom: { value: 1.5 },
        gridSize: 20,
        gridModeEnabled: true,
      },
      files: { f1: { id: "f1" } },
    });
  });
});

describe("sceneSignature", () => {
  const base = sceneSignature([el("a"), el("b")], appState, {});

  it("is stable while nothing saved changes", () => {
    const otherSelection = { ...appState, selectedElementIds: {} };
    expect(sceneSignature([el("a"), el("b")], otherSelection, {})).toBe(base);
  });

  it("changes on any element edit, deletion or addition", () => {
    expect(sceneSignature([el("a", { version: 2 }), el("b")], appState, {})).not.toBe(base);
    expect(sceneSignature([el("a"), el("b", { isDeleted: true, version: 2 })], appState, {})).not.toBe(base);
    expect(sceneSignature([el("a"), el("b"), el("c")], appState, {})).not.toBe(base);
  });

  it("changes on scroll, zoom, background, grid and files", () => {
    const els = [el("a"), el("b")];
    expect(sceneSignature(els, { ...appState, scrollX: 0 }, {})).not.toBe(base);
    expect(sceneSignature(els, { ...appState, zoom: { value: 1 } }, {})).not.toBe(base);
    expect(sceneSignature(els, { ...appState, viewBackgroundColor: "#000" }, {})).not.toBe(base);
    expect(sceneSignature(els, { ...appState, gridModeEnabled: false }, {})).not.toBe(base);
    expect(sceneSignature(els, appState, { f1: {} })).not.toBe(base);
  });
});

describe("initialSceneData", () => {
  it("opens an empty attempt at the default view", () => {
    expect(initialSceneData(null)).toEqual({ elements: [], appState: {}, files: {}, scrollToContent: false });
  });

  it("restores a stored scene with its scroll and zoom", () => {
    const stored = toStoredScene([el("a")], appState, {});
    expect(initialSceneData(stored)).toEqual({
      elements: [el("a")],
      appState: stored.appState,
      files: {},
      scrollToContent: false,
    });
  });

  it("keeps background and grid but not the view of a scene whose elements were all deleted", () => {
    const stored = toStoredScene([], appState, {});
    expect(initialSceneData(stored)).toEqual({
      elements: [],
      appState: { viewBackgroundColor: "#ffffff", gridSize: 20, gridModeEnabled: true },
      files: {},
      scrollToContent: false,
    });
  });

  it("scrolls to the content when the stored view is missing or unusable", () => {
    const stored = { elements: [el("a")], appState: { scrollX: "x", zoom: { value: -1 } }, files: {} };
    expect(initialSceneData(stored)).toMatchObject({ appState: {}, scrollToContent: true });
  });
});

describe("viewportCenter", () => {
  it("converts the middle of the canvas to scene coordinates", () => {
    expect(viewportCenter({ width: 800, height: 600, scrollX: 0, scrollY: 0, zoom: { value: 1 } })).toEqual({
      x: 400,
      y: 300,
    });
    expect(viewportCenter({ width: 800, height: 600, scrollX: -100, scrollY: 50, zoom: { value: 2 } })).toEqual({
      x: 300,
      y: 100,
    });
  });

  it("takes the middle of what is right of a left inset (Excalidraw's properties panel)", () => {
    const view = { width: 800, height: 600, scrollX: 0, scrollY: 0, zoom: { value: 1 } };
    expect(viewportCenter(view, 240)).toEqual({ x: 520, y: 300 });
    expect(viewportCenter({ ...view, scrollX: -100, zoom: { value: 2 } }, 240)).toEqual({ x: 360, y: 150 });
  });
});

describe("visibleLeftEdge", () => {
  it("is the scene x shown at a screen offset from the canvas's left edge", () => {
    expect(visibleLeftEdge({ scrollX: 0, zoom: { value: 1 } }, 240)).toBe(240);
    expect(visibleLeftEdge({ scrollX: -100, zoom: { value: 2 } }, 240)).toBe(220);
  });
});

describe("insertionPoint", () => {
  const size = { width: 180, height: 72 };
  const box = (id: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
    el(id, { x, y, width: 180, height: 72, ...extra });
  const overlaps = (a: { x: number; y: number }, b: { x: number; y: number; width: number; height: number }) =>
    a.x < b.x + b.width && a.x + size.width > b.x && a.y < b.y + b.height && a.y + size.height > b.y;

  it("centres the shape on the point when that spot is free", () => {
    expect(insertionPoint({ x: 400, y: 300 }, size, [])).toEqual({ x: 310, y: 264 });
    // A shape nearby but clear of the spot doesn't move it.
    expect(insertionPoint({ x: 400, y: 300 }, size, [box("a", 600, 264)])).toEqual({ x: 310, y: 264 });
  });

  it("moves to the nearest free spot when the middle is taken, without overlapping anything", () => {
    const taken = [box("a", 300, 250)];
    const at = insertionPoint({ x: 400, y: 300 }, size, taken);
    expect(overlaps(at, taken[0] as never)).toBe(false);
    // Near the middle: one shape-height (plus a gap) away, not across the canvas.
    expect(Math.hypot(at.x - 310, at.y - 264)).toBeLessThanOrEqual(72 + 40);
  });

  it("keeps clear of shapes that only partly cover the spot", () => {
    const taken = [box("a", 250, 200, { width: 120, height: 100 })];
    const at = insertionPoint({ x: 400, y: 300 }, size, taken);
    expect(overlaps(at, { x: 250, y: 200, width: 120, height: 100 })).toBe(false);
  });

  it("places repeated clicks side by side instead of on top of each other", () => {
    const placed: ReturnType<typeof box>[] = [];
    for (let i = 0; i < 6; i++) {
      const at = insertionPoint({ x: 400, y: 300 }, size, placed);
      for (const other of placed) expect(overlaps(at, other as never)).toBe(false);
      placed.push(box(`s${i}`, at.x, at.y));
    }
  });

  it("ignores deleted shapes, arrows and labels inside shapes", () => {
    const elements = [
      box("gone", 310, 264, { isDeleted: true }),
      el("arrow", { type: "arrow", x: 300, y: 250, width: 300, height: 100 }),
      el("label", { type: "text", x: 320, y: 280, width: 100, height: 20, containerId: "gone" }),
    ];
    expect(insertionPoint({ x: 400, y: 300 }, size, elements)).toEqual({ x: 310, y: 264 });
  });

  it("never places a shape left of minX (under Excalidraw's properties panel), even when that spot is nearer", () => {
    const placed: ReturnType<typeof box>[] = [];
    for (let i = 0; i < 12; i++) {
      const at = insertionPoint({ x: 400, y: 300 }, size, placed, 240);
      expect(at.x).toBeGreaterThanOrEqual(240);
      for (const other of placed) expect(overlaps(at, other as never)).toBe(false);
      placed.push(box(`s${i}`, at.x, at.y));
    }
    // A centre too far left moves right of the line.
    expect(insertionPoint({ x: 100, y: 300 }, size, [], 240)).toEqual({ x: 240, y: 264 });
  });
});
