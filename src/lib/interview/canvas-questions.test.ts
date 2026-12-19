import { describe, expect, it } from "vitest";
import { canvasQuestions } from "./canvas-questions";
import { shownQuestion } from "./shown-question";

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

  // Notes can be copied, pasted or edited; none of that may grow every prompt.
  it("gives at most 4, as Find gaps makes: the first ones (it puts the most important first)", () => {
    const elements = ["A?", "B?", "C?", "D?", "E?", "F?"].flatMap((q, i) => note(`m${i}`, `Question ${q}`));
    expect(canvasQuestions(elements)).toEqual(["Question A?", "Question B?", "Question C?", "Question D?"]);
  });

  it("cuts a long question at a word, to 160 characters at most, and marks the cut", () => {
    const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ") + "?";
    const [question] = canvasQuestions(note("m1", long));
    expect(question.length).toBeLessThanOrEqual(160);
    expect(question.endsWith("…")).toBe(true);
    const kept = question.slice(0, -1);
    expect(long.startsWith(kept)).toBe(true);
    // At a word: what comes next in the original is the space before the next word.
    expect(long[kept.length]).toBe(" ");
  });

  it("cuts exactly as the note shows it: after a sentence when one fits, as shownQuestion does", () => {
    const first = `${"Why does the cache hold".padEnd(95, " this")} stale links?`;
    const long = `${first} ${"And what about the second part ".repeat(5)}of it?`;
    expect(long.length).toBeGreaterThan(160);
    expect(canvasQuestions(note("m1", long))).toEqual([shownQuestion(long)]);
    expect(shownQuestion(long)).toBe(`${first} …`);
  });

  it("cuts a question without spaces where it must, and keeps one of exactly 160 characters whole", () => {
    const [cut] = canvasQuestions(note("m1", "x".repeat(400)));
    expect(cut).toHaveLength(160);
    expect(cut.endsWith("…")).toBe(true);
    const exact = `${"y".repeat(159)}?`;
    expect(canvasQuestions(note("m2", exact))).toEqual([exact]);
  });

  it("is empty for a canvas without notes", () => {
    expect(canvasQuestions(design)).toEqual([]);
    expect(canvasQuestions([])).toEqual([]);
  });
});
