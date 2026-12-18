import { describe, expect, it } from "vitest";
import { isEmptyAttempt } from "./empty-attempt";

const blank = { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" };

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
