import { describe, expect, it } from "vitest";
import { hasDrawnElements, isEmptyAttempt } from "./empty-attempt";

const blank = { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" };

describe("hasDrawnElements", () => {
  it("counts only elements that are not deleted", () => {
    expect(hasDrawnElements(undefined)).toBe(false);
    expect(hasDrawnElements([])).toBe(false);
    // The review shows "Nothing was drawn" for a scene of deleted elements, not a blank pane.
    expect(hasDrawnElements([{ id: "a", isDeleted: true }, { id: "b", isDeleted: true }])).toBe(false);
    expect(hasDrawnElements([{ id: "a", isDeleted: true }, { id: "b" }])).toBe(true);
  });

  it("does not count ? notes, which are not part of the design", () => {
    const notes = [
      { id: "m", type: "rectangle", customData: { sdlMarker: true } },
      { id: "m-text", type: "text", containerId: "m" },
    ];
    expect(hasDrawnElements(notes)).toBe(false);
    expect(isEmptyAttempt(notes, blank)).toBe(true);
    expect(hasDrawnElements([...notes, { id: "b", type: "rectangle" }])).toBe(true);
  });
});

describe("isEmptyAttempt", () => {
  it("is an attempt with nothing on the canvas and only blank notes", () => {
    expect(isEmptyAttempt([], blank)).toBe(true);
    expect(isEmptyAttempt(undefined, { ...blank, api: "  \n\t" })).toBe(true);
    // Deleted elements stay in the scene but aren't drawn.
    expect(isEmptyAttempt([{ id: "a", type: "rectangle", isDeleted: true }], blank)).toBe(true);
  });

  it("isn't empty once anything was drawn or written", () => {
    expect(isEmptyAttempt([{ id: "a", type: "freedraw" }], blank)).toBe(false);
    expect(isEmptyAttempt([], { ...blank, deepDives: "Shard by user id." })).toBe(false);
  });
});
