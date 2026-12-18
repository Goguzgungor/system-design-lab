import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSaveQueue, type SaveState } from "./save-queue";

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

  it("flushWithBeacon sends the pending payload synchronously through the beacon", async () => {
    const save = vi.fn<SaveFn>(async () => {});
    const beacon = vi.fn<BeaconFn>(() => true);
    const queue = createSaveQueue({ save, beacon });

    queue.push("a");
    queue.push("b");
    queue.flushWithBeacon();
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(beacon).toHaveBeenCalledWith("b");
    expect(queue.state).toBe("idle");

    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
  });

  it("flushWithBeacon does nothing when everything is saved", async () => {
    const beacon = vi.fn<BeaconFn>(() => true);
    const queue = createSaveQueue({ save: async () => {}, beacon });

    queue.flushWithBeacon();
    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    queue.flushWithBeacon();
    expect(beacon).not.toHaveBeenCalled();
  });

  it("flushWithBeacon falls back to a normal save when the beacon refuses the payload", async () => {
    const save = vi.fn<SaveFn>(async () => {});
    const queue = createSaveQueue({ save, beacon: () => false });

    queue.push("big");
    queue.flushWithBeacon();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledWith("big");
    expect(queue.state).toBe("idle");
  });

  it("flushWithBeacon re-sends a save still in flight, and its late failure does not resurrect it", async () => {
    const { save, calls } = controlledSave();
    const beacon = vi.fn<BeaconFn>(() => true);
    const queue = createSaveQueue({ save, beacon });

    queue.push("a");
    await vi.advanceTimersByTimeAsync(1000);
    queue.flushWithBeacon();
    expect(beacon).toHaveBeenCalledWith("a");

    calls[0].reject(new Error("aborted by unload"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(queue.state).toBe("idle");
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

  it("flush resolves at once when nothing is pending", async () => {
    const save = vi.fn<SaveFn>(async () => {});
    const queue = createSaveQueue({ save, beacon: () => true });
    await expect(queue.flush()).resolves.toBeUndefined();
    expect(save).not.toHaveBeenCalled();
  });

  it("uses the given delay", async () => {
    const save = vi.fn<SaveFn>(async () => {});
    const queue = createSaveQueue({ save, beacon: () => true, delayMs: 250 });
    queue.push("a");
    await vi.advanceTimersByTimeAsync(250);
    expect(save).toHaveBeenCalledWith("a");
  });
});
