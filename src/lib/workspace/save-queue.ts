/**
 * Autosave queue (framework-free). Changes are pushed as whole payloads; the latest one wins.
 *
 * - The first push starts a `delayMs` window; later pushes ride along, so even continuous editing
 *   is saved about once per window instead of never.
 * - Saves never overlap, so they reach the server in order.
 * - A failed save sets `state` to "error" and is retried after `retryDelayMs` (with the newest
 *   payload, if one arrived meanwhile); every failure schedules one more retry.
 * - `flushWithBeacon` hands the unsaved payload to a synchronous sender (`navigator.sendBeacon`,
 *   a keepalive fetch) for a page that is being hidden or closed.
 */

export type SaveState = "idle" | "pending" | "saving" | "error";

export interface SaveQueueOptions<T> {
  /** Stores a payload; rejects on failure. */
  save: (payload: T) => Promise<void>;
  /** Queues a payload synchronously for a page going away; false when the browser refused it. */
  beacon: (payload: T) => boolean;
  delayMs?: number;
  retryDelayMs?: number;
}

export interface SaveQueue<T> {
  push(payload: T): void;
  /** Saves now; resolves once everything pushed so far is stored, rejects when a save fails. */
  flush(): Promise<void>;
  flushWithBeacon(): void;
  readonly state: SaveState;
  subscribe(listener: (state: SaveState) => void): () => void;
}

interface Entry<T> {
  payload: T;
  /** Push order; a payload is never stored over a newer one. */
  seq: number;
}

export function createSaveQueue<T>({
  save,
  beacon,
  delayMs = 1000,
  retryDelayMs = 3000,
}: SaveQueueOptions<T>): SaveQueue<T> {
  let seq = 0;
  /** Newest push that is stored, or was handed to the beacon. */
  let storedSeq = 0;
  let pending: Entry<T> | null = null;
  let inFlight: { entry: Entry<T>; done: Promise<void> } | null = null;
  let failed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<(state: SaveState) => void>();
  let lastState: SaveState = "idle";

  function currentState(): SaveState {
    if (failed) return "error";
    if (inFlight) return "saving";
    if (pending) return "pending";
    return "idle";
  }

  function notify() {
    const state = currentState();
    if (state === lastState) return;
    lastState = state;
    for (const listener of listeners) listener(state);
  }

  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function schedule(ms: number) {
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      saveNext().catch(() => {
        // Reflected in `state`; the retry is already scheduled.
      });
    }, ms);
  }

  /** Saves the pending payload (if no save is running); rejects when that save fails. */
  function saveNext(): Promise<void> {
    if (inFlight) return inFlight.done;
    if (!pending) return Promise.resolve();
    clearTimer();
    const entry = pending;
    pending = null;
    const done = save(entry.payload).then(
      () => {
        inFlight = null;
        storedSeq = Math.max(storedSeq, entry.seq);
        failed = false;
        if (pending) schedule(delayMs);
        notify();
      },
      (err: unknown) => {
        inFlight = null;
        // Superseded (a newer payload is stored or beaconed): nothing to retry.
        if (entry.seq > storedSeq) {
          failed = true;
          if (!pending) pending = entry;
          schedule(retryDelayMs);
        }
        notify();
        throw err;
      },
    );
    inFlight = { entry, done };
    notify();
    return done;
  }

  async function flush(): Promise<void> {
    clearTimer();
    while (inFlight || pending) {
      if (inFlight) {
        await inFlight.done.catch(() => {});
        clearTimer();
        continue;
      }
      await saveNext();
    }
  }

  return {
    push(payload) {
      pending = { payload, seq: ++seq };
      if (!inFlight) schedule(delayMs);
      notify();
    },

    flush,

    flushWithBeacon() {
      // A save still in flight may be cut off by the unload, so it is re-sent too.
      const entry = pending ?? inFlight?.entry;
      if (!entry || entry.seq <= storedSeq) return;
      if (beacon(entry.payload)) {
        clearTimer();
        pending = null;
        storedSeq = entry.seq;
        failed = false;
      } else {
        flush().catch(() => {});
      }
      notify();
    },

    get state() {
      return currentState();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
