import { describe, expect, it } from "vitest";
import { INLINE_MIN_SCALE } from "@/components/diagram/fit";
import { LABEL_FONT_SIZE } from "@/lib/canvas/layout";
import { initialLayout, startView, VIEW_MARGIN } from "./compare-view";

describe("startView", () => {
  const options = { minZoom: INLINE_MIN_SCALE, maxZoom: 1, coverage: 0.92 };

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

  it("never shrinks labels below 11px: a drawing too big for that opens at its start", () => {
    const bounds = { minX: 100, minY: 50, maxX: 2100, maxY: 650 };
    const view = startView(bounds, { width: 1000, height: 600 }, options);
    expect(view.zoom).toBe(INLINE_MIN_SCALE);
    expect(LABEL_FONT_SIZE * view.zoom).toBe(11);
    // Overflows sideways: its left edge sits a margin from the view's left edge.
    expect((bounds.minX + view.scrollX) * view.zoom).toBeCloseTo(VIEW_MARGIN);
    // Fits vertically: centred.
    expect(300 / view.zoom - view.scrollY).toBeCloseTo(350);
  });

  it("opens a drawing too tall for the view at its top", () => {
    const bounds = { minX: -300, minY: -500, maxX: 300, maxY: 1500 };
    const view = startView(bounds, { width: 900, height: 700 }, options);
    expect(view.zoom).toBe(INLINE_MIN_SCALE);
    expect((bounds.minY + view.scrollY) * view.zoom).toBeCloseTo(VIEW_MARGIN);
    expect(450 / view.zoom - view.scrollX).toBeCloseTo(0);
  });

  it("handles a drawing without width or height", () => {
    const view = startView({ minX: 10, minY: 20, maxX: 10, maxY: 20 }, { width: 800, height: 600 }, options);
    expect(view).toEqual({ zoom: 1, scrollX: 390, scrollY: 280 });
  });
});

describe("initialLayout", () => {
  const gap = 12;

  it("stacks the panes when a full-width pane shows the reference larger", () => {
    // Wide LR drawing: half the width squeezes it; the full width shows it at 0.71 instead of 0.54.
    const sizes = { LR: { width: 1600, height: 600 }, TB: { width: 800, height: 1300 } };
    expect(initialLayout("LR", sizes, { width: 1136, paneHeight: 700, gap })).toBe("stacked");
  });

  it("keeps the panes side by side when stacking would not show the reference larger", () => {
    // Tall drawing: the pane's height limits it either way.
    const sizes = { LR: { width: 400, height: 1000 }, TB: { width: 300, height: 1200 } };
    expect(initialLayout("TB", sizes, { width: 1200, paneHeight: 500, gap })).toBe("side-by-side");
  });

  it("keeps the panes side by side before anything is measured", () => {
    const sizes = { LR: { width: 1600, height: 600 }, TB: { width: 800, height: 1300 } };
    expect(initialLayout("LR", sizes, { width: 0, paneHeight: 0, gap })).toBe("side-by-side");
  });
});
