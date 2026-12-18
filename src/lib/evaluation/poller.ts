export interface Poller {
  /** Stops polling: aborts the poll in flight (its result is to be ignored) and schedules no more. */
  stop(): void;
  /** The page is visible again: polls now if polling was waiting for that. */
  wake(): void;
}

/**
 * Calls `poll` at once and then `intervalMs` after each call settles (never two at once), for as long
 * as it resolves to true. A failed call (say, the server restarting) is retried at the next interval.
 * While `isHidden()` it waits instead, until `wake()`.
 */
export function startPolling({
  intervalMs,
  poll,
  isHidden,
}: {
  intervalMs: number;
  poll: (signal: AbortSignal) => Promise<boolean>;
  isHidden: () => boolean;
}): Poller {
  let stopped = false;
  let waiting = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: AbortController | null = null;

  function run() {
    timer = undefined;
    if (stopped) return;
    if (isHidden()) {
      waiting = true;
      return;
    }
    const controller = new AbortController();
    inFlight = controller;
    poll(controller.signal).then(
      (keepGoing) => settle(controller, keepGoing),
      () => settle(controller, true),
    );
  }

  function settle(controller: AbortController, keepGoing: boolean) {
    if (inFlight === controller) inFlight = null;
    if (stopped || controller.signal.aborted || !keepGoing) return;
    timer = setTimeout(run, intervalMs);
  }

  run();

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      inFlight?.abort();
      inFlight = null;
    },
    wake() {
      if (stopped || !waiting) return;
      waiting = false;
      run();
    },
  };
}
