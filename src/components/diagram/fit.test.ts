import { describe, expect, it } from "vitest";
import type { Graph } from "@/lib/content/schema";
import { directionForBox, drawingSizes, fitScale, INLINE_MIN_SCALE, inlineDirection, inlineScale } from "./fit";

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
  const sizes = { LR: { width: 1600, height: 600 }, TB: { width: 800, height: 1300 } };

  it("keeps the current direction when it fits at least as large", () => {
    expect(directionForBox("LR", sizes, { width: 1400, height: 480 })).toBe("LR");
  });

  it("switches when the other direction shows the drawing clearly larger", () => {
    // LR fits at 0.375, TB at 0.54.
    expect(directionForBox("LR", sizes, { width: 600, height: 700 })).toBe("TB");
    // LR fits at 0.8, TB at 0.37.
    expect(directionForBox("TB", sizes, { width: 1400, height: 480 })).toBe("LR");
  });

  it("keeps the current direction, whichever it is, while the other is only a little larger", () => {
    // TB fits 8 % larger than LR.
    expect(directionForBox("LR", sizes, { width: 1000, height: 880 })).toBe("LR");
    expect(directionForBox("TB", sizes, { width: 1000, height: 880 })).toBe("TB");
    // LR fits 8 % larger than TB.
    expect(directionForBox("LR", sizes, { width: 1000, height: 750 })).toBe("LR");
    expect(directionForBox("TB", sizes, { width: 1000, height: 750 })).toBe("TB");
  });

  it("does not flip back and forth while a pane is resized around the tie", () => {
    const boxes = [
      { width: 600, height: 700 }, // TB clearly larger: switch
      { width: 1000, height: 880 }, // TB a little larger
      { width: 1000, height: 750 }, // LR a little larger: stay
      { width: 1400, height: 480 }, // LR clearly larger: switch back
    ];
    const seen: string[] = [];
    let direction: "LR" | "TB" = "LR";
    for (const box of boxes) {
      direction = directionForBox(direction, sizes, box);
      seen.push(direction);
    }
    expect(seen).toEqual(["TB", "TB", "TB", "LR"]);
  });

  it("keeps the current direction for an empty box", () => {
    expect(directionForBox("TB", sizes, { width: 0, height: 0 })).toBe("TB");
  });
});
