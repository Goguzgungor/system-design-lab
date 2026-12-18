import type { EvaluatorStatus } from "./types";

/** A ready CLI stays ready: check it again after a minute. */
export const AVAILABLE_TTL_MS = 60_000;
/** A missing or broken one is checked again after 2 s: "Check again" after an install sees it. */
export const UNAVAILABLE_TTL_MS = 2_000;

/**
 * Remembers `claude --version` results per binary, so showing a page does not start a CLI each time.
 * Concurrent requests share one check.
 */
export function createStatusCache(check: (bin: string) => Promise<EvaluatorStatus>, now: () => number = Date.now) {
  const entries = new Map<string, { status: Promise<EvaluatorStatus>; expiresAt: number }>();
  return {
    get(bin: string): Promise<EvaluatorStatus> {
      const hit = entries.get(bin);
      if (hit && now() < hit.expiresAt) return hit.status;
      const entry = { status: check(bin), expiresAt: Number.POSITIVE_INFINITY };
      entries.set(bin, entry);
      entry.status.then(
        (s) => {
          entry.expiresAt = now() + (s.available ? AVAILABLE_TTL_MS : UNAVAILABLE_TTL_MS);
        },
        () => {
          // Not remembered: the next request checks again (the caller sees the rejection).
          if (entries.get(bin) === entry) entries.delete(bin);
        },
      );
      return entry.status;
    },
    clear(): void {
      entries.clear();
    },
  };
}
