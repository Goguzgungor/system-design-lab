import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { directionForBox, drawingSizes, INLINE_MIN_SCALE, type Size } from "@/components/diagram/fit";
import { LABEL_FONT_SIZE, type Direction } from "@/lib/canvas/layout";
import { parseQuestion } from "@/lib/content/parse";
import type { Graph } from "@/lib/content/schema";
import {
  designView,
  initialLayout,
  keepCenter,
  paneBox,
  referenceGeometry,
  referenceView,
  sameView,
  startView,
  STRIP_SIZE,
  VIEW_MARGIN,
  type Bounds,
  type Focus,
  type Layout,
  viewChange,
  type View,
  visibleShapes,
} from "./compare-view";

const options = { minZoom: INLINE_MIN_SCALE, maxZoom: 1, coverage: 0.92 };

/** Whether a box shows completely inside the viewport. */
function inView(box: Bounds, view: View, viewport: Size): boolean {
  const x0 = (box.minX + view.scrollX) * view.zoom;
  const x1 = (box.maxX + view.scrollX) * view.zoom;
  const y0 = (box.minY + view.scrollY) * view.zoom;
  const y1 = (box.maxY + view.scrollY) * view.zoom;
  return x0 >= 0 && y0 >= 0 && x1 <= viewport.width && y1 <= viewport.height;
}

const graph = (edges: [string, string][], direction: Direction = "TB"): Graph => {
  const ids = [...new Set(edges.flat())];
  return {
    direction,
    nodes: ids.map((id) => ({ id, type: "service" as const })),
    edges: edges.map(([from, to]) => ({ from, to, style: "solid" as const })),
  };
};

describe("startView", () => {
  it("shows a small drawing whole and centred, never enlarged past 100 %", () => {
    const view = startView({ minX: 0, minY: 0, maxX: 400, maxY: 200 }, { width: 800, height: 600 }, options);
    expect(view).toEqual({ zoom: 1, scrollX: 200, scrollY: 200 });
  });

  it("shrinks a larger drawing to fit while its labels stay legible", () => {
    const view = startView({ minX: 0, minY: 0, maxX: 1000, maxY: 300 }, { width: 800, height: 600 }, options);
    expect(view.zoom).toBeCloseTo(0.736);
    // Centred on both axes: the drawing's middle is the view's middle.
    expect(400 / view.zoom - view.scrollX).toBeCloseTo(500);
    expect(300 / view.zoom - view.scrollY).toBeCloseTo(150);
  });

  it("never enlarges past maxZoom (the design pane opens at the reference's scale)", () => {
    const view = startView({ minX: 0, minY: 0, maxX: 400, maxY: 200 }, { width: 800, height: 600 }, {
      ...options,
      maxZoom: 0.8,
    });
    expect(view.zoom).toBe(0.8);
  });

  it("never shrinks labels below 11px: a drawing too big for that opens at its top-left", () => {
    const bounds = { minX: 100, minY: 50, maxX: 2100, maxY: 650 };
    const view = startView(bounds, { width: 1000, height: 600 }, options);
    expect(view.zoom).toBe(INLINE_MIN_SCALE);
    expect(LABEL_FONT_SIZE * view.zoom).toBe(11);
    // Overflows sideways: its left edge sits a margin from the view's left edge.
    expect((bounds.minX + view.scrollX) * view.zoom).toBeCloseTo(VIEW_MARGIN);
    // Fits vertically: centred.
    expect(300 / view.zoom - view.scrollY).toBeCloseTo(350);
  });

  it("handles a drawing without width or height", () => {
    const view = startView({ minX: 10, minY: 20, maxX: 10, maxY: 20 }, { width: 800, height: 600 }, options);
    expect(view).toEqual({ zoom: 1, scrollX: 390, scrollY: 280 });
  });

  describe("along a flow", () => {
    const entry = (minX: number, minY: number): Bounds => ({ minX, minY, maxX: minX + 140, maxY: minY + 64 });

    it("opens a top-to-bottom flow too tall for the view at its top", () => {
      const bounds = { minX: 0, minY: 0, maxX: 600, maxY: 2000 };
      const view = startView(bounds, { width: 900, height: 700 }, { ...options, flow: { direction: "TB", entries: [entry(230, 0)] } });
      expect((bounds.minY + view.scrollY) * view.zoom).toBeCloseTo(VIEW_MARGIN);
      // Fits sideways: centred.
      expect(450 / view.zoom - view.scrollX).toBeCloseTo(300);
    });

    it("centres the entry, not the left edge, when a top-to-bottom flow is too wide", () => {
      const bounds = { minX: 0, minY: 0, maxX: 2000, maxY: 600 };
      const start = entry(900, 0);
      const viewport = { width: 1000, height: 600 };
      const view = startView(bounds, viewport, { ...options, flow: { direction: "TB", entries: [start] } });
      expect(view.zoom).toBe(INLINE_MIN_SCALE);
      expect(500 / view.zoom - view.scrollX).toBeCloseTo(970);
      expect(inView(start, view, viewport)).toBe(true);
    });

    it("keeps as many entries in view as fit, starting from the first", () => {
      const bounds = { minX: 0, minY: 0, maxX: 3000, maxY: 600 };
      const entries = [entry(100, 0), entry(1200, 0), entry(2600, 0)];
      const viewport = { width: 1000, height: 600 };
      const view = startView(bounds, viewport, { ...options, flow: { direction: "TB", entries } });
      expect(entries.map((e) => inView(e, view, viewport))).toEqual([true, true, false]);
    });

    it("does not scroll past the drawing's edge to centre an entry near it", () => {
      const bounds = { minX: 0, minY: 0, maxX: 2000, maxY: 1200 };
      const start = entry(0, 800);
      const viewport = { width: 1000, height: 600 };
      const view = startView(bounds, viewport, { ...options, flow: { direction: "LR", entries: [start] } });
      // Left to right: the flow starts at the left edge.
      expect((bounds.minX + view.scrollX) * view.zoom).toBeCloseTo(VIEW_MARGIN);
      // The entry sits low in the drawing: the view stops a margin past the drawing's bottom.
      expect((bounds.maxY + view.scrollY) * view.zoom).toBeCloseTo(viewport.height - VIEW_MARGIN);
      expect(inView(start, view, viewport)).toBe(true);
    });
  });
});

