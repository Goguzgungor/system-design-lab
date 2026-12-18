import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaveRejectedError, createSaveQueue, type SaveState } from "./save-queue";

type SaveFn = (payload: string) => Promise<void>;
type BeaconFn = (payload: string) => boolean;

/** A save whose result the test decides: call `resolve()` / `reject()` on the returned handle. */
function controlledSave() {
  const calls: { payload: string; resolve: () => void; reject: (err: Error) => void }[] = [];
  const save = vi.fn(
    (payload: string) =>
      new Promise<void>((resolve, reject) => {
        calls.push({ payload, resolve, reject });
      }),
  );
  return { save, calls };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createSaveQueue", () => {
  it("coalesces pushes within 1 s into one save with the latest payload", async () => {
    const save = vi.fn<SaveFn>(async () => {});
    const queue = createSaveQueue({ save, beacon: () => true });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(400);
    queue.push("b");
    await vi.advanceTimersByTimeAsync(500);
    queue.push("c");
    expect(save).not.toHaveBeenCalled();
    expect(queue.state).toBe("pending");

    await vi.advanceTimersByTimeAsync(100);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("c");
    expect(queue.state).toBe("idle");

    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("reports pending, saving and idle, and notifies subscribers of each change", async () => {
    const { save, calls } = controlledSave();
    const queue = createSaveQueue({ save, beacon: () => true });
    const seen: SaveState[] = [];
    const unsubscribe = queue.subscribe((state) => seen.push(state));

    expect(queue.state).toBe("idle");
    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(queue.state).toBe("saving");
    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.state).toBe("idle");
    expect(seen).toEqual(["pending", "saving", "idle"]);

    unsubscribe();
    queue.push("b");
    expect(seen).toEqual(["pending", "saving", "idle"]);
  });

  it("never runs two saves at once: a push during a save is saved after it, in order", async () => {
    const { save, calls } = controlledSave();
    const queue = createSaveQueue({ save, beacon: () => true });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    queue.push("b");
    await vi.advanceTimersByTimeAsync(3000);
    expect(save).toHaveBeenCalledTimes(1);

    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("b");
  });

  it("flushWithBeacon hands the newest payload to the beacon, but only a save confirms it", async () => {
    const save = vi.fn<SaveFn>(async () => {});
    const beacon = vi.fn<BeaconFn>(() => true);
    const queue = createSaveQueue({ save, beacon });

    queue.push("a");
    queue.push("b");
    queue.flushWithBeacon();
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(beacon).toHaveBeenCalledWith("b");
    // The browser accepting a beacon says nothing about the server storing it.
    expect(queue.state).toBe("pending");

    // The page lived on (a tab switch): the normal save confirms it.
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("b");
    expect(queue.state).toBe("idle");
  });

  it("flushWithBeacon sends each payload once (hide, pagehide and beforeunload all ask)", () => {
    const beacon = vi.fn<BeaconFn>(() => true);
    const queue = createSaveQueue({ save: async () => {}, beacon });

    queue.push("a");
    queue.flushWithBeacon();
    queue.flushWithBeacon();
    expect(beacon).toHaveBeenCalledTimes(1);
    queue.push("b");
    queue.flushWithBeacon();
    expect(beacon).toHaveBeenCalledTimes(2);
    expect(beacon).toHaveBeenLastCalledWith("b");
  });

  it("flushWithBeacon sends a payload again after a save failed (the first beacon may be lost too)", async () => {
    const save = vi.fn<SaveFn>(async () => {}).mockRejectedValueOnce(new Error("server down"));
    const beacon = vi.fn<BeaconFn>(() => true);
    const queue = createSaveQueue({ save, beacon });

    queue.push("a");
    queue.flushWithBeacon();
    queue.flushWithBeacon();
    expect(beacon).toHaveBeenCalledTimes(1);
    // The page lives on; the normal save fails, so the server may not have the beacon's copy either.
    await vi.advanceTimersByTimeAsync(1000);
    expect(queue.state).toBe("error");
    queue.flushWithBeacon();
    expect(beacon).toHaveBeenCalledTimes(2);
    expect(beacon).toHaveBeenLastCalledWith("a");
    queue.flushWithBeacon();
    expect(beacon).toHaveBeenCalledTimes(2);
  });

  it("flushWithBeacon does nothing when everything is saved", async () => {
    const beacon = vi.fn<BeaconFn>(() => true);
    const queue = createSaveQueue({ save: async () => {}, beacon });

    expect(queue.flushWithBeacon()).toBe(true);
    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(queue.flushWithBeacon()).toBe(true);
    expect(beacon).not.toHaveBeenCalled();
  });

  it("flushWithBeacon falls back to a normal save when the beacon refuses the payload, and says so", async () => {
    const save = vi.fn<SaveFn>(async () => {});
    const queue = createSaveQueue({ save, beacon: () => false });

    queue.push("big");
    // The page may be gone before that save completes (the workspace then asks before leaving).
    expect(queue.flushWithBeacon()).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledWith("big");
    expect(queue.state).toBe("idle");
  });

  it("flushWithBeacon re-sends a save in flight; if that save then fails, it is retried", async () => {
    const { save, calls } = controlledSave();
    const beacon = vi.fn<BeaconFn>(() => true);
    const queue = createSaveQueue({ save, beacon });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    queue.flushWithBeacon();
    expect(beacon).toHaveBeenCalledWith("a");

    calls[0].reject(new Error("aborted"));
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.state).toBe("error");
    await vi.advanceTimersByTimeAsync(3000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("a");
    calls[1].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.state).toBe("idle");
  });

  it("a beacon during an outage keeps the error and the retry", async () => {
    const save = vi.fn<SaveFn>(async () => {}).mockRejectedValueOnce(new Error("server down"));
    const beacon = vi.fn<BeaconFn>(() => true);
    const queue = createSaveQueue({ save, beacon });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(queue.state).toBe("error");
    queue.flushWithBeacon();
    expect(beacon).toHaveBeenCalledWith("a");
    expect(queue.state).toBe("error");
    expect(queue.error).toEqual({ message: "server down", retrying: true });

    await vi.advanceTimersByTimeAsync(3000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(queue.state).toBe("idle");
    expect(queue.error).toBeNull();
  });

  it("a failed save sets state to error, then retries after 3 s", async () => {
    const { save, calls } = controlledSave();
    const queue = createSaveQueue({ save, beacon: () => true });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    calls[0].reject(new Error("server down"));
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.state).toBe("error");

    await vi.advanceTimersByTimeAsync(2999);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("a");
    expect(queue.state).toBe("error");

    calls[1].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.state).toBe("idle");
  });

  it("retries with the newest payload when changes arrive after a failure", async () => {
    const { save, calls } = controlledSave();
    const queue = createSaveQueue({ save, beacon: () => true });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    calls[0].reject(new Error("server down"));
    await vi.advanceTimersByTimeAsync(500);
    queue.push("b");
    await vi.advanceTimersByTimeAsync(2500);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("b");
  });

  it("keeps retrying every 3 s while the save keeps failing", async () => {
    const save = vi.fn<SaveFn>(async () => {
      throw new Error("server down");
    });
    const queue = createSaveQueue({ save, beacon: () => true });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000 + 3000 + 3000);
    expect(save).toHaveBeenCalledTimes(3);
    expect(queue.state).toBe("error");
  });

  it("flush saves at once and resolves when the payload is stored", async () => {
    const save = vi.fn<SaveFn>(async () => {});
    const queue = createSaveQueue({ save, beacon: () => true });

    queue.push("a");
    await queue.flush();
    expect(save).toHaveBeenCalledWith("a");
    expect(queue.state).toBe("idle");

    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("flush waits for a save in flight, then saves what arrived meanwhile", async () => {
    const { save, calls } = controlledSave();
    const queue = createSaveQueue({ save, beacon: () => true });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    queue.push("b");
    const flushed = queue.flush();
    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("b");
    calls[1].resolve();
    await expect(flushed).resolves.toBeUndefined();
    expect(queue.state).toBe("idle");
  });

  it("flush rejects when the save fails, and the retry is still scheduled", async () => {
    const save = vi.fn<SaveFn>(async () => {}).mockRejectedValueOnce(new Error("server down"));
    const queue = createSaveQueue({ save, beacon: () => true });

    queue.push("a");
    await expect(queue.flush()).rejects.toThrow("server down");
    expect(queue.state).toBe("error");

    await vi.advanceTimersByTimeAsync(3000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(queue.state).toBe("idle");
  });

  it("flush rejects when the save in flight is rejected for good and nothing newer is waiting", async () => {
    const { save, calls } = controlledSave();
    const queue = createSaveQueue({ save, beacon: () => true, isPermanent: () => true });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    const flushed = queue.flush();
    calls[0].reject(new Error("Invalid input"));
    await expect(flushed).rejects.toBeInstanceOf(SaveRejectedError);
    await expect(flushed).rejects.toThrow("Invalid input");
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("flush keeps rejecting while the newest change stays rejected", async () => {
    const save = vi.fn<SaveFn>(async () => {}).mockRejectedValueOnce(new Error("Invalid input"));
    const queue = createSaveQueue({ save, beacon: () => true, isPermanent: () => true });

    queue.push("a");
    await expect(queue.flush()).rejects.toBeInstanceOf(SaveRejectedError);
    // Nothing is pending any more, but the change was never stored.
    await expect(queue.flush()).rejects.toThrow("Invalid input");
    expect(save).toHaveBeenCalledTimes(1);

    queue.push("b");
    await expect(queue.flush()).resolves.toBeUndefined();
    expect(save).toHaveBeenLastCalledWith("b");
  });

  it("flush resolves when a newer change saves after one in flight was rejected", async () => {
    const { save, calls } = controlledSave();
    const queue = createSaveQueue({ save, beacon: () => true, isPermanent: () => true });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    queue.push("b");
    const flushed = queue.flush();
    calls[0].reject(new Error("Invalid input"));
    await vi.advanceTimersByTimeAsync(0);
    calls[1].resolve();
    await expect(flushed).resolves.toBeUndefined();
    expect(calls.map((call) => call.payload)).toEqual(["a", "b"]);
  });

  it("flush resolves at once when nothing is pending", async () => {
    const save = vi.fn<SaveFn>(async () => {});
    const queue = createSaveQueue({ save, beacon: () => true });
    await expect(queue.flush()).resolves.toBeUndefined();
    expect(save).not.toHaveBeenCalled();
  });

  it("a permanent failure reports the message and stops retrying; the next change tries again", async () => {
    const save = vi.fn<SaveFn>(async () => {}).mockRejectedValueOnce(new Error("Note is too long"));
    const beacon = vi.fn<BeaconFn>(() => true);
    const queue = createSaveQueue({ save, beacon, isPermanent: () => true });
    const seen: SaveState[] = [];
    queue.subscribe((state) => seen.push(state));

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(queue.state).toBe("error");
    expect(queue.error).toEqual({ message: "Note is too long", retrying: false });

    await vi.advanceTimersByTimeAsync(30_000);
    expect(save).toHaveBeenCalledTimes(1);
    // The rejected payload is not re-sent on the way out either.
    queue.flushWithBeacon();
    expect(beacon).not.toHaveBeenCalled();
    expect(queue.state).toBe("error");

    queue.push("b");
    expect(queue.state).toBe("error");
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("b");
    expect(queue.state).toBe("idle");
    expect(queue.error).toBeNull();
    // "error" outranks "saving": the status keeps saying unsaved until a save succeeds.
    expect(seen).toEqual(["pending", "saving", "error", "idle"]);
  });

  it("a permanent failure does not drop a newer change pushed while it was in flight", async () => {
    const { save, calls } = controlledSave();
    const queue = createSaveQueue({ save, beacon: () => true, isPermanent: () => true });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    queue.push("b");
    calls[0].reject(new Error("bad request"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("b");
  });

  it("only failures the predicate calls permanent stop the retries", async () => {
    const save = vi
      .fn<SaveFn>(async () => {})
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("rejected"));
    const queue = createSaveQueue({
      save,
      beacon: () => true,
      isPermanent: (err) => (err as Error).message === "rejected",
    });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(queue.error).toEqual({ message: "offline", retrying: true });
    await vi.advanceTimersByTimeAsync(3000);
    expect(queue.error).toEqual({ message: "rejected", retrying: false });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("subscribers hear about a change of error even when the state stays error", async () => {
    const save = vi
      .fn<SaveFn>(async () => {})
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("rejected"));
    const queue = createSaveQueue({
      save,
      beacon: () => true,
      isPermanent: (err) => (err as Error).message === "rejected",
    });
    const listener = vi.fn();
    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    queue.subscribe(listener);
    await vi.advanceTimersByTimeAsync(3000);
    // Still "error", but no longer retrying.
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith("error");
    expect(queue.error?.retrying).toBe(false);
  });

  it("unsaved is the newest payload the server hasn't confirmed", async () => {
    const { save, calls } = controlledSave();
    const queue = createSaveQueue({ save, beacon: () => true });

    expect(queue.unsaved).toBeNull();
    queue.push("a");
    expect(queue.unsaved).toBe("a");
    await vi.advanceTimersByTimeAsync(1000);
    // In flight is not stored yet.
    expect(queue.unsaved).toBe("a");
    queue.push("b");
    expect(queue.unsaved).toBe("b");
    // A beacon is not a confirmation either.
    queue.flushWithBeacon();
    expect(queue.unsaved).toBe("b");
    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(1000);
    calls[1].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.unsaved).toBeNull();
  });

  it("uses the given delay", async () => {
    const save = vi.fn<SaveFn>(async () => {});
    const queue = createSaveQueue({ save, beacon: () => true, delayMs: 250 });
    queue.push("a");
    await vi.advanceTimersByTimeAsync(250);
    expect(save).toHaveBeenCalledWith("a");
  });
});
