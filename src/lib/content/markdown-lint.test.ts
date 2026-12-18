import { describe, expect, it } from "vitest";
import { findRunOnLists } from "./markdown-lint";

describe("findRunOnLists", () => {
  it("flags a bold line directly followed by a numbered item that doesn't start at 1", () => {
    const md = ["Intro.", "", "**Cache miss**", "5. Fetch from the shield.", "6. Store it."].join("\n");
    expect(findRunOnLists(md)).toEqual([{ line: 4, text: "5. Fetch from the shield." }]);
    expect(findRunOnLists("**Control path:**\n10. Validate.")).toEqual([{ line: 2, text: "10. Validate." }]);
  });

  it("accepts a blank line between them, a list starting at 1, and other text", () => {
    expect(findRunOnLists("**Cache miss**\n\n5. Fetch.")).toEqual([]);
    expect(findRunOnLists("**Steps**\n1. First.\n2. Second.")).toEqual([]);
    expect(findRunOnLists("Some **bold** words\n5. Item.")).toEqual([]);
    expect(findRunOnLists("**Bold**\n- bullet")).toEqual([]);
  });

  it("ignores fenced code", () => {
    expect(findRunOnLists("```text\n**Bold**\n5. Item\n```")).toEqual([]);
  });
});