describe("referenceGeometry", () => {
  it("takes the sources of the first rank, in order across the flow, as entries", () => {
    // a and b start the flow; e has no incoming arrow either but joins further down.
    const g = graph([
      ["a", "c"],
      ["b", "c"],
      ["c", "d"],
      ["d", "f"],
      ["e", "f"],
    ]);
    const geometry = referenceGeometry(g, "TB");
    expect(geometry.entries).toHaveLength(2);
    expect(geometry.entries[0].minY).toBe(geometry.entries[1].minY);
    expect(geometry.entries[0].minX).toBeLessThan(geometry.entries[1].minX);
    expect(geometry.shapes).toHaveLength(6);
    for (const shape of geometry.shapes) {
      expect(shape.minX).toBeGreaterThanOrEqual(geometry.bounds.minX);
      expect(shape.maxY).toBeLessThanOrEqual(geometry.bounds.maxY);
    }
  });

  it("falls back to the first rank when every shape has an incoming arrow", () => {
    const geometry = referenceGeometry(
      graph([
        ["a", "b"],
        ["b", "a"],
      ]),
      "LR",
    );
    expect(geometry.entries).toHaveLength(1);
  });

  it("falls back to the whole first rank when none of its shapes is a source", () => {
    // The a-b loop starts the drawing (a is drawn first); s has no incoming arrow but joins at t,
    // further down.
    const geometry = referenceGeometry(
      graph([
        ["a", "b"],
        ["b", "a"],
        ["b", "t"],
        ["s", "t"],
      ]),
      "TB",
    );
    const top = Math.min(...geometry.shapes.map((shape) => shape.minY));
    expect(geometry.entries).toHaveLength(1);
    expect(geometry.entries[0].minY).toBe(top);
  });
});

describe("designView", () => {
  it("opens the whole design, up to 100 %, whatever the reference's scale", () => {
    const view = designView({ minX: 0, minY: 0, maxX: 400, maxY: 200 }, { width: 800, height: 600 });
    expect(view.zoom).toBe(1);
    const fitted = designView({ minX: 0, minY: 0, maxX: 1000, maxY: 400 }, { width: 800, height: 600 });
    expect(fitted.zoom).toBeCloseTo(0.736);
    expect(inView({ minX: 0, minY: 0, maxX: 1000, maxY: 400 }, fitted, { width: 800, height: 600 })).toBe(true);
  });

  it("keeps the design's labels at 11px or more", () => {
    const view = designView({ minX: 0, minY: 0, maxX: 4000, maxY: 200 }, { width: 800, height: 600 });
    expect(view.zoom).toBe(INLINE_MIN_SCALE);
  });
});

