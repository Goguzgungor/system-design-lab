import { describe, expect, it } from "vitest";
import { QUESTION_CATEGORIES } from "@/lib/content/constants";
import {
  categoryLabel,
  componentCategoryLabel,
  difficultyLabel,
  feedbackLanguageLabel,
  followUpGradeLabel,
  gapSeverityLabel,
  keyPointStatusLabel,
  keyPointWeightLabel,
  openAttemptsNote,
  rubricScoreLabel,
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
    // Attempts, but no finished attempt with something in it (an empty finished attempt counts here too).
    expect(statusLabel("in-progress")).toBe("Attempted");
    expect(statusLabel("solved")).toBe("Solved");
    expect(verdictLabel("strong-no-hire")).toBe("Strong no hire");
    expect(verdictLabel("hire")).toBe("Hire");
  });

  it("labels the status filter, including the open-attempt option", () => {
    expect(statusFilterLabel("solved")).toBe("Solved");
    expect(statusFilterLabel("in-progress")).toBe("Attempted");
    expect(statusFilterLabel("open")).toBe("Has open attempt");
  });

  it("notes a question's open attempts beside its status", () => {
    expect(openAttemptsNote("solved", 1)).toBe("1 open");
    expect(openAttemptsNote("solved", 0)).toBeNull();
    // "Attempted" doesn't say whether an attempt is still open (it may be an empty finished one).
    expect(openAttemptsNote("in-progress", 1)).toBe("1 open");
    expect(openAttemptsNote("in-progress", 0)).toBeNull();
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

describe("evaluation labels", () => {
  it("names rubric scores 1 to 4", () => {
    expect([1, 2, 3, 4].map((s) => rubricScoreLabel(s as 1 | 2 | 3 | 4))).toEqual(["Missing", "Weak", "Solid", "Excellent"]);
  });

  it("names follow-up grades 1 to 4", () => {
    expect([1, 2, 3, 4].map((s) => followUpGradeLabel(s as 1 | 2 | 3 | 4))).toEqual([
      "Missing or wrong",
      "Weak",
      "Solid",
      "Excellent",
    ]);
  });

  it("names key point statuses, gap severities and feedback languages", () => {
    expect(keyPointStatusLabel("covered")).toBe("Covered");
    expect(keyPointStatusLabel("partial")).toBe("Partial");
    expect(keyPointStatusLabel("missing")).toBe("Missing");
    expect(gapSeverityLabel("critical")).toBe("Critical");
    expect(gapSeverityLabel("minor")).toBe("Minor");
    expect(feedbackLanguageLabel("en")).toBe("English");
    expect(feedbackLanguageLabel("tr")).toBe("Türkçe");
  });
});
