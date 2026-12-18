import { describe, expect, it, vi } from "vitest";
import { createLatestSync, selfCheckProgress } from "./self-check";

describe("selfCheckProgress", () => {
  const keyPoints = [
    { id: "a", weight: 3 as const },
    { id: "b", weight: 3 as const },
    { id: "c", weight: 2 as const },
    { id: "d", weight: 1 as const },
  ];

  it("counts ticked essential (weight 3) points and all points", () => {
    expect(selfCheckProgress(keyPoints, { a: true, c: true, d: false })).toEqual({
      essential: { checked: 1, total: 2 },
      all: { checked: 2, total: 4 },
    });
  });

  it("ignores ticks for key points the question no longer has", () => {
    expect(selfCheckProgress(keyPoints, { gone: true, b: true })).toEqual({
      essential: { checked: 1, total: 2 },
      all: { checked: 1, total: 4 },
    });
  });
});

/** A save whose outcome the test decides, in call order. */
function controlledSave() {
  const calls: { value: string; resolve: (stored: string) => void; reject: (err: Error) => void }[] = [];
  const save = vi.fn(
    (value: string) =>
      new Promise<string>((resolve, reject) => {
        calls.push({ value, resolve, reject });
      }),
  );
  return { save, calls };
}

describe("createLatestSync", () => {
  it("saves a pushed value at once", () => {
    const { save } = controlledSave();
    const sync = createLatestSync({ initial: "0", save, onError: vi.fn() });
    sync.push("1");
    expect(save).toHaveBeenCalledExactlyOnceWith("1");
  });

  it("never overlaps saves and sends only the newest value once the running save is done", async () => {
    const { save, calls } = controlledSave();
    const sync = createLatestSync({ initial: "0", save, onError: vi.fn() });
    sync.push("1");
    sync.push("2");
    sync.push("3");
    expect(save).toHaveBeenCalledTimes(1);

    calls[0].resolve("1");
    await Promise.resolve();
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("3");
  });

  it("on failure reports the last stored value and drops unsent changes", async () => {
    const { save, calls } = controlledSave();
    const onError = vi.fn();
    const sync = createLatestSync({ initial: "0", save, onError });
    sync.push("1");
    calls[0].resolve("1");
    await vi.waitFor(() => expect(sync.stored).toBe("1"));

    sync.push("2");
    sync.push("3"); // waits behind "2"
    const err = new Error("offline");
    calls[1].reject(err);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledExactlyOnceWith("1", err));
    expect(save).toHaveBeenCalledTimes(2); // "3" is dropped with the failed change
  });

  it("keeps working after a failure", async () => {
    const { save, calls } = controlledSave();
    const onError = vi.fn();
    const sync = createLatestSync({ initial: "0", save, onError });
    sync.push("1");
    calls[0].reject(new Error("offline"));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());

    sync.push("2");
    expect(save).toHaveBeenLastCalledWith("2");
    calls[1].resolve("2");
    await vi.waitFor(() => expect(sync.stored).toBe("2"));
  });

  it("takes the stored value from the save's result", async () => {
    const { save, calls } = controlledSave();
    const sync = createLatestSync({ initial: "0", save, onError: vi.fn() });
    sync.push("1");
    calls[0].resolve("1 as stored");
    await vi.waitFor(() => expect(sync.stored).toBe("1 as stored"));
  });
});