describe("paneBox", () => {
  const section = { width: 1304, paneHeight: 718, gap: 12 };

  it("halves the section side by side and gives a stacked pane all of it", () => {
    expect(paneBox("side-by-side", null, section)).toEqual({ width: 646, height: 718 });
    expect(paneBox("stacked", null, section)).toEqual({ width: 1304, height: 718 });
  });

  it("gives a focused pane the section but the other's strip", () => {
    expect(paneBox("side-by-side", "reference", section)).toEqual({ width: 1304 - STRIP_SIZE - 12, height: 718 });
    expect(paneBox("stacked", "design", section)).toEqual({ width: 1304, height: 718 });
  });
});

describe("initialLayout", () => {
  // 1024×768: a side-by-side pane is 354 px wide, a stacked one 720 px.
  const measured = { width: 720, paneHeight: 586, gap: 12 };

  it("puts the panes side by side when that reference opens legible with an entry in view", () => {
    const g = graph([
      ["a", "b"],
      ["b", "c"],
    ]);
    const geometries = { LR: referenceGeometry(g, "LR"), TB: referenceGeometry(g, "TB") };
    expect(initialLayout("TB", drawingSizes(g), geometries, measured)).toBe("side-by-side");
  });

  it("stacks the panes when no entry would show whole in a side-by-side pane", () => {
    // One entry 600 wide: at the 11px floor it needs 412 px, more than the 354 px of a side pane.
    const entry = { minX: 0, minY: 0, maxX: 600, maxY: 64 };
    const geometry = { direction: "TB" as const, bounds: entry, shapes: [entry], entries: [entry] };
    const size = { width: 600, height: 64 };
    expect(initialLayout("TB", { LR: size, TB: size }, { LR: geometry, TB: geometry }, measured)).toBe("stacked");
  });

  it("stacks the panes before anything is measured", () => {
    const g = graph([["a", "b"]]);
    const geometries = { LR: referenceGeometry(g, "LR"), TB: referenceGeometry(g, "TB") };
    expect(initialLayout("TB", drawingSizes(g), geometries, { width: 0, paneHeight: 0, gap: 12 })).toBe("stacked");
  });
});

describe("viewChange", () => {
  const elements = [{ id: "a" }];
  const opened = { elements, width: 560, height: 718, key: "TB" };

  it("leaves a panned or zoomed view alone when the page re-renders with equal data", () => {
    // A refresh brings a new but equal graph: the scene, the pane's size and the direction stay.
    expect(viewChange(opened, { elements, width: 560, height: 718, key: "TB" }, true)).toBeNull();
    expect(viewChange(opened, { elements, width: 560, height: 718, key: "TB" }, false)).toBeNull();
  });

  it("opens again for a new scene or a new direction, moved or not", () => {
    expect(viewChange(null, opened, false)).toBe("open");
    expect(viewChange(opened, { ...opened, elements: [{ id: "a" }] }, true)).toBe("open");
    expect(viewChange(opened, { ...opened, key: "LR" }, true)).toBe("open");
  });

  it("opens again at a new pane size unless the owner moved the view, which it then keeps", () => {
    expect(viewChange(opened, { ...opened, width: 1134 }, false)).toBe("open");
    expect(viewChange(opened, { ...opened, height: 586 }, false)).toBe("open");
    expect(viewChange(opened, { ...opened, width: 1134 }, true)).toBe("keep");
  });
});

describe("keepCenter", () => {
  it("keeps the point at the middle of the pane, and the zoom, when the pane is resized", () => {
    const view = { zoom: 0.5, scrollX: 100, scrollY: -40 };
    const from = { width: 560, height: 718 };
    const to = { width: 1134, height: 600 };
    const kept = keepCenter(view, from, to);
    expect(kept.zoom).toBe(0.5);
    // Screen = (scene + scroll) × zoom, so the scene point at the middle is size / 2 / zoom − scroll.
    const middle = (v: { zoom: number; scrollX: number; scrollY: number }, s: Size) => ({
      x: s.width / 2 / v.zoom - v.scrollX,
      y: s.height / 2 / v.zoom - v.scrollY,
    });
    expect(middle(kept, to)).toEqual(middle(view, from));
  });
});

