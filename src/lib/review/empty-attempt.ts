import type { Attempt } from "@/lib/attempts/types";
import { designElements } from "@/lib/canvas/markers";

/**
 * Whether a scene draws anything: deleted elements stay in it but aren't drawn, and "?" notes from Find
 * gaps aren't part of the design.
 */
export function hasDrawnElements(elements: readonly unknown[] | undefined): boolean {
  return designElements(elements ?? []).length > 0;
}

/**
 * Nothing drawn (no element left on the canvas) and every note blank: an evaluation could only say
 * so, and the attempt doesn't make its question solved (see `finishedEmpty`).
 */
export function isEmptyAttempt(elements: readonly unknown[] | undefined, notes: Attempt["notes"]): boolean {
  return !hasDrawnElements(elements) && Object.values(notes).every((note) => note.trim() === "");
}
