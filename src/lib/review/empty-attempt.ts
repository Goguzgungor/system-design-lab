import type { Attempt } from "@/lib/attempts/types";

/** Whether a scene draws anything: deleted elements stay in it but aren't drawn. */
export function hasDrawnElements(elements: readonly unknown[] | undefined): boolean {
  return (elements ?? []).some(
    (e) => typeof e === "object" && e !== null && (e as { isDeleted?: unknown }).isDeleted !== true,
  );
}

/**
 * Nothing drawn (no element left on the canvas) and every note blank: an evaluation could only say
 * so, and the attempt doesn't make its question solved (see `finishedEmpty`).
 */
export function isEmptyAttempt(elements: readonly unknown[] | undefined, notes: Attempt["notes"]): boolean {
  return !hasDrawnElements(elements) && Object.values(notes).every((note) => note.trim() === "");
}
