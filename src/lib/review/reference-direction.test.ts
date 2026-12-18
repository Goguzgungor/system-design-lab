import { describe, expect, it } from "vitest";
import { directionForBox, fitScale } from "./reference-direction";

describe("fitScale", () => {
  it("is the scale at which the drawing fits the box on both axes", () => {
    expect(fitScale({ width: 1000, height: 400 }, { width: 500, height: 400 })).toBe(0.5);
    expect(fitScale({ width: 400, height: 1000 }, { width: 500, height: 400 })).toBe(0.4);
  });
});

describe("directionForBox", () => {
  // A wide left-to-right drawing that is tall when laid out top to bottom.
  const sizes = { LR: { width: 1600, height: 600 }, TB: { width: 800, height: 1300 } };

  it("keeps the graph's own direction when it fits at least as large", () => {
    expect(directionForBox("LR", sizes, { width: 1400, height: 480 })).toBe("LR");
  });

  it("switches when the other direction shows the drawing clearly larger", () => {
    // LR fits at 0.375, TB at 0.54.
    expect(directionForBox("LR", sizes, { width: 600, height: 700 })).toBe("TB");
    expect(directionForBox("TB", sizes, { width: 1400, height: 480 })).toBe("LR");
  });

  it("keeps the graph's own direction when the gain is marginal", () => {
    // LR fits at 0.625, TB at 0.65: under the switching threshold.
    expect(directionForBox("LR", sizes, { width: 1000, height: 845 })).toBe("LR");
  });

  it("keeps the graph's own direction for an empty box", () => {
    expect(directionForBox("TB", sizes, { width: 0, height: 0 })).toBe("TB");
  });
});
