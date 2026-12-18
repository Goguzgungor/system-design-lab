import { describe, expect, it } from "vitest";
import type { Graph } from "@/lib/content/schema";
import {
  directionForBox,
  drawingSizes,
  fitScale,
  INLINE_MIN_SCALE,
  inlineDirection,
  inlineScale,
} from "./fit";

// A chain of six shapes: wide left to right, narrow top to bottom.
const chain: Graph = {
  direction: "LR",
  nodes: ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, type: "service" as const })),
  edges: ["a", "b", "c", "d", "e"].map((from, i) => ({
    from,
    to: "bcdef"[i],
    style: "solid" as const,
    label: "calls",
  })),
};

describe("inlineDirection", () => {
  const sizes = drawingSizes(chain);

  it("keeps the graph's own direction while its labels stay comfortable", () => {
    expect(inlineDirection("LR", sizes, sizes.LR.width)).toBe("LR");
    expect(inlineDirection("LR", sizes, sizes.LR.width * 0.75)).toBe("LR");
  });

  it("turns a wide LR graph top-to-bottom in a narrow column", () => {
    expect(sizes.TB.width).toBeLessThan(sizes.LR.width);
    expect(inlineDirection("LR", sizes, sizes.LR.width * 0.6)).toBe("TB");
  });

  it("keeps the graph's own direction when the other one is no narrower", () => {
    expect(inlineDirection("TB", sizes, 100)).toBe("TB");
  });
});

describe("inlineScale", () => {
  it("fits the column without upscaling", () => {
    expect(inlineScale(500, 1000)).toEqual({ scale: 1, scrolls: false });
    expect(inlineScale(1000, 800)).toEqual({ scale: 0.8, scrolls: false });
  });

  it("never shrinks labels below 11px: the drawing scrolls sideways instead", () => {
    expect(INLINE_MIN_SCALE * 16).toBe(11);
    expect(inlineScale(2000, 1000)).toEqual({ scale: INLINE_MIN_SCALE, scrolls: true });
  });
});

describe("fitScale", () => {
  it("is the scale at which the drawing fits the box on both axes", () => {
    expect(fitScale({ width: 1000, height: 400 }, { width: 500, height: 400 })).toBe(0.5);
    expect(fitScale({ width: 400, height: 1000 }, { width: 500, height: 400 })).toBe(0.4);
  });
});

describe("directionForBox", () => {
  // A wide left-to-right drawing that is tall when laid out top to bottom.
  const shorterDown = {
    LR: { width: 1600, height: 600, meanEdge: 300 },
    TB: { width: 800, height: 1300, meanEdge: 240 },
  };
  const longerDown = { ...shorterDown, TB: { ...shorterDown.TB, meanEdge: 360 } };

  it("turns the drawing where it then shows larger in the box and its arrows get no longer", () => {
    // LR fits at 0.375, TB at 0.54 (1.4×): the box is tall, the TB drawing too.
    expect(directionForBox("LR", shorterDown, { width: 600, height: 700 })).toBe("TB");
  });

  it("keeps the authored direction where the other one's arrows are longer", () => {
    expect(directionForBox("LR", longerDown, { width: 600, height: 700 })).toBe("LR");
  });

  it("keeps the authored direction where the other is not clearly larger", () => {
    // LR fits at 0.8 in a wide, short box, TB at 0.37.
    expect(directionForBox("LR", shorterDown, { width: 1400, height: 480 })).toBe("LR");
    // Nearly square box: LR fits at 0.5, TB at 0.6 (1.2×).
    expect(directionForBox("LR", shorterDown, { width: 800, height: 780 })).toBe("LR");
  });

  it("keeps the authored direction for an empty box", () => {
    expect(directionForBox("TB", shorterDown, { width: 0, height: 0 })).toBe("TB");
  });

  it("keeps a turned drawing turned until the authored direction is about as large again", () => {
    // TB is 1.2× larger: not enough to turn the drawing, enough to keep it turned (no flip-flop
    // while a window is resized across the threshold).
    expect(directionForBox("LR", shorterDown, { width: 800, height: 780 }, "TB")).toBe("TB");
    // LR fits at 0.56, TB at 0.54: back to the authored direction.
    expect(directionForBox("LR", shorterDown, { width: 900, height: 700 }, "TB")).toBe("LR");
    // Turned or not, longer arrows turn it back.
    expect(directionForBox("LR", longerDown, { width: 600, height: 700 }, "TB")).toBe("LR");
  });
});

describe("drawingSizes", () => {
  it("measures each direction's drawing and the mean length of its arrows", () => {
    const sizes = drawingSizes(chain);
    expect(sizes.LR.width).toBeGreaterThan(sizes.TB.width);
    expect(sizes.TB.height).toBeGreaterThan(sizes.LR.height);
    for (const direction of ["LR", "TB"] as const) expect(sizes[direction].meanEdge).toBeGreaterThan(0);
  });

  it("gives a drawing without arrows a mean arrow length of 0", () => {
    const lone: Graph = { direction: "LR", nodes: [{ id: "a", type: "service" }], edges: [] };
    expect(drawingSizes(lone).LR.meanEdge).toBe(0);
  });
});
