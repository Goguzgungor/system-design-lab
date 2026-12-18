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

  it("ends a list at a plain line typed straight after it", () => {
    const notes = "Functional\n- Real-time 1:1 chat\n- Multi-device (phone + desktop)\nNon-functional\n- Low latency";
    expect(preserveLineBreaks(notes)).toBe(
      "Functional\n\n- Real-time 1:1 chat  \n- Multi-device (phone + desktop)\n\nNon-functional\n\n- Low latency",
    );
  });

  it("ends a list at its last item when a plain line follows", () => {
    expect(preserveLineBreaks("- Group chat\n- Receipts\nOut of scope: video calls")).toBe(
      "- Group chat  \n- Receipts\n\nOut of scope: video calls",
    );
  });

  it("starts a list at an item typed straight after a plain line", () => {
    expect(preserveLineBreaks("Reads dominate\n- cache hot codes")).toBe("Reads dominate\n\n- cache hot codes");
  });

  it("keeps a numbered item after a plain line between items as a list item (one starting at 2 cannot follow a line)", () => {
    expect(preserveLineBreaks("1. Write path\nclient -> LB\n2. Read path")).toBe(
      "1. Write path\n\nclient -> LB\n\n2. Read path",
    );
  });

  it("ends numbered lists too", () => {
    expect(preserveLineBreaks("1. Write\n2) Fan out\nThen deliver")).toBe("1. Write  \n2) Fan out\n\nThen deliver");
  });

  it("keeps indented lines in the list item above them", () => {
    expect(preserveLineBreaks("- Cache\n  write-through\n\tTTL 1 h\n  - nested\nStorage")).toBe(
      "- Cache  \n  write-through  \n\tTTL 1 h  \n  - nested\n\nStorage",
    );
  });

  it("adds nothing where a blank line already ends the list", () => {
    expect(preserveLineBreaks("- a\n- b\n\nAfter")).toBe("- a  \n- b\n\nAfter");
  });

  it("does not take emphasis, negative numbers or rules for list items", () => {
    expect(preserveLineBreaks("*Reads* dominate\n-1 s skew\nnext")).toBe("*Reads* dominate  \n-1 s skew  \nnext");
  });

  it("leaves list-like lines inside fenced code alone", () => {
    const source = "- before\n```\n- a\nb\n```\nafter";
    expect(preserveLineBreaks(source)).toBe("- before  \n```\n- a\nb\n```\nafter");
  });
});
