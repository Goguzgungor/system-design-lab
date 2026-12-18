import { useCallback, useSyncExternalStore } from "react";
import {
  ApiError,
  type AttemptPatch,
  getAttemptRequest,
  isSceneChanged,
  patchAttemptKeepalive,
  patchAttemptRequest,
  saveSceneRequest,
  sendSceneBeacon,
} from "@/lib/api/attempts-client";
import { sceneSavedSince } from "@/lib/attempts/scene-version";
import type { StoredScene } from "@/lib/attempts/types";
import { applyAttemptPatch, attemptPatch, type AttemptFields } from "@/lib/workspace/attempt-patch";
import { createSaveQueue, type SaveError, type SaveState } from "@/lib/workspace/save-queue";

/** Statuses worth retrying although they are 4xx: the server is busy or slow, not refusing the data. */
const TRANSIENT_4XX = new Set([408, 425, 429]);

/** The server's `code` for a data file it can't read (a 500 that retrying won't fix). */
const CORRUPT_FILE = "corrupt-file";

/**
 * A save the server refused (validation, unknown attempt) or can't store (its file is corrupt): sending
 * the same payload again won't help.
 */
export function isPermanentFailure(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.code === CORRUPT_FILE) return true;
  return err.status >= 400 && err.status < 500 && !TRANSIENT_4XX.has(err.status);
}

const newTabId = () => crypto.randomUUID();

/**
 * One queue for the drawing, one for the rest (notes, clarifications, elapsed time).
 *
 * A 409 means the attempt was finished elsewhere: the payload can never be saved, so it is dropped (no
 * retries) and the listeners are told. The attempt queue holds this tab's full state but sends only the
 * fields that differ from what this tab last stored, so a stale tab doesn't overwrite notes another tab
 * wrote since.
 *
 * The drawing is saved whole, so each save says what it is based on: the `sceneSavedAt` of the page load,
 * then the one each confirmed save returns, plus this tab's id. When another tab saved a newer drawing
 * the server answers 409 "scene-changed"; from then on this tab's drawing is out of date for good: it is
 * no longer sent (no saves, no beacons), kept as unsaved (it goes into the tab's draft), and the conflict
 * listeners are told. `checkForChanges` finds the same out without a save (on showing the tab again).
 *
 * `onSettled` is called whenever nothing is left unsaved (everything stored, or rejected for good). It is
 * wired here rather than subscribed from the page, so it also hears a save that completes after the page
 * was hidden or unmounted.
 */
export function createSaveQueues(
  slug: string,
  attemptId: string,
  initial: AttemptFields,
  {
    sceneSavedAt = null,
    tabId: initialTabId,
    onSettled,
  }: {
    /** The page's `sceneSavedAt` (null: no drawing saved yet). */
    sceneSavedAt?: string | null;
    tabId?: string;
    onSettled?: () => void;
  } = {},
) {
  const finishedElsewhere = new Set<() => void>();
  const conflictListeners = new Set<() => void>();
  /** Rethrows a save's error unless it says the attempt was finished elsewhere (then tells the listeners). */
  const unlessFinished = (err: unknown) => {
    if (!(err instanceof ApiError && err.status === 409)) throw err;
    finishedElsewhere.forEach((listener) => listener());
  };
  /** What this tab last stored: the baseline patches are computed against. */
  let stored = initial;
  let tabId = initialTabId ?? newTabId();
  /** The drawing version this tab's next save is based on. */
  let sceneBase = sceneSavedAt;
  /** Set once another tab saved a newer drawing; then the drawing below is all this tab keeps of its own. */
  let conflict = false;
  let conflictScene: StoredScene | null = null;

  function enterConflict() {
    if (conflict) return;
    conflict = true;
    conflictListeners.forEach((listener) => listener());
  }

  const scene = createSaveQueue<StoredScene>({
    save: async (next) => {
      if (conflict) {
        conflictScene = next;
        return;
      }
      try {
        sceneBase = await saveSceneRequest(slug, attemptId, next, { baseSceneSavedAt: sceneBase, tabId });
      } catch (err) {
        if (!isSceneChanged(err)) return unlessFinished(err);
        conflictScene = next;
        enterConflict();
      }
    },
    // Nothing to send once out of date; the drawing stays in the draft.
    beacon: (next) => conflict || sendSceneBeacon(slug, attemptId, next, { baseSceneSavedAt: sceneBase, tabId }),
    isPermanent: isPermanentFailure,
  });
  const attempt = createSaveQueue<AttemptFields>({
    save: async (state) => {
      const patch = attemptPatch(stored, state);
      if (!patch) return;
      await patchAttemptRequest(slug, attemptId, patch).catch(unlessFinished);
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
    const drawing = scene.unsaved ?? conflictScene;
    return drawing || patch ? { scene: drawing, attempt: patch } : null;
  }

  if (onSettled) {
    const check = () => {
      if (!unsaved()) onSettled();
    };
    scene.subscribe(check);
    attempt.subscribe(check);
  }

  /**
   * Asks the server whether the attempt changed elsewhere: finished (the finished listeners are told), or
   * a newer drawing saved by another tab while nothing of this tab's is waiting to be saved (a conflict;
   * with something waiting, that save finds out itself). Rejects when the server can't be reached.
   */
  async function checkForChanges(): Promise<void> {
    if (conflict) return;
    const current = await getAttemptRequest(slug, attemptId);
    if (current.status === "finished") {
      finishedElsewhere.forEach((listener) => listener());
      return;
    }
    if (scene.unsaved || conflict) return;
    if (sceneSavedSince(current.sceneSavedAt, sceneBase) && current.sceneSavedBy !== tabId) enterConflict();
  }

  return {
    scene,
    attempt,
    unsaved,
    checkForChanges,
    /** Whether another tab saved a newer drawing: this tab's drawing is no longer saved. */
    get sceneConflict() {
      return conflict;
    },
    /** What a draft of this tab's drawing is based on, to tell on reload whether it is still current. */
    sceneOrigin(): { sceneBase: string | null; tabId: string } {
      return { sceneBase, tabId };
    },
    /**
     * Saves as `previousTabId` from now on: the tab a restored draft was written by (before a reload), so
     * the drawing that tab's beacon stored isn't taken for another tab's.
     */
    continueAs(previousTabId: string) {
      tabId = previousTabId;
    },
    onSceneConflict(listener: () => void): () => void {
      conflictListeners.add(listener);
      return () => {
        conflictListeners.delete(listener);
      };
    },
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

/** Whether another tab saved a newer drawing (see `createSaveQueues`); false on the server. */
export function useSceneConflict(queues: Pick<SaveQueues, "onSceneConflict" | "sceneConflict">): boolean {
  return useSyncExternalStore(
    queues.onSceneConflict,
    () => queues.sceneConflict,
    () => false,
  );
}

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
