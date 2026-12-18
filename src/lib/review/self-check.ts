import type { KeyPoint } from "@/lib/content/schema";

/** Key points of weight 3 ("Essential"). */
const ESSENTIAL_WEIGHT = 3;

export interface SelfCheckProgress {
  essential: { checked: number; total: number };
  all: { checked: number; total: number };
}

/** Ticked key points, essential ones and all. Ticks for ids the question no longer has don't count. */
export function selfCheckProgress(
  keyPoints: readonly Pick<KeyPoint, "id" | "weight">[],
  checked: Readonly<Record<string, boolean>>,
): SelfCheckProgress {
  const essential = keyPoints.filter((kp) => kp.weight === ESSENTIAL_WEIGHT);
  const count = (points: readonly Pick<KeyPoint, "id">[]) => points.filter((kp) => checked[kp.id] === true).length;
  return {
    essential: { checked: count(essential), total: essential.length },
    all: { checked: count(keyPoints), total: keyPoints.length },
  };
}

export interface LatestSync<T> {
  /** Saves `value` (after the running save, if any; only the newest waiting value is sent). */
  push(value: T): void;
  /** The last value the server confirmed. */
  readonly stored: T;
}

/**
 * Saves whole values one at a time, newest wins: for an optimistic UI whose every change replaces
 * the stored value. When a save fails, the values waiting behind it are dropped (they include the
 * failed change) and `onError` gets the last stored value, for the UI to roll back to.
 */
export function createLatestSync<T>({
  initial,
  save,
  onError,
}: {
  initial: T;
  /** Stores a value; resolves with the value as stored. */
  save: (value: T) => Promise<T>;
  onError: (stored: T, error: unknown) => void;
}): LatestSync<T> {
  let stored = initial;
  let waiting: { value: T } | null = null;
  let saving = false;

  function next() {
    if (saving || !waiting) return;
    const { value } = waiting;
    waiting = null;
    saving = true;
    save(value).then(
      (result) => {
        stored = result;
        saving = false;
        next();
      },
      (error: unknown) => {
        saving = false;
        waiting = null;
        onError(stored, error);
      },
    );
  }

  return {
    push(value) {
      waiting = { value };
      next();
    },
    get stored() {
      return stored;
    },
  };
}
