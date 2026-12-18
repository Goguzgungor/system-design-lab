import type { AttemptPatch } from "@/lib/api/attempts-client";
import { NOTE_SECTIONS, type StoredScene } from "@/lib/attempts/types";

/**
 * What was still unsaved when the page went away, kept in sessionStorage (per tab, survives a reload).
 *
 * On a reload the browser asks for the new page while the beacon carrying the last changes is still on
 * its way, so the new page can be rendered from files that don't have them yet. The draft closes that
 * gap: the reloaded workspace applies it and saves it again. The attempt part is a patch (only what this
 * tab changed), so applying it never reverts what another tab saved in other sections.
 */
export interface UnsavedDraft {
  savedAt: number;
  scene: StoredScene | null;
  attempt: AttemptPatch | null;
}

/** A reload or a restored tab happens within this; an older draft is ignored. */
export const DRAFT_MAX_AGE_MS = 10 * 60_000;

type ReadStorage = Pick<Storage, "getItem">;
type WriteStorage = Pick<Storage, "setItem" | "removeItem">;

export const draftKey = (slug: string, attemptId: string) => `sdl:unsaved:${slug}/${attemptId}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isScene(value: unknown): value is StoredScene {
  return isRecord(value) && Array.isArray(value.elements) && isRecord(value.appState) && isRecord(value.files);
}

const SECTIONS: ReadonlySet<string> = new Set(NOTE_SECTIONS);

function isAttemptPatch(value: unknown): value is AttemptPatch {
  if (!isRecord(value)) return false;
  const { notes, revealedClarifications, elapsedSeconds } = value;
  return (
    (notes === undefined ||
      (isRecord(notes) &&
        Object.entries(notes).every(([section, text]) => SECTIONS.has(section) && typeof text === "string"))) &&
    (revealedClarifications === undefined ||
      (Array.isArray(revealedClarifications) && revealedClarifications.every(Number.isInteger))) &&
    (elapsedSeconds === undefined || (Number.isInteger(elapsedSeconds) && (elapsedSeconds as number) >= 0))
  );
}

/**
 * Stores the draft; if the drawing makes it too big (images), keeps the rest. False when nothing could
 * be stored (storage full or unavailable); then an older draft is removed too, so it can't come back
 * over what was saved since.
 */
export function saveDraft(storage: WriteStorage, key: string, draft: UnsavedDraft): boolean {
  const attempts = draft.scene && draft.attempt ? [draft, { ...draft, scene: null }] : [draft];
  for (const candidate of attempts) {
    try {
      storage.setItem(key, JSON.stringify(candidate));
      return true;
    } catch {
      // Quota exceeded or storage disabled: try the smaller draft, if any.
    }
  }
  clearDraft(storage, key);
  return false;
}

/** When the server last stored each part of the attempt (ISO times; null: the drawing never was). */
export interface ServerSavedAt {
  attemptSavedAt: string;
  sceneSavedAt: string | null;
}

/**
 * The parts of a draft that are newer than what the server has. A part the server stored again after the
 * draft was written (the draft's own beacon, the normal save confirming it after all, another tab) is
 * dropped: applying it would put older content over newer. Null when no part is left.
 */
export function withoutStaleParts(draft: UnsavedDraft, server: ServerSavedAt): UnsavedDraft | null {
  const savedSince = (iso: string | null) => iso !== null && Date.parse(iso) > draft.savedAt;
  const scene = savedSince(server.sceneSavedAt) ? null : draft.scene;
  const attempt = savedSince(server.attemptSavedAt) ? null : draft.attempt;
  return scene || attempt ? { ...draft, scene, attempt } : null;
}

/** The draft for `key`, if there is a recent, well-formed one. */
export function readDraft(storage: ReadStorage, key: string, now: number): UnsavedDraft | null {
  let value: unknown;
  try {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || typeof value.savedAt !== "number" || now - value.savedAt > DRAFT_MAX_AGE_MS) return null;
  const { scene, attempt } = value;
  if (scene !== null && !isScene(scene)) return null;
  if (attempt !== null && !isAttemptPatch(attempt)) return null;
  return { savedAt: value.savedAt, scene, attempt };
}

export function clearDraft(storage: WriteStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Storage unavailable: nothing was stored either.
  }
}