describe("sameView", () => {
  it("ignores rounding noise but not a pan or a zoom", () => {
    const view = { zoom: 0.6875, scrollX: 120.25, scrollY: -30 };
    expect(sameView(view, { ...view, scrollX: 120.25 + 1e-9 })).toBe(true);
    expect(sameView(view, { ...view, scrollX: 121 })).toBe(false);
    expect(sameView(view, { ...view, zoom: 0.7 })).toBe(false);
  });
});

describe("every question's reference on load", () => {
  const dir = path.resolve(import.meta.dirname, "../../../content/questions");
  const questions = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".md") && !name.startsWith("_"))
    .map((name) => {
      const parsed = parseQuestion(name, fs.readFileSync(path.join(dir, name), "utf8"));
      if (!parsed.value) throw new Error(`${name}: ${parsed.errors.join("; ")}`);
      return parsed.value;
    });
  // The comparison section measured in the browser (the review shows the sidebar as its icon rail):
  // its width and a pane's drawing area.
  const screens = [
    { name: "1440×900", width: 1304, paneHeight: 718, gap: 12 },
    { name: "1280×800", width: 1144, paneHeight: 618, gap: 12 },
    { name: "1024×768", width: 888, paneHeight: 586, gap: 12 },
  ];
  const arrangements: { layout: Layout; focus: Focus }[] = [
    { layout: "side-by-side", focus: null },
    { layout: "stacked", focus: null },
    { layout: "side-by-side", focus: "reference" },
  ];

  it("finds the content", () => {
    expect(questions.length).toBeGreaterThan(30);
  });

  for (const s of screens) {
    for (const { layout, focus } of arrangements) {
      const name = `${layout}${focus ? `, ${focus} focused` : ""}`;
      it(`opens with legible labels and an entry shape in view at ${s.name}, ${name}`, () => {
        const failures: string[] = [];
        for (const q of questions) {
          const sizes = drawingSizes(q.graph);
          const box = paneBox(layout, focus, s);
          const direction = directionForBox(q.graph.direction, sizes, box);
          const geometry = referenceGeometry(q.graph, direction);
          const view = referenceView(geometry, box);
          if (view.zoom * LABEL_FONT_SIZE < 11) failures.push(`${q.slug}: labels ${view.zoom * LABEL_FONT_SIZE}px`);
          if (!geometry.entries.some((entry) => inView(entry, view, box))) failures.push(`${q.slug}: no entry in view`);
        }
        expect(failures).toEqual([]);
      });
    }

    it(`keeps every reference in the direction its author drew it at ${s.name}`, () => {
      const switched = questions.flatMap((q) =>
        arrangements.flatMap(({ layout, focus }) =>
          directionForBox(q.graph.direction, drawingSizes(q.graph), paneBox(layout, focus, s)) === q.graph.direction
            ? []
            : [`${q.slug} (${layout}, ${focus ?? "none"})`],
        ),
      );
      expect(switched).toEqual([]);
    });

    // Every reference opens legible with an entry in view side by side (checked above), so every
    // question opens side by side.
    it(`opens every question side by side at ${s.name}`, () => {
      const stacked = questions.filter((q) => {
        const geometries = { LR: referenceGeometry(q.graph, "LR"), TB: referenceGeometry(q.graph, "TB") };
        return initialLayout(q.graph.direction, drawingSizes(q.graph), geometries, s) !== "side-by-side";
      });
      expect(stacked.map((q) => q.slug)).toEqual([]);
    });
  }

  it("shows more of each reference with the reference focused than side by side", () => {
    const s = screens[0];
    let sideBySide = 0;
    let focused = 0;
    let total = 0;
    for (const q of questions) {
      const sizes = drawingSizes(q.graph);
      for (const [focus, add] of [
        [null, (n: number) => (sideBySide += n)],
        ["reference", (n: number) => (focused += n)],
      ] as const) {
        const box = paneBox("side-by-side", focus, s);
        const geometry = referenceGeometry(q.graph, directionForBox(q.graph.direction, sizes, box));
        add(visibleShapes(geometry.shapes, referenceView(geometry, box), box));
      }
      total += q.graph.nodes.length;
    }
    expect(focused).toBeGreaterThan(sideBySide);
    expect(focused / total).toBeGreaterThan(0.6);
  });
});
