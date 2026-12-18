import type { Attempt } from "@/lib/attempts/types";

/**
 * Nothing drawn (no element left on the canvas) and every note blank: an evaluation could only say
 * so, and the attempt doesn't make its question solved (see `finishedEmpty`).
 */
export function isEmptyAttempt(elements: readonly unknown[] | undefined, notes: Attempt["notes"]): boolean {
  const drawn = (elements ?? []).some(
    (e) => typeof e === "object" && e !== null && (e as { isDeleted?: unknown }).isDeleted !== true,
  );
  return !drawn && Object.values(notes).every((note) => note.trim() === "");
}
