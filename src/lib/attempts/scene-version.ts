/** Comparing drawing versions by their save times (`Attempt.sceneSavedAt`); shared by the server and the page. */

/**
 * Whether the drawing stored at `stored` is newer than `base`, the save time a tab last saw (null: it saw
 * no saved drawing). No stored time (never saved, or copied from an earlier attempt) is never newer.
 */
export function sceneSavedSince(stored: string | null | undefined, base: string | null): boolean {
  if (!stored) return false;
  if (base === null) return true;
  return Date.parse(stored) > Date.parse(base);
}

/** The save time for a new save: now, but always later than the previous one, so every save has its own. */
export function nextSceneSavedAt(previous: string | undefined, now: number): string {
  const after = previous ? Date.parse(previous) + 1 : Number.NEGATIVE_INFINITY;
  return new Date(Math.max(now, after)).toISOString();
}
