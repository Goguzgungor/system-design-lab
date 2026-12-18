import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  patchAttemptKeepalive,
  patchAttemptRequest,
  saveSceneRequest,
  sendSceneBeacon,
} from "@/lib/api/attempts-client";
import type { StoredScene } from "@/lib/attempts/types";
import type { AttemptFields } from "@/lib/workspace/attempt-patch";
import { createSaveQueues, isPermanentFailure } from "./save-queues";

vi.mock("@/lib/api/attempts-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/attempts-client")>()),
  saveSceneRequest: vi.fn(),
  sendSceneBeacon: vi.fn(),
  patchAttemptRequest: vi.fn(),
  patchAttemptKeepalive: vi.fn(),
}));

const initial: AttemptFields = {
  notes: { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" },
  revealedClarifications: [],
  elapsedSeconds: 10,
};
const scene: StoredScene = { elements: [{ id: "a" }], appState: {}, files: {} };

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(saveSceneRequest).mockResolvedValue(undefined);
  vi.mocked(patchAttemptRequest).mockResolvedValue({} as never);
  vi.mocked(sendSceneBeacon).mockReturnValue(true);
  vi.mocked(patchAttemptKeepalive).mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("isPermanentFailure", () => {
  it("is true for requests the server rejected, false for outages and throttling", () => {
    expect(isPermanentFailure(new ApiError("Invalid input", 400))).toBe(true);
    expect(isPermanentFailure(new ApiError("Attempt not found", 404))).toBe(true);
    expect(isPermanentFailure(new ApiError("Too Many Requests", 429))).toBe(false);
    expect(isPermanentFailure(new ApiError("Request Timeout", 408))).toBe(false);
    expect(isPermanentFailure(new ApiError("Internal Server Error", 500))).toBe(false);
    expect(isPermanentFailure(new TypeError("Failed to fetch"))).toBe(false);
  });
});

describe("createSaveQueues", () => {
  it("treats a 409 as finished elsewhere: tells listeners once, drops the payload, no retry", async () => {
    vi.mocked(saveSceneRequest).mockRejectedValue(new ApiError("Attempt is finished", 409));
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);
    const listener = vi.fn();
    queues.onFinishedElsewhere(listener);

    queues.scene.push(scene);
    await vi.advanceTimersByTimeAsync(1000);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(queues.scene.state).toBe("idle");

    await vi.advanceTimersByTimeAsync(10_000);
    expect(saveSceneRequest).toHaveBeenCalledTimes(1);
  });

  it("reports a 409 on the notes the same way, and stops telling an unsubscribed listener", async () => {
    vi.mocked(patchAttemptRequest).mockRejectedValue(new ApiError("Attempt is finished", 409));
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);
    const listener = vi.fn();
    const off = queues.onFinishedElsewhere(listener);

    queues.attempt.push({ ...initial, elapsedSeconds: 20 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(queues.attempt.state).toBe("idle");

    off();
    queues.attempt.push({ ...initial, elapsedSeconds: 30 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("shows a rejected save with the server's message and does not retry it", async () => {
    vi.mocked(patchAttemptRequest).mockRejectedValue(new ApiError("notes.api: Too big", 400));
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);

    queues.attempt.push({ ...initial, notes: { ...initial.notes, api: "x" } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.attempt.error).toEqual({ message: "notes.api: Too big", retrying: false });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(patchAttemptRequest).toHaveBeenCalledTimes(1);
  });

  it("retries a server error", async () => {
    vi.mocked(saveSceneRequest).mockRejectedValueOnce(new ApiError("Internal Server Error", 500));
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);

    queues.scene.push(scene);
    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.scene.error).toEqual({ message: "Internal Server Error", retrying: true });
    await vi.advanceTimersByTimeAsync(3000);
    expect(saveSceneRequest).toHaveBeenCalledTimes(2);
    expect(queues.scene.state).toBe("idle");
  });

  it("sends only the attempt fields this tab changed since its last save", async () => {
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);
    const edited = { ...initial, notes: { ...initial.notes, api: "POST /links" } };

    queues.attempt.push(edited);
    await vi.advanceTimersByTimeAsync(1000);
    expect(patchAttemptRequest).toHaveBeenLastCalledWith("url-shortener", "20261218-043415-e9vr", {
      notes: { api: "POST /links" },
    });

    queues.attempt.push({ ...edited, elapsedSeconds: 25 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(patchAttemptRequest).toHaveBeenLastCalledWith("url-shortener", "20261218-043415-e9vr", {
      elapsedSeconds: 25,
    });
  });

  it("keeps the unsaved fields in the next patch after a failure", async () => {
    vi.mocked(patchAttemptRequest).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);

    queues.attempt.push({ ...initial, notes: { ...initial.notes, api: "A" } });
    await vi.advanceTimersByTimeAsync(1000);
    queues.attempt.push({ ...initial, notes: { ...initial.notes, api: "A" }, elapsedSeconds: 40 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(patchAttemptRequest).toHaveBeenLastCalledWith("url-shortener", "20261218-043415-e9vr", {
      notes: { api: "A" },
      elapsedSeconds: 40,
    });
  });

  it("does not send a request when nothing differs from what was stored", async () => {
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);
    queues.attempt.push({ ...initial });
    await vi.advanceTimersByTimeAsync(1000);
    expect(patchAttemptRequest).not.toHaveBeenCalled();
    expect(queues.attempt.state).toBe("idle");
  });

  it("hands the same changed-fields patch to the keepalive request on the way out", () => {
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);
    queues.attempt.push({ ...initial, revealedClarifications: [0] });
    queues.attempt.flushWithBeacon();
    expect(patchAttemptKeepalive).toHaveBeenCalledWith("url-shortener", "20261218-043415-e9vr", {
      revealedClarifications: [0],
    });
  });

  it("lists what the server hasn't confirmed, as a patch on what this tab stored", async () => {
    vi.mocked(saveSceneRequest).mockRejectedValue(new TypeError("Failed to fetch"));
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);
    expect(queues.unsaved()).toBeNull();

    queues.attempt.push({ ...initial, notes: { ...initial.notes, api: "GET /:code" } });
    await vi.advanceTimersByTimeAsync(1000);
    queues.attempt.push({ ...initial, notes: { ...initial.notes, api: "GET /:code", requirements: "R1" } });
    queues.scene.push(scene);
    // The first patch is stored; the second (and the drawing, still failing) are not.
    expect(queues.unsaved()).toEqual({ scene, attempt: { notes: { requirements: "R1" } } });

    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.unsaved()).toEqual({ scene, attempt: null });
  });

  it("reports when nothing is left unsaved, also after every listener in the page is gone", async () => {
    vi.mocked(saveSceneRequest).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const onSettled = vi.fn();
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial, { onSettled });

    queues.scene.push(scene);
    queues.attempt.push({ ...initial, notes: { ...initial.notes, api: "GET /:code" } });
    await vi.advanceTimersByTimeAsync(1000);
    // The notes are stored but the drawing failed: something is still unsaved.
    expect(onSettled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(queues.unsaved()).toBeNull();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });
});
