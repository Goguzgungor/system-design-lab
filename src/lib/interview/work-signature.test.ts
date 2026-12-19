import { describe, expect, it } from "vitest";
import type { NoteSection } from "@/lib/attempts/types";
import { workSignature } from "./work-signature";

const notes: Record<NoteSection, string> = {
  requirements: "- shorten links",
  estimation: "",
  api: "",
  dataModel: "",
  deepDives: "",
};
const box = { id: "a", type: "rectangle", version: 3, isDeleted: false };
const arrow = { id: "b", type: "arrow", version: 7, isDeleted: false };

describe("workSignature", () => {
  it("is the same for the same notes and drawing, whatever the element order", () => {
    expect(workSignature(notes, [box, arrow])).toBe(workSignature({ ...notes }, [{ ...box }, { ...arrow }]));
    expect(workSignature(notes, [box, arrow])).toBe(workSignature(notes, [arrow, box]));
  });

  it("changes when a note changes", () => {
    const before = workSignature(notes, [box]);
    expect(workSignature({ ...notes, estimation: "100M links/day" }, [box])).not.toBe(before);
    expect(workSignature({ ...notes, requirements: "- shorten links\n- expire" }, [box])).not.toBe(before);
  });

  it("does not mix up text moved between note sections", () => {
    const a = workSignature({ ...notes, requirements: "x", estimation: "" }, []);
    const b = workSignature({ ...notes, requirements: "", estimation: "x" }, []);
    expect(a).not.toBe(b);
  });

  it("changes when an element is edited, added or removed", () => {
    const before = workSignature(notes, [box]);
    expect(workSignature(notes, [{ ...box, version: 4 }])).not.toBe(before);
    expect(workSignature(notes, [box, arrow])).not.toBe(before);
    expect(workSignature(notes, [])).not.toBe(before);
  });

  it("ignores deleted elements", () => {
    const before = workSignature(notes, [box]);
    expect(workSignature(notes, [box, { ...arrow, isDeleted: true }])).toBe(before);
    expect(workSignature(notes, [box, { ...arrow, isDeleted: true, version: 9 }])).toBe(before);
  });

  it("ignores the canvas assistant's ? markers", () => {
    const before = workSignature(notes, [box]);
    const marker = { id: "m", type: "rectangle", version: 1, isDeleted: false, customData: { sdlMarker: true } };
    expect(workSignature(notes, [box, marker])).toBe(before);
    expect(workSignature(notes, [box, { ...marker, version: 5 }])).toBe(before);
  });

  it("tolerates elements that are not objects or have no version", () => {
    expect(() => workSignature(notes, [null, 3, "x", { id: "c" }])).not.toThrow();
  });
});
