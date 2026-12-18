import { describe, expect, it } from "vitest";
import { QUESTION_SECTIONS, type QuestionSection } from "@/lib/content/constants";
import { pickReferenceSections, REFERENCE_TABS } from "./reference-tabs";

describe("pickReferenceSections", () => {
  const sections = Object.fromEntries(QUESTION_SECTIONS.map((name) => [name, `${name} text`])) as Record<
    QuestionSection,
    string
  >;

  it("keeps exactly the sections shown in the tabs", () => {
    const picked = pickReferenceSections(sections);
    expect(Object.keys(picked).sort()).toEqual(REFERENCE_TABS.flatMap((tab) => tab.sections).sort());
    expect(picked["High-Level Design"]).toBe("High-Level Design text");
  });

  it("leaves out what the page shows elsewhere or from structured data", () => {
    const picked = pickReferenceSections(sections);
    for (const name of ["Problem", "Clarifying Questions", "Key Points", "Follow-up Questions"]) {
      expect(picked).not.toHaveProperty(name);
    }
  });
});
