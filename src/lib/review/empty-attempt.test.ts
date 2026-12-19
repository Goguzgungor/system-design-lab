import { describe, expect, it } from "vitest";
import { HOW_AM_I_DOING, type ChatMessage } from "@/lib/interview/types";
import { hasDrawnElements, isEmptyAttempt, spokeInInterview } from "./empty-attempt";

const blank = { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" };

describe("hasDrawnElements", () => {
  it("counts only elements that are not deleted", () => {
    expect(hasDrawnElements(undefined)).toBe(false);
    expect(hasDrawnElements([])).toBe(false);
    // The review shows "Nothing was drawn" for a scene of deleted elements, not a blank pane.
    expect(hasDrawnElements([{ id: "a", isDeleted: true }, { id: "b", isDeleted: true }])).toBe(false);
    expect(hasDrawnElements([{ id: "a", isDeleted: true }, { id: "b" }])).toBe(true);
  });

  it("does not count ? notes, which are not part of the design", () => {
    const notes = [
      { id: "m", type: "rectangle", customData: { sdlMarker: true } },
      { id: "m-text", type: "text", containerId: "m" },
    ];
    expect(hasDrawnElements(notes)).toBe(false);
    expect(isEmptyAttempt(notes, blank)).toBe(true);
    expect(hasDrawnElements([...notes, { id: "b", type: "rectangle" }])).toBe(true);
  });
});

describe("isEmptyAttempt", () => {
  it("is an attempt with nothing on the canvas and only blank notes", () => {
    expect(isEmptyAttempt([], blank)).toBe(true);
    expect(isEmptyAttempt(undefined, { ...blank, api: "  \n\t" })).toBe(true);
    // Deleted elements stay in the scene but aren't drawn.
    expect(isEmptyAttempt([{ id: "a", type: "rectangle", isDeleted: true }], blank)).toBe(true);
  });

  it("isn't empty once anything was drawn or written", () => {
    expect(isEmptyAttempt([{ id: "a", type: "freedraw" }], blank)).toBe(false);
    expect(isEmptyAttempt([], { ...blank, deepDives: "Shard by user id." })).toBe(false);
  });
});

describe("an attempt with an interview", () => {
  const at = "2026-12-19T10:00:00.000Z";
  const typed: ChatMessage = { id: "1", role: "candidate", text: "Writes go to a primary; reads to two replicas.", at };
  const picked: ChatMessage[] = [
    { id: "2", role: "candidate", text: "How much traffic?", at, kind: "clarification", clarification: 0 },
    { id: "3", role: "interviewer", text: "About 100M links a day.", at, kind: "clarification", clarification: 0 },
  ];
  const interviewerOnly: ChatMessage[] = [{ id: "4", role: "interviewer", text: "What are the requirements?", at, kind: "checkin" }];
  const howAmIDoing: ChatMessage = { id: "5", role: "candidate", text: HOW_AM_I_DOING, at };

  it("isn't empty once the candidate typed a message: what they said is their answer too", () => {
    expect(spokeInInterview([typed])).toBe(true);
    expect(isEmptyAttempt([], blank, [typed])).toBe(false);
    expect(isEmptyAttempt([], blank, [...picked, typed])).toBe(false);
  });

  it("is still empty with only authored text: suggested clarifying questions, “How am I doing?”, the interviewer's words", () => {
    for (const messages of [[], picked, interviewerOnly, [howAmIDoing]]) {
      expect(spokeInInterview(messages)).toBe(false);
      expect(isEmptyAttempt([], blank, messages)).toBe(true);
    }
  });
});
