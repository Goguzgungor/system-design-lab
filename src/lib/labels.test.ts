import { describe, expect, it } from "vitest";
import { QUESTION_CATEGORIES } from "@/lib/content/constants";
import {
  categoryLabel,
  componentCategoryLabel,
  difficultyLabel,
  keyPointWeightLabel,
  openAttemptsNote,
  statusFilterLabel,
  statusLabel,
  verdictLabel,
} from "./labels";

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

  it("labels the status filter, including the open-attempt option", () => {
    expect(statusFilterLabel("solved")).toBe("Solved");
    expect(statusFilterLabel("open")).toBe("Has open attempt");
  });

  it("notes open attempts only where the status alone doesn't say so", () => {
    expect(openAttemptsNote("solved", 1)).toBe("1 open");
    expect(openAttemptsNote("solved", 0)).toBeNull();
    expect(openAttemptsNote("in-progress", 1)).toBeNull();
    expect(openAttemptsNote("in-progress", 2)).toBe("2 open");
    expect(openAttemptsNote("not-started", 0)).toBeNull();
  });

  it("names key point weights by how much they matter", () => {
    expect(keyPointWeightLabel(3)).toBe("Essential");
    expect(keyPointWeightLabel(2)).toBe("Expected");
    expect(keyPointWeightLabel(1)).toBe("Nice to have");
  });
});

describe("componentCategoryLabel", () => {
  it("derives a readable name from the id", () => {
    expect(componentCategoryLabel("messaging")).toBe("Messaging");
  });
});
