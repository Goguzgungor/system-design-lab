import { describe, expect, it } from "vitest";
import { COMPONENT_LABEL_FONT_SIZE } from "./new-component";
import {
  dropPosition,
  drawingSignature,
  initialSceneData,
  insertionPoint,
  revealScroll,
  revealScrollX,
  sceneSignature,
  scrollKeepingCenter,
  shrinkBounds,
  toStoredScene,
  viewportCenter,
  visibleBounds,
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
    expect(initialSceneData(null)).toEqual({
      elements: [],
      appState: { currentItemFontSize: COMPONENT_LABEL_FONT_SIZE },
      files: {},
      scrollToContent: false,
    });
  });

  it("starts new text, arrow labels included, at the component labels' size: never larger than a shape's name", () => {
    const stored = toStoredScene([el("a")], appState, {});
    for (const data of [initialSceneData(null), initialSceneData(stored)]) {
      expect(data.appState.currentItemFontSize).toBe(COMPONENT_LABEL_FONT_SIZE);
    }
  });

  it("restores a stored scene with its scroll and zoom", () => {
    const stored = toStoredScene([el("a")], appState, {});
    expect(initialSceneData(stored)).toEqual({
      elements: [el("a")],
      appState: { ...stored.appState, currentItemFontSize: COMPONENT_LABEL_FONT_SIZE },
      files: {},
      scrollToContent: false,
    });
  });

  it("keeps background and grid but not the view of a scene whose elements were all deleted", () => {
    const stored = toStoredScene([], appState, {});
    expect(initialSceneData(stored)).toEqual({
      elements: [],
      appState: {
        viewBackgroundColor: "#ffffff",
        gridSize: 20,
        gridModeEnabled: true,
        currentItemFontSize: COMPONENT_LABEL_FONT_SIZE,
      },
      files: {},
      scrollToContent: false,
    });
  });

  it("scrolls to the content when the stored view is missing or unusable", () => {
    const stored = { elements: [el("a")], appState: { scrollX: "x", zoom: { value: -1 } }, files: {} };
    expect(initialSceneData(stored)).toEqual({
      elements: stored.elements,
      appState: { currentItemFontSize: COMPONENT_LABEL_FONT_SIZE },
      files: {},
      scrollToContent: true,
    });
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

describe("visibleBounds", () => {
  it("is the scene rectangle shown on the canvas, right of a left inset", () => {
    const view = { width: 800, height: 600, scrollX: -100, scrollY: 50, zoom: { value: 2 } };
    expect(visibleBounds(view)).toEqual({ minX: 100, minY: -50, maxX: 500, maxY: 250 });
    expect(visibleBounds(view, 240)).toEqual({ minX: 220, minY: -50, maxX: 500, maxY: 250 });
  });

  it("leaves out a top inset too (Excalidraw's toolbar)", () => {
    const view = { width: 800, height: 600, scrollX: -100, scrollY: 50, zoom: { value: 2 } };
    expect(visibleBounds(view, 240, 64)).toEqual({ minX: 220, minY: -18, maxX: 500, maxY: 250 });
  });
});

describe("shrinkBounds", () => {
  it("moves every side in", () => {
    expect(shrinkBounds({ minX: 0, minY: 10, maxX: 100, maxY: 50 }, 10)).toEqual({ minX: 10, minY: 20, maxX: 90, maxY: 40 });
  });
});

describe("insertionPoint", () => {
  const size = { width: 180, height: 72 };
  const box = (id: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
    el(id, { x, y, width: 180, height: 72, ...extra });
  const overlaps = (a: { x: number; y: number }, b: { x: number; y: number; width: number; height: number }) =>
    a.x < b.x + b.width && a.x + size.width > b.x && a.y < b.y + b.height && a.y + size.height > b.y;
  /** Whether the segment from p to q passes through the shape placed at `a` (grown by `margin`). */
  const crosses = (a: { x: number; y: number }, p: [number, number], q: [number, number], margin = 0) => {
    const [left, top, right, bottom] = [a.x - margin, a.y - margin, a.x + size.width + margin, a.y + size.height + margin];
    for (let i = 0; i <= 100; i++) {
      const x = p[0] + ((q[0] - p[0]) * i) / 100;
      const y = p[1] + ((q[1] - p[1]) * i) / 100;
      if (x > left && x < right && y > top && y < bottom) return true;
    }
    return false;
  };
  const arrow = (id: string, x: number, y: number, points: [number, number][], extra: Record<string, unknown> = {}) => {
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    return el(id, {
      type: "arrow",
      x,
      y,
      points,
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
      ...extra,
    });
  };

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

  it("ignores deleted elements", () => {
    const elements = [
      box("gone", 310, 264, { isDeleted: true }),
      arrow("gone-arrow", 200, 300, [[0, 0], [400, 0]], { isDeleted: true }),
    ];
    expect(insertionPoint({ x: 400, y: 300 }, size, elements)).toEqual({ x: 310, y: 264 });
  });

  it("keeps off an arrow running through the spot, with a gap", () => {
    const line: [[number, number], [number, number]] = [[200, 300], [600, 300]];
    const at = insertionPoint({ x: 400, y: 300 }, size, [arrow("a", 200, 300, [[0, 0], [400, 0]])]);
    expect(crosses(at, ...line, 19)).toBe(false);
    // Just above or below the arrow, not far away.
    expect(Math.abs(at.x - 310)).toBeLessThanOrEqual(20);
    expect(Math.abs(at.y - 264)).toBeLessThanOrEqual(72 / 2 + 40);
  });

  it("reads an arrow's points relative to its position, also when they run left or up", () => {
    // Drawn from (600, 300) leftwards to (200, 300).
    const at = insertionPoint({ x: 400, y: 300 }, size, [arrow("a", 600, 300, [[0, 0], [-400, 0]])]);
    expect(crosses(at, [200, 300], [600, 300], 19)).toBe(false);
    // An elbow arrow: down from (400, 100), then right along y = 300.
    const elbow = arrow("e", 400, 100, [[0, 0], [0, 200], [300, 200]], { type: "line" });
    const next = insertionPoint({ x: 400, y: 300 }, size, [elbow]);
    expect(crosses(next, [400, 100], [400, 300], 19) || crosses(next, [400, 300], [700, 300], 19)).toBe(false);
  });

  it("lets a shape sit beside a diagonal arrow: only the arrow's line is taken, not its whole bounding box", () => {
    const diagonal = arrow("d", 0, 0, [[0, 0], [800, 600]]);
    // (600, 120) is inside the arrow's bounding box but far from its line.
    expect(insertionPoint({ x: 600, y: 120 }, size, [diagonal])).toEqual({ x: 510, y: 84 });
  });

  it("keeps off an arrow's label, free text and frames", () => {
    const label = el("label", { type: "text", x: 350, y: 290, width: 100, height: 25, containerId: "a" });
    const arrowWithLabel = arrow("a", 100, 600, [[0, 0], [600, 0]]);
    const labelled = insertionPoint({ x: 400, y: 300 }, size, [arrowWithLabel, label]);
    expect(overlaps(labelled, { x: 330, y: 270, width: 140, height: 65 })).toBe(false);

    const text = el("t", { type: "text", x: 380, y: 290, width: 60, height: 25 });
    expect(overlaps(insertionPoint({ x: 400, y: 300 }, size, [text]), { x: 360, y: 270, width: 100, height: 65 })).toBe(
      false,
    );

    const frame = el("f", { type: "frame", x: 200, y: 200, width: 400, height: 200 });
    expect(overlaps(insertionPoint({ x: 400, y: 300 }, size, [frame]), { x: 180, y: 180, width: 440, height: 240 })).toBe(
      false,
    );
  });

  it("takes a rotated shape's turned outline into account", () => {
    // A 400 × 40 bar centred on (400, 600), turned upright: it covers x 380..420, y 400..800.
    const bar = box("bar", 200, 580, { width: 400, height: 40, angle: Math.PI / 2 });
    const at = insertionPoint({ x: 400, y: 600 }, size, [bar]);
    expect(overlaps(at, { x: 360, y: 380, width: 80, height: 440 })).toBe(false);
  });

  it("never places a shape left of minX (under Excalidraw's properties panel), even when that spot is nearer", () => {
    const placed: ReturnType<typeof box>[] = [];
    for (let i = 0; i < 12; i++) {
      const at = insertionPoint({ x: 400, y: 300 }, size, placed, { minX: 240 });
      expect(at.x).toBeGreaterThanOrEqual(240);
      for (const other of placed) expect(overlaps(at, other as never)).toBe(false);
      placed.push(box(`s${i}`, at.x, at.y));
    }
    // A centre too far left moves right of the line.
    expect(insertionPoint({ x: 100, y: 300 }, size, [], { minX: 240 })).toEqual({ x: 240, y: 264 });
  });

  it("prefers a free spot inside the visible canvas to a nearer one outside it", () => {
    const visible = { minX: 0, minY: 0, maxX: 800, maxY: 600 };
    // A column through the middle: right of it is nearer, but would stick out of the view.
    const column = box("col", 610, -100, { width: 160, height: 800 });
    expect(insertionPoint({ x: 700, y: 300 }, size, [column])).toEqual({ x: 790, y: 264 });
    expect(insertionPoint({ x: 700, y: 300 }, size, [column], { visible })).toEqual({ x: 410, y: 264 });
  });

  it("goes outside the visible canvas when there is no room inside", () => {
    const visible = { minX: 300, minY: 250, maxX: 500, maxY: 350 };
    const at = insertionPoint({ x: 400, y: 300 }, size, [box("a", 310, 264)], { visible });
    expect(overlaps(at, { x: 290, y: 244, width: 220, height: 112 })).toBe(false);
  });
});

describe("dropPosition", () => {
  const size = { width: 180, height: 72 };

  it("centres the shape on the pointer, wherever it is dropped", () => {
    expect(dropPosition({ x: 500, y: 300 }, size, [])).toEqual({ x: 410, y: 264 });
    // Near the canvas's left edge too (Excalidraw's properties panel is dealt with by moving the view).
    expect(dropPosition({ x: 100, y: 300 }, size, [])).toEqual({ x: 10, y: 264 });
  });

  it("moves a shape dropped onto another one to the nearest free spot", () => {
    const neighbour = { ...el("cdn", { x: 420, y: 270 }), width: 180, height: 72 };
    const at = dropPosition({ x: 500, y: 300 }, size, [neighbour]);
    const overlaps =
      at.x < neighbour.x + neighbour.width + 20 &&
      at.x + size.width > neighbour.x - 20 &&
      at.y < neighbour.y + neighbour.height + 20 &&
      at.y + size.height > neighbour.y - 20;
    expect(overlaps).toBe(false);
    expect(Math.hypot(at.x - 410, at.y - 264)).toBeLessThanOrEqual(72 + 40 + 20);
  });
});

describe("revealScrollX", () => {
  it("is null when the shape's left edge is already right of the inset", () => {
    expect(revealScrollX(300, { scrollX: 0, zoom: { value: 1 } }, 240)).toBeNull();
    expect(revealScrollX(100, { scrollX: 20, zoom: { value: 2 } }, 240)).toBeNull();
  });

  it("scrolls just enough to bring the shape's left edge to the inset", () => {
    const at = (left: number, view: { scrollX: number; zoom: { value: number } }) => {
      const scrollX = revealScrollX(left, view, 240);
      expect(scrollX).not.toBeNull();
      // Screen x of the shape's left edge in the moved view.
      return (left + (scrollX as number)) * view.zoom.value;
    };
    expect(at(100, { scrollX: 0, zoom: { value: 1 } })).toBeCloseTo(240);
    expect(at(-50, { scrollX: 30, zoom: { value: 0.5 } })).toBeCloseTo(240);
    expect(revealScrollX(100, { scrollX: 0, zoom: { value: 1 } }, 240)).toBe(140);
  });
});

describe("revealScroll", () => {
  // 1280 x 800 with the side panel and the palette open: a 747 x 752 canvas.
  const view = { width: 747, height: 752, scrollX: 0, scrollY: 0, zoom: { value: 1 } };
  const shape = (x: number, y: number, width = 180, height = 72) => ({ minX: x, minY: y, maxX: x + width, maxY: y + height });
  const inside = (b: ReturnType<typeof shape>, v: typeof view, margin = 0) => {
    const shown = visibleBounds(v, 240, 64);
    const m = margin / v.zoom.value;
    return b.minX >= shown.minX + m && b.minY >= shown.minY + m && b.maxX <= shown.maxX - m && b.maxY <= shown.maxY - m;
  };
  const moved = (b: ReturnType<typeof shape>, v: typeof view) => {
    const scroll = revealScroll(b, v, visibleBounds(v, 240, 64), 20);
    expect(scroll).not.toBeNull();
    return { ...v, ...scroll };
  };

  it("is null when the shape is already in view, the margin from the edges", () => {
    expect(revealScroll(shape(300, 200), view, visibleBounds(view, 240, 64), 20)).toBeNull();
    expect(revealScroll(shape(547, 84), view, visibleBounds(view, 240, 64), 20)).toBeNull();
  });

  it("moves a shape in view but closer to an edge than the margin out to the margin", () => {
    // Its right edge at 737, 10 px from the canvas's.
    const b = shape(557, 200);
    expect(moved(b, view).scrollX).toBe(-10);
  });

  it("moves the view just enough to show a shape past the right edge, with a margin", () => {
    // The reviewer's case: placed at scene x 603, clipped at 747.
    const b = shape(603, 340);
    const v = moved(b, view);
    expect(v.scrollX).toBe(-56);
    expect(v.scrollY).toBe(0);
    expect(inside(b, v, 20)).toBe(true);
  });

  it("shows a shape under the properties panel, under the toolbar or below the bottom", () => {
    for (const b of [shape(150, 300), shape(400, 20), shape(400, 720), shape(-500, -400), shape(900, 900)]) {
      expect(inside(b, moved(b, view), 20)).toBe(true);
    }
  });

  it("keeps the margin in screen pixels at any zoom", () => {
    const zoomed = { ...view, scrollX: -100, zoom: { value: 2 } };
    const b = shape(400, 200);
    const v = moved(b, zoomed);
    expect(inside(b, v, 20)).toBe(true);
    expect((b.maxX + v.scrollX) * 2).toBeCloseTo(747 - 20);
  });

  it("shows the top-left corner of a shape too big to fit", () => {
    const b = shape(100, 100, 900, 900);
    const v = moved(b, view);
    expect((b.minX + v.scrollX) * 1).toBeCloseTo(240 + 20);
    expect((b.minY + v.scrollY) * 1).toBeCloseTo(64 + 20);
  });

  it("keeps ten components added one after another in view at 1280 x 800 with both panels open", () => {
    let v = view;
    const elements: ReturnType<typeof el>[] = [];
    const size = { width: 180, height: 72 };
    let pans = 0;
    for (let i = 0; i < 10; i++) {
      // As the palette does: a spot in view, the margin from its edges, or the nearest one shown by moving.
      const visible = visibleBounds(v, 240, 64);
      const area = shrinkBounds(visible, 20 / v.zoom.value);
      const at = insertionPoint(viewportCenter(v, 240), size, elements, { minX: area.minX, visible: area });
      elements.push({ ...el(`c${i}`, { x: at.x, y: at.y }), ...size });
      const b = shape(at.x, at.y);
      const scroll = revealScroll(b, v, visible, 20);
      if (scroll) {
        v = { ...v, ...scroll };
        pans++;
      }
      expect(inside(b, v, 20)).toBe(true);
    }
    // The 507 px strip right of the panel fills up: later ones are shown by moving the view.
    expect(pans).toBeGreaterThan(0);
  });
});

describe("scrollKeepingCenter", () => {
  const centre = (view: { width: number; height: number; scrollX: number; scrollY: number; zoom: { value: number } }) =>
    viewportCenter(view);

  it("keeps the scene point at the canvas's middle there when the canvas changes size", () => {
    for (const zoom of [0.5, 1, 2]) {
      const before = { width: 800, height: 600, scrollX: -120, scrollY: 40, zoom: { value: zoom } };
      for (const [width, height] of [
        [1100, 600],
        [500, 600],
        [800, 750],
      ]) {
        const scroll = scrollKeepingCenter(before, { ...before, width, height });
        expect(scroll).not.toBeNull();
        const after = { ...before, width, height, ...scroll };
        expect(centre(after).x).toBeCloseTo(centre(before).x);
        expect(centre(after).y).toBeCloseTo(centre(before).y);
      }
    }
  });

  it("is null when the size is unchanged or the canvas is hidden (no size)", () => {
    const view = { width: 800, height: 600, scrollX: 0, scrollY: 0, zoom: { value: 1 } };
    expect(scrollKeepingCenter({ width: 800, height: 600 }, view)).toBeNull();
    expect(scrollKeepingCenter({ width: 0, height: 0 }, view)).toBeNull();
    expect(scrollKeepingCenter({ width: 800, height: 600 }, { ...view, width: 0, height: 0 })).toBeNull();
  });
});

describe("drawingSignature", () => {
  const drawing = [
    el("box", { x: 100, y: 40, width: 180, height: 72, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff" }),
    el("label", { type: "text", containerId: "box", text: "API", x: 170, y: 64, width: 40, height: 25 }),
    el("arrow", {
      type: "arrow",
      x: 280,
      y: 76,
      points: [
        [0, 0],
        [120, 0],
      ],
      endBinding: { elementId: "db" },
    }),
  ];

  it("ignores what Excalidraw changes by itself: versions, indices, and re-measured text", () => {
    const touched = [
      { ...drawing[0], version: 2, updated: 99, index: "a5" },
      { ...drawing[1], version: 4, x: 168.5, y: 63.2, width: 43.1, height: 24.6 },
      { ...drawing[2], version: 7, versionNonce: 3 },
    ];
    expect(drawingSignature(touched)).toBe(drawingSignature(drawing));
    const note = el("note", { type: "text", text: "cache", autoResize: true, x: 40, y: 300, width: 52, height: 25 });
    expect(drawingSignature([...drawing, { ...note, width: 53.4, height: 24.8 }])).toBe(
      drawingSignature([...drawing, note]),
    );
  });

  it("changes when the user edits the drawing", () => {
    const base = drawingSignature(drawing);
    expect(drawingSignature([{ ...drawing[0], x: 140 }, drawing[1], drawing[2]])).not.toBe(base);
    expect(drawingSignature([drawing[0], { ...drawing[1], text: "Gateway" }, drawing[2]])).not.toBe(base);
    expect(drawingSignature([{ ...drawing[0], backgroundColor: "#ffc9c9" }, drawing[1], drawing[2]])).not.toBe(base);
    expect(drawingSignature([drawing[0], drawing[1]])).not.toBe(base);
    expect(drawingSignature([...drawing, el("cache", { x: 400 })])).not.toBe(base);
    const bent = {
      ...drawing[2],
      points: [
        [0, 0],
        [160, 40],
      ],
    };
    expect(drawingSignature([drawing[0], drawing[1], bent])).not.toBe(base);
  });

  it("counts stacking order, small rotations and a text's wrap width as edits", () => {
    const base = drawingSignature(drawing);
    expect(drawingSignature([drawing[2], drawing[0], drawing[1]])).not.toBe(base);
    expect(drawingSignature([{ ...drawing[0], angle: 0.01 }, drawing[1], drawing[2]])).not.toBe(base);
    const note = el("note", { type: "text", text: "cache aside", autoResize: false, x: 40, y: 300, width: 120 });
    expect(drawingSignature([...drawing, { ...note, width: 80 }])).not.toBe(drawingSignature([...drawing, note]));
  });

  it("skips deleted elements and anything that isn't an element", () => {
    expect(drawingSignature([...drawing, el("gone", { isDeleted: true }), null, 3])).toBe(drawingSignature(drawing));
  });
});

