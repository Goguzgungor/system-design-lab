import { describe, expect, it } from "vitest";
import { canvasQuestions } from "./canvas-questions";

const flag = { sdlMarker: true };

/** A "?" note as Find gaps puts it on the canvas: a flagged box, its flagged label and its arrow. */
const note = (id: string, question: string, extra: Record<string, unknown> = {}) => [
  { id, type: "rectangle", customData: { ...flag, anchorId: "api" }, boundElements: [{ type: "text", id: `${id}-label` }], ...extra },
  {
    id: `${id}-label`,
    type: "text",
    containerId: id,
    // Excalidraw wraps the shown text; the original is what was written.
    text: `? ${question.slice(0, 20)}\n${question.slice(20)}`,
    originalText: `? ${question}`,
    customData: flag,
  },
  { id: `${id}-arrow`, type: "arrow", customData: { ...flag, anchorId: "api" } },
];

const design = [
  { id: "api", type: "rectangle", customData: { componentId: "app-server" } },
  { id: "api-label", type: "text", containerId: "api", text: "API?", originalText: "API?" },
  { id: "free", type: "text", text: "? is this needed", originalText: "? is this needed" },
];

describe("canvasQuestions", () => {
  it("gives the question of each \"?\" note on the canvas, in order, without the question mark in front", () => {
    const elements = [...design, ...note("m1", "What happens to reads when the cache is down?"), ...note("m2", "How do links expire?")];
    expect(canvasQuestions(elements)).toEqual(["What happens to reads when the cache is down?", "How do links expire?"]);
  });

  it("reads a label whose own flag was lost through its box, and a label with only its shown text", () => {
    const [box, label] = note("m1", "Where do far-away users read from?");
    const bare = { id: label.id, type: "text", containerId: box.id, text: "? Where do far-away\nusers read from?" };
    expect(canvasQuestions([box, bare])).toEqual(["Where do far-away users read from?"]);
  });

  it("leaves out deleted notes, the candidate's own text and empty labels, and gives a repeated question once", () => {
    const deletedBox = note("m1", "Gone?", { isDeleted: true });
    const deletedLabel = note("m2", "Also gone?").map((el) => (el.type === "text" ? { ...el, isDeleted: true } : el));
    const elements = [
      ...design,
      ...deletedBox,
      ...deletedLabel,
      ...note("m3", "   "),
      ...note("m4", "How do links expire?"),
      ...note("m5", "How do links expire?"),
    ];
    expect(canvasQuestions(elements)).toEqual(["How do links expire?"]);
  });

  it("is empty for a canvas without notes", () => {
    expect(canvasQuestions(design)).toEqual([]);
    expect(canvasQuestions([])).toEqual([]);
  });
});
