import { describe, expect, it } from "vitest";
import { QUESTION_CATEGORIES } from "@/lib/content/constants";
import { categoryLabel, difficultyLabel, statusLabel, verdictLabel } from "./labels";

describe("labels", () => {
  it("derives readable category names from their ids", () => {
    expect(categoryLabel("infrastructure")).toBe("Infrastructure");
    expect(categoryLabel("fundamentals")).toBe("Fundamentals");
  });

  it("keeps acronyms upper-case", () => {
    expect(categoryLabel("ai")).toBe("AI");
  });

  it("labels every category", () => {
    for (const c of QUESTION_CATEGORIES) expect(categoryLabel(c)).toMatch(/^[A-Z]/);
  });

  it("labels difficulties, statuses and verdicts in sentence case", () => {
    expect(difficultyLabel("medium")).toBe("Medium");
    expect(statusLabel("not-started")).toBe("Not started");
    expect(statusLabel("in-progress")).toBe("In progress");
    expect(statusLabel("solved")).toBe("Solved");
    expect(verdictLabel("strong-no-hire")).toBe("Strong no hire");
    expect(verdictLabel("hire")).toBe("Hire");
  });
});
