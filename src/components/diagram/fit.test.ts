import { describe, expect, it } from "vitest";
import type { Graph } from "@/lib/content/schema";
import { drawingSizes, INLINE_MIN_SCALE, inlineDirection, inlineScale } from "./fit";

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
