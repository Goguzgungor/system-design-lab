import { useCallback, useSyncExternalStore } from "react";
import {
  ApiError,
  type AttemptPatch,
  patchAttemptKeepalive,
  patchAttemptRequest,
  saveSceneRequest,
  sendSceneBeacon,
} from "@/lib/api/attempts-client";
import type { StoredScene } from "@/lib/attempts/types";
import { applyAttemptPatch, attemptPatch, type AttemptFields } from "@/lib/workspace/attempt-patch";
import { createSaveQueue, type SaveError, type SaveState } from "@/lib/workspace/save-queue";

/** Statuses worth retrying although they are 4xx: the server is busy or slow, not refusing the data. */
const TRANSIENT_4XX = new Set([408, 425, 429]);

/** A save the server refused (validation, unknown attempt): sending the same payload again won't help. */
export function isPermanentFailure(err: unknown): boolean {
  return err instanceof ApiError && err.status >= 400 && err.status < 500 && !TRANSIENT_4XX.has(err.status);
}

/**
 * One queue for the drawing, one for the rest (notes, clarifications, elapsed time).
 *
 * A 409 means the attempt was finished elsewhere: the payload can never be saved, so it is dropped (no
 * retries) and the listeners are told. The attempt queue holds this tab's full state but sends only the
 * fields that differ from what this tab last stored, so a stale tab doesn't overwrite notes another tab
 * wrote since.
 *
 * `onSettled` is called whenever nothing is left unsaved (everything stored, or rejected for good). It is
 * wired here rather than subscribed from the page, so it also hears a save that completes after the page
 * was hidden or unmounted.
 */
export function createSaveQueues(
  slug: string,
  attemptId: string,
  initial: AttemptFields,
  { onSettled }: { onSettled?: () => void } = {},
) {
  const finishedElsewhere = new Set<() => void>();
  const settle = (request: Promise<unknown>) =>
    request.then(
      () => undefined,
      (err: unknown) => {
        if (!(err instanceof ApiError && err.status === 409)) throw err;
        finishedElsewhere.forEach((listener) => listener());
      },
    );
  /** What this tab last stored: the baseline patches are computed against. */
  let stored = initial;

  const scene = createSaveQueue<StoredScene>({
    save: (next) => settle(saveSceneRequest(slug, attemptId, next)),
    beacon: (next) => sendSceneBeacon(slug, attemptId, next),
    isPermanent: isPermanentFailure,
  });
  const attempt = createSaveQueue<AttemptFields>({
    save: async (state) => {
      const patch = attemptPatch(stored, state);
      if (!patch) return;
      await settle(patchAttemptRequest(slug, attemptId, patch));
      stored = applyAttemptPatch(stored, patch);
    },
    beacon: (state) => {
      const patch = attemptPatch(stored, state);
      return patch === null || patchAttemptKeepalive(slug, attemptId, patch);
    },
    isPermanent: isPermanentFailure,
  });

  /**
   * What the server hasn't confirmed: the drawing, and the attempt fields as a patch on what this tab
   * stored. Null when everything is saved.
   */
  function unsaved(): { scene: StoredScene | null; attempt: AttemptPatch | null } | null {
    const state = attempt.unsaved;
    const patch = state && attemptPatch(stored, state);
    return scene.unsaved || patch ? { scene: scene.unsaved, attempt: patch } : null;
  }

  if (onSettled) {
    const check = () => {
      if (!unsaved()) onSettled();
    };
    scene.subscribe(check);
    attempt.subscribe(check);
  }

  return {
    scene,
    attempt,
    unsaved,
    onFinishedElsewhere(listener: () => void): () => void {
      finishedElsewhere.add(listener);
      return () => {
        finishedElsewhere.delete(listener);
      };
    },
  };
}

export type SaveQueues = ReturnType<typeof createSaveQueues>;

/** Snapshot used to skip pushing an attempt state identical to the last one pushed. */
export const attemptJson = (state: AttemptFields) =>
  JSON.stringify([state.notes, state.revealedClarifications, state.elapsedSeconds]);

const STATE_RANK: Record<SaveState, number> = { idle: 0, pending: 1, saving: 2, error: 3 };

/** The worse of the two queues' states, and the error behind it. */
export function useSaveState({ scene, attempt }: Pick<SaveQueues, "scene" | "attempt">): {
  state: SaveState;
  error: SaveError | null;
} {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const offScene = scene.subscribe(onChange);
      const offAttempt = attempt.subscribe(onChange);
      return () => {
        offScene();
        offAttempt();
      };
    },
    [scene, attempt],
  );
  const state = useSyncExternalStore(
    subscribe,
    () => (STATE_RANK[scene.state] >= STATE_RANK[attempt.state] ? scene.state : attempt.state),
    () => "idle" as const,
  );
  const error = useSyncExternalStore(
    subscribe,
    () => scene.error ?? attempt.error,
    () => null,
  );
  return { state, error };
}
