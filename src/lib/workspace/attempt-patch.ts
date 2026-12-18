import type { AttemptPatch } from "@/lib/api/attempts-client";
import { NOTE_SECTIONS, type NoteSection } from "@/lib/attempts/types";

/** The attempt fields the workspace edits (the drawing is saved separately). */
export interface AttemptFields {
  notes: Record<NoteSection, string>;
  revealedClarifications: number[];
  elapsedSeconds: number;
}

const sameList = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/**
 * The fields of `next` that differ from `base` (what this tab last stored), or null when none do.
 * Notes go section by section and the server merges them, so a save never overwrites a section this
 * tab did not edit — another tab's newer text there survives.
 */
export function attemptPatch(base: AttemptFields, next: AttemptFields): AttemptPatch | null {
  const patch: AttemptPatch = {};
  const notes: Partial<Record<NoteSection, string>> = {};
  for (const section of NOTE_SECTIONS) {
    if (next.notes[section] !== base.notes[section]) notes[section] = next.notes[section];
  }
  if (Object.keys(notes).length > 0) patch.notes = notes;
  if (!sameList(next.revealedClarifications, base.revealedClarifications)) {
    patch.revealedClarifications = next.revealedClarifications;
  }
  if (next.elapsedSeconds !== base.elapsedSeconds) patch.elapsedSeconds = next.elapsedSeconds;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** `base` with a stored patch applied: the new baseline for the next diff. */
export function applyAttemptPatch(base: AttemptFields, patch: AttemptPatch): AttemptFields {
  return {
    notes: { ...base.notes, ...patch.notes },
    revealedClarifications: patch.revealedClarifications ?? base.revealedClarifications,
    elapsedSeconds: patch.elapsedSeconds ?? base.elapsedSeconds,
  };
}
