import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPolling } from "./poller";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A poll function whose calls resolve when the test says so. */
function controlledPoll() {
  const calls: { signal: AbortSignal; settle: (keepGoing: boolean) => void; fail: () => void }[] = [];
  const poll = vi.fn(
    (signal: AbortSignal) =>
      new Promise<boolean>((resolve, reject) => {
        calls.push({ signal, settle: resolve, fail: () => reject(new Error("offline")) });
      }),
  );
  return { poll, calls };
}

describe("startPolling", () => {
  it("polls at once, then every interval after each poll settles, until a poll says stop", async () => {
    const { poll, calls } = controlledPoll();
    startPolling({ intervalMs: 2000, poll, isHidden: () => false });
    expect(poll).toHaveBeenCalledTimes(1);

    // Never two at once: the next interval starts only when the poll is answered.
    await vi.advanceTimersByTimeAsync(5000);
    expect(poll).toHaveBeenCalledTimes(1);
    calls[0].settle(true);
    await vi.advanceTimersByTimeAsync(1999);
    expect(poll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(2);

    calls[1].settle(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it("keeps polling after a failed poll", async () => {
    const { poll, calls } = controlledPoll();
    startPolling({ intervalMs: 2000, poll, isHidden: () => false });
    calls[0].fail();
    await vi.advanceTimersByTimeAsync(2000);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it("stop() aborts the poll in flight and polls no more", async () => {
    const { poll, calls } = controlledPoll();
    const poller = startPolling({ intervalMs: 2000, poll, isHidden: () => false });
    poller.stop();
    expect(calls[0].signal.aborted).toBe(true);
    calls[0].settle(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("stop() cancels the next scheduled poll", async () => {
    const { poll, calls } = controlledPoll();
    const poller = startPolling({ intervalMs: 2000, poll, isHidden: () => false });
    calls[0].settle(true);
    await vi.advanceTimersByTimeAsync(1000);
    poller.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("waits while the page is hidden and polls at once when woken", async () => {
    const { poll, calls } = controlledPoll();
    let hidden = true;
    const poller = startPolling({ intervalMs: 2000, poll, isHidden: () => hidden });
    expect(poll).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poll).not.toHaveBeenCalled();

    hidden = false;
    poller.wake();
    expect(poll).toHaveBeenCalledTimes(1);

    // Hidden again when the next poll is due: it waits for the next wake.
    calls[0].settle(true);
    hidden = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poll).toHaveBeenCalledTimes(1);
    hidden = false;
    poller.wake();
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it("wake() does nothing while a poll is in flight or already scheduled", async () => {
    const { poll, calls } = controlledPoll();
    const poller = startPolling({ intervalMs: 2000, poll, isHidden: () => false });
    poller.wake();
    expect(poll).toHaveBeenCalledTimes(1);
    calls[0].settle(true);
    await vi.advanceTimersByTimeAsync(0);
    poller.wake();
    expect(poll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(poll).toHaveBeenCalledTimes(2);
  });
});
