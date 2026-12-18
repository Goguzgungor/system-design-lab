/**
 * A follow-up answer being typed, kept in the tab's sessionStorage so a reload doesn't lose it. Keyed by
 * the evaluation session too: a new evaluation asks different questions.
 */

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function followUpDraftKey(slug: string, attemptId: string, sessionId: string, index: number): string {
  return `sdl:follow-up-draft:${slug}/${attemptId}/${sessionId}/${index}`;
}

/** The stored draft, or "" (also when storage is unavailable or refuses). */
export function readFollowUpDraft(storage: DraftStorage | null, key: string): string {
  try {
    return storage?.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Stores the draft; blank text forgets it. Best effort: a full or disabled storage is ignored. */
export function writeFollowUpDraft(storage: DraftStorage | null, key: string, text: string): void {
  try {
    if (text.trim() === "") storage?.removeItem(key);
    else storage?.setItem(key, text);
  } catch {
    // Nothing to do: the answer is still in the page.
  }
}
