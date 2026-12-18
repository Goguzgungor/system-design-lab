/**
 * Autosave queue (framework-free). Changes are pushed as whole payloads; the latest one wins.
 *
 * - The first push starts a `delayMs` window; later pushes ride along, so even continuous editing
 *   is saved about once per window instead of never.
 * - Saves never overlap, so they reach the server in order.
 * - A failed save sets `state` to "error" and is retried after `retryDelayMs` (with the newest
 *   payload, if one arrived meanwhile), for as long as it keeps failing. A failure `isPermanent` calls
 *   final (the server rejected the payload) is not retried: the payload is dropped, the error stays
 *   until a later change saves.
 * - `flushWithBeacon` hands the unsaved payload to a synchronous sender (`navigator.sendBeacon`, a
 *   keepalive fetch) for a page that is being hidden or closed. The browser accepting it proves
 *   nothing about the server, so the payload stays pending: if the page lives on, the normal save
 *   confirms it. It is sent once per payload, unless a save fails afterwards (then the beacon may have
 *   been lost as well, and the next hide sends it again).
 */

export type SaveState = "idle" | "pending" | "saving" | "error";

export interface SaveError {
  message: string;
  /** False when the server rejected the payload: retrying would not help. */
  retrying: boolean;
}

export interface SaveQueueOptions<T> {
  /** Stores a payload; rejects on failure. */
  save: (payload: T) => Promise<void>;
  /** Queues a payload synchronously for a page going away; false when the browser refused it. */
  beacon: (payload: T) => boolean;
  /** Whether a save failure is final (e.g. a 4xx) rather than worth retrying (network, 5xx). */
  isPermanent?: (err: unknown) => boolean;
  delayMs?: number;
  retryDelayMs?: number;
}

/** From `flush`: the newest change was rejected for good (see `isPermanent`), so it isn't stored. */
export class SaveRejectedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SaveRejectedError";
  }
}

export interface SaveQueue<T> {
  push(payload: T): void;
  /**
   * Saves now; resolves once everything pushed so far is stored. Rejects when a save fails, and with a
   * `SaveRejectedError` while the newest change stays rejected.
   */
  flush(): Promise<void>;
  /**
   * For a page going away: hands the unsaved payload to the beacon. True when nothing needed sending or
   * the beacon took it; false when it refused (a normal save is started instead, which may not finish).
   */
  flushWithBeacon(): boolean;
  readonly state: SaveState;
  /** Why the last save failed, while `state` is "error". */
  readonly error: SaveError | null;
  /** The newest payload the server hasn't confirmed (pending, in flight or failing), if any. */
  readonly unsaved: T | null;
  /** Called when `state` or `error` changes. */
  subscribe(listener: (state: SaveState) => void): () => void;
}

interface Entry<T> {
  payload: T;
  /** Push order. */
  seq: number;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function createSaveQueue<T>({
  save,
  beacon,
  isPermanent = () => false,
  delayMs = 1000,
  retryDelayMs = 3000,
}: SaveQueueOptions<T>): SaveQueue<T> {
  let seq = 0;
  /** Newest push the server confirmed. */
  let storedSeq = 0;
  /** Newest push handed to a beacon, so repeated hide events send it once. */
  let beaconedSeq = 0;
  /** The failure behind `error`, for `flush` to report. */
  let failure: unknown = null;
  let pending: Entry<T> | null = null;
  let inFlight: { entry: Entry<T>; done: Promise<void> } | null = null;
  let error: SaveError | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<(state: SaveState) => void>();
  let lastKey = "idle";

  function currentState(): SaveState {
    if (error) return "error";
    if (inFlight) return "saving";
    if (pending) return "pending";
    return "idle";
  }

  function notify() {
    const state = currentState();
    const key = error ? `${state}|${error.retrying}|${error.message}` : state;
    if (key === lastKey) return;
    lastKey = key;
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
        // Reflected in `state`; a retry is scheduled if one makes sense.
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
        error = null;
        failure = null;
        if (pending) schedule(delayMs);
        notify();
      },
      (err: unknown) => {
        inFlight = null;
        const permanent = isPermanent(err);
        error = { message: messageOf(err), retrying: !permanent };
        failure = err;
        // The server couldn't be reached or refused: a beacon sent earlier may not have arrived either.
        beaconedSeq = 0;
        if (permanent) {
          // Dropped: sending it again gets the same answer. A newer change still gets its turn.
          if (pending) schedule(delayMs);
        } else {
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
        // A failure re-queues the payload (retried right away below) or drops it (checked at the end).
        await inFlight.done.catch(() => {});
        clearTimer();
        continue;
      }
      try {
        await saveNext();
      } catch (err) {
        // A rejected payload is dropped; a newer one may still be waiting.
        if (!isPermanent(err)) throw err;
      }
    }
    if (error && !error.retrying) throw new SaveRejectedError(error.message, { cause: failure });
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
      if (!entry || entry.seq <= storedSeq || entry.seq <= beaconedSeq) return true;
      if (beacon(entry.payload)) {
        beaconedSeq = entry.seq;
        return true;
      }
      flush().catch(() => {});
      return false;
    },

    get state() {
      return currentState();
    },

    get error() {
      return error;
    },

    get unsaved() {
      const entry = pending ?? inFlight?.entry;
      return entry && entry.seq > storedSeq ? entry.payload : null;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
