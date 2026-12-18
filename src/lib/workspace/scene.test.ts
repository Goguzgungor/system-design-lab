import { describe, expect, it } from "vitest";
import { initialSceneData, insertionPoint, sceneSignature, toStoredScene, viewportCenter } from "./scene";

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
});

describe("insertionPoint", () => {
  const size = { width: 180, height: 72 };

  it("centres the shape on the point", () => {
    expect(insertionPoint({ x: 400, y: 300 }, size, [])).toEqual({ x: 310, y: 264 });
  });

  it("steps down and right past shapes already placed there by earlier clicks", () => {
    const placed = [el("a", { x: 310, y: 264 }), el("b", { x: 334, y: 288 }), el("c", { x: 358, y: 312, isDeleted: true })];
    expect(insertionPoint({ x: 400, y: 300 }, size, placed)).toEqual({ x: 358, y: 312 });
  });
});
