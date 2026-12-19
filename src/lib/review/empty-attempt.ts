import type { Attempt } from "@/lib/attempts/types";
import { designElements } from "@/lib/canvas/markers";
import { HOW_AM_I_DOING, type ChatMessage } from "@/lib/interview/types";

/**
 * Whether a scene draws anything: deleted elements stay in it but aren't drawn, and "?" notes from Find
 * gaps aren't part of the design.
 */
export function hasDrawnElements(elements: readonly unknown[] | undefined): boolean {
  return designElements(elements ?? []).length > 0;
}

/**
 * Whether the candidate typed a message to the interviewer: what they said is part of their answer. A
 * suggested clarifying question they picked, or "How am I doing?", is authored text, not their content.
 */
export function spokeInInterview(messages: readonly ChatMessage[]): boolean {
  return messages.some((m) => m.role === "candidate" && m.kind !== "clarification" && m.text.trim() !== HOW_AM_I_DOING);
}

/**
 * Nothing drawn (no element left on the canvas), every note blank and nothing typed to the interviewer:
 * an evaluation could only say so, and the attempt doesn't make its question solved (see `finishedEmpty`).
 */
export function isEmptyAttempt(
  elements: readonly unknown[] | undefined,
  notes: Attempt["notes"],
  interview: readonly ChatMessage[] = [],
): boolean {
  return !hasDrawnElements(elements) && Object.values(notes).every((note) => note.trim() === "") && !spokeInInterview(interview);
}
