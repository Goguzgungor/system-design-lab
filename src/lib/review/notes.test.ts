import { describe, expect, it } from "vitest";
import { preserveLineBreaks } from "./notes";

describe("preserveLineBreaks", () => {
  it("turns single line breaks into hard breaks", () => {
    expect(preserveLineBreaks("POST /links → 201\nGET /{code} → 302")).toBe("POST /links → 201  \nGET /{code} → 302");
  });

  it("leaves paragraph breaks and the last line alone", () => {
    expect(preserveLineBreaks("one\n\ntwo\n")).toBe("one\n\ntwo\n");
  });

  it("replaces trailing whitespace instead of adding to it", () => {
    expect(preserveLineBreaks("a \t\nb")).toBe("a  \nb");
  });

  it("handles Windows line endings", () => {
    expect(preserveLineBreaks("a\r\nb")).toBe("a  \nb");
  });

  it("leaves fenced code blocks untouched", () => {
    const source = "Schema:\n```sql\nCREATE TABLE links (\n  code TEXT\n);\n```\nDone";
    expect(preserveLineBreaks(source)).toBe(
      "Schema:  \n```sql\nCREATE TABLE links (\n  code TEXT\n);\n```\nDone",
    );
  });

  it("only closes a fence with the same marker, at least as long", () => {
    const source = "````\n```\ninside\n````\nafter\nmore";
    expect(preserveLineBreaks(source)).toBe("````\n```\ninside\n````\nafter  \nmore");
  });
});
