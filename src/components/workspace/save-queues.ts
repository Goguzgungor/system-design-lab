import { useCallback, useSyncExternalStore } from "react";
import {
  ApiError,
  patchAttemptKeepalive,
  patchAttemptRequest,
  saveSceneRequest,
  sendSceneBeacon,
} from "@/lib/api/attempts-client";
import type { NoteSection, StoredScene } from "@/lib/attempts/types";
import { createSaveQueue, type SaveState } from "@/lib/workspace/save-queue";

/** Everything but the drawing, saved together through PATCH (notes merge section by section). */
export interface AttemptState {
  notes: Record<NoteSection, string>;
  revealedClarifications: number[];
  elapsedSeconds: number;
}

/**
 * One queue for the drawing, one for the rest. A 409 means the attempt was finished elsewhere: the
 * payload can never be saved, so it is dropped (no endless retries) and the listeners are told.
 */
export function createSaveQueues(slug: string, attemptId: string) {
  const finishedElsewhere = new Set<() => void>();
  const settle = (request: Promise<unknown>) =>
    request.then(
      () => undefined,
      (err: unknown) => {
        if (!(err instanceof ApiError && err.status === 409)) throw err;
        finishedElsewhere.forEach((listener) => listener());
      },
    );
  return {
    scene: createSaveQueue<StoredScene>({
      save: (scene) => settle(saveSceneRequest(slug, attemptId, scene)),
      beacon: (scene) => sendSceneBeacon(slug, attemptId, scene),
    }),
    attempt: createSaveQueue<AttemptState>({
      save: (state) => settle(patchAttemptRequest(slug, attemptId, state)),
      beacon: (state) => patchAttemptKeepalive(slug, attemptId, state),
    }),
    onFinishedElsewhere(listener: () => void): () => void {
      finishedElsewhere.add(listener);
      return () => {
        finishedElsewhere.delete(listener);
      };
    },
  };
}

export type SaveQueues = ReturnType<typeof createSaveQueues>;

/** Snapshot used to skip saving an attempt state identical to the last one pushed. */
export const attemptJson = (state: AttemptState) =>
  JSON.stringify([state.notes, state.revealedClarifications, state.elapsedSeconds]);

const STATE_RANK: Record<SaveState, number> = { idle: 0, pending: 1, saving: 2, error: 3 };

/** The worse of the two queues' states. */
export function useSaveState({ scene, attempt }: Pick<SaveQueues, "scene" | "attempt">): SaveState {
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
  const read = () => (STATE_RANK[scene.state] >= STATE_RANK[attempt.state] ? scene.state : attempt.state);
  return useSyncExternalStore(subscribe, read, () => "idle");
}
