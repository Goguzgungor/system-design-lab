import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  getAttemptRequest,
  patchAttemptKeepalive,
  patchAttemptRequest,
  saveSceneRequest,
  sendSceneBeacon,
} from "@/lib/api/attempts-client";
import type { Attempt, StoredScene } from "@/lib/attempts/types";
import type { AttemptFields } from "@/lib/workspace/attempt-patch";
import { createSaveQueues, isPermanentFailure, saveStatusOf } from "./save-queues";

vi.mock("@/lib/api/attempts-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/attempts-client")>()),
  saveSceneRequest: vi.fn(),
  sendSceneBeacon: vi.fn(),
  patchAttemptRequest: vi.fn(),
  patchAttemptKeepalive: vi.fn(),
  getAttemptRequest: vi.fn(),
}));

const SAVED_AT = "2026-12-18T10:00:00.000Z";
const LATER = "2026-12-18T10:05:00.000Z";
const sceneChanged = () => new ApiError("scene-changed", 409);
const serverAttempt = (fields: Partial<Attempt>) => ({ status: "in-progress", ...fields }) as Attempt;

const initial: AttemptFields = {
  notes: { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" },
  revealedClarifications: [],
  elapsedSeconds: 10,
};
const scene: StoredScene = { elements: [{ id: "a" }], appState: {}, files: {} };

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(saveSceneRequest).mockResolvedValue(LATER);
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

  it("is true for a data file the server can't read: retrying gets the same answer", () => {
    expect(isPermanentFailure(new ApiError("Corrupt data file data/x/attempt.json", 500, "corrupt-file"))).toBe(true);
  });
});

describe("createSaveQueues: a drawing changed in another tab", () => {
  const queuesFor = (options: Parameters<typeof createSaveQueues>[3] = {}) =>
    createSaveQueues("url-shortener", "20261218-043415-e9vr", initial, {
      sceneSavedAt: SAVED_AT,
      tabId: "tab-a",
      ...options,
    });

  it("sends the drawing with what it is based on, then bases the next save on the time the server returns", async () => {
    const queues = queuesFor();
    queues.scene.push(scene);
    await vi.advanceTimersByTimeAsync(1000);
    expect(saveSceneRequest).toHaveBeenLastCalledWith("url-shortener", "20261218-043415-e9vr", scene, {
      baseSceneSavedAt: SAVED_AT,
      tabId: "tab-a",
    });

    queues.scene.push({ ...scene, appState: { scrollX: 5 } });
    queues.scene.flushWithBeacon();
    expect(sendSceneBeacon).toHaveBeenLastCalledWith(
      "url-shortener",
      "20261218-043415-e9vr",
      { ...scene, appState: { scrollX: 5 } },
      { baseSceneSavedAt: LATER, tabId: "tab-a" },
    );
  });

  it("stops saving the drawing on a scene-changed 409: tells listeners once, keeps it unsaved, sends nothing more", async () => {
    vi.mocked(saveSceneRequest).mockRejectedValue(sceneChanged());
    const queues = queuesFor();
    const listener = vi.fn();
    const finished = vi.fn();
    queues.onSceneConflict(listener);
    queues.onFinishedElsewhere(finished);

    queues.scene.push(scene);
    await vi.advanceTimersByTimeAsync(1000);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(finished).not.toHaveBeenCalled();
    // The page opened without a drawing, so this one holds edits a reload would lose.
    expect(queues.sceneConflict).toBe("unsaved-changes");
    expect(queues.unsaved()).toEqual({ scene, attempt: null });

    const panned = { ...scene, appState: { scrollX: 99 } };
    queues.scene.push(panned);
    queues.scene.flushWithBeacon();
    await vi.advanceTimersByTimeAsync(10_000);
    await queues.scene.flush();
    expect(saveSceneRequest).toHaveBeenCalledTimes(1);
    expect(sendSceneBeacon).not.toHaveBeenCalled();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(queues.unsaved()).toEqual({ scene: panned, attempt: null });
  });

  it("keeps saving the notes after a drawing conflict", async () => {
    vi.mocked(saveSceneRequest).mockRejectedValue(sceneChanged());
    const queues = queuesFor();
    queues.scene.push(scene);
    await vi.advanceTimersByTimeAsync(1000);

    queues.attempt.push({ ...initial, notes: { ...initial.notes, api: "GET /feed" } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(patchAttemptRequest).toHaveBeenCalledWith("url-shortener", "20261218-043415-e9vr", {
      notes: { api: "GET /feed" },
    });
  });

  it("on a check, a newer drawing from another tab is a conflict when nothing is unsaved here", async () => {
    vi.mocked(getAttemptRequest).mockResolvedValue(serverAttempt({ sceneSavedAt: LATER, sceneSavedBy: "tab-b" }));
    const queues = queuesFor();
    const listener = vi.fn();
    queues.onSceneConflict(listener);
    await queues.checkForChanges();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(queues.sceneConflict).toBe("unchanged");
    // No drawing of this tab's to keep.
    expect(queues.unsaved()).toBeNull();
    expect(queues.conflictDrawing()).toBeNull();
  });

  it("has nothing to lose when the conflicted drawing differs from the one this tab saved only in the view", async () => {
    const queues = queuesFor();
    queues.scene.push(scene);
    await vi.advanceTimersByTimeAsync(1000);
    vi.mocked(saveSceneRequest).mockRejectedValue(sceneChanged());

    // Panning (and Excalidraw bumping versions) is no edit.
    queues.scene.push({ elements: [{ id: "a", version: 5 }], appState: { scrollX: 300 }, files: {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.sceneConflict).toBe("unchanged");
  });

  it("compares with the drawing the page opened with until this tab saves one", async () => {
    vi.mocked(saveSceneRequest).mockRejectedValue(sceneChanged());
    const opened = queuesFor({ scene });
    opened.scene.push({ ...scene, appState: { scrollX: 300 } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(opened.sceneConflict).toBe("unchanged");

    const edited = queuesFor({ scene });
    edited.scene.push({ ...scene, elements: [{ id: "a" }, { id: "b" }] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(edited.sceneConflict).toBe("unsaved-changes");
  });

  it("tells listeners again when the conflicted drawing gains edits, and hands that drawing out", async () => {
    vi.mocked(saveSceneRequest).mockRejectedValue(sceneChanged());
    const queues = queuesFor({ scene });
    const listener = vi.fn();
    queues.onSceneConflict(listener);
    queues.scene.push({ ...scene, appState: { scrollX: 300 } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(listener).toHaveBeenCalledTimes(1);

    const edited = { ...scene, elements: [{ id: "a" }, { id: "b" }] };
    queues.scene.push(edited);
    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.sceneConflict).toBe("unsaved-changes");
    expect(listener).toHaveBeenCalledTimes(2);
    expect(queues.conflictDrawing()).toEqual(edited);
  });

  it("drops the conflicted drawing for good once discarded: nothing unsaved, nothing to lose", async () => {
    vi.mocked(saveSceneRequest).mockRejectedValue(sceneChanged());
    const queues = queuesFor();
    queues.scene.push(scene);
    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.sceneConflict).toBe("unsaved-changes");

    queues.discardConflict();
    expect(queues.sceneConflict).toBe("unchanged");
    expect(queues.unsaved()).toBeNull();
    queues.scene.push({ ...scene, elements: [{ id: "a" }, { id: "b" }] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.sceneConflict).toBe("unchanged");
    expect(queues.conflictDrawing()).toBeNull();
  });

  it("on a check, ignores this tab's own newer drawing, an unchanged one, and one this tab is about to save", async () => {
    const queues = queuesFor();
    vi.mocked(getAttemptRequest).mockResolvedValue(serverAttempt({ sceneSavedAt: LATER, sceneSavedBy: "tab-a" }));
    await queues.checkForChanges();
    vi.mocked(getAttemptRequest).mockResolvedValue(serverAttempt({ sceneSavedAt: SAVED_AT, sceneSavedBy: "tab-b" }));
    await queues.checkForChanges();
    queues.scene.push(scene);
    vi.mocked(getAttemptRequest).mockResolvedValue(serverAttempt({ sceneSavedAt: LATER, sceneSavedBy: "tab-b" }));
    await queues.checkForChanges();
    expect(queues.sceneConflict).toBe("none");
  });

  it("on a check, reports an attempt finished elsewhere", async () => {
    vi.mocked(getAttemptRequest).mockResolvedValue(serverAttempt({ status: "finished" }));
    const queues = queuesFor();
    const finished = vi.fn();
    queues.onFinishedElsewhere(finished);
    await queues.checkForChanges();
    expect(finished).toHaveBeenCalledTimes(1);
    expect(queues.sceneConflict).toBe("none");
  });

  it("keeps its own id once it has sent a drawing under it", async () => {
    const saved = queuesFor();
    saved.scene.push(scene);
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved.continueAs("tab-before-reload")).toBe(false);
    expect(saved.sceneOrigin().tabId).toBe("tab-a");

    const beaconed = queuesFor();
    beaconed.scene.push(scene);
    beaconed.scene.flushWithBeacon();
    expect(beaconed.continueAs("tab-before-reload")).toBe(false);
    expect(beaconed.sceneOrigin().tabId).toBe("tab-a");
  });

  it("saves as the tab a restored draft came from, so that tab's beacon isn't taken for another tab", async () => {
    const queues = queuesFor();
    expect(queues.continueAs("tab-before-reload")).toBe(true);
    expect(queues.sceneOrigin()).toEqual({ sceneBase: SAVED_AT, tabId: "tab-before-reload" });
    queues.scene.push(scene);
    await vi.advanceTimersByTimeAsync(1000);
    expect(saveSceneRequest).toHaveBeenLastCalledWith("url-shortener", "20261218-043415-e9vr", scene, {
      baseSceneSavedAt: SAVED_AT,
      tabId: "tab-before-reload",
    });
    expect(queues.sceneOrigin()).toEqual({ sceneBase: LATER, tabId: "tab-before-reload" });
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

  it("is still saving while a change waits, is sent or is retried, not once it is stored or refused", async () => {
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);
    expect(queues.stillSaving).toBe(false);
    queues.attempt.push({ ...initial, elapsedSeconds: 20 });
    expect(queues.stillSaving).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.stillSaving).toBe(false);

    vi.mocked(saveSceneRequest).mockRejectedValue(new TypeError("Failed to fetch"));
    queues.scene.push(scene);
    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.scene.error?.retrying).toBe(true);
    expect(queues.stillSaving).toBe(true);

    vi.mocked(saveSceneRequest).mockRejectedValue(new ApiError("Invalid input", 400));
    await vi.advanceTimersByTimeAsync(5000);
    expect(queues.scene.error?.retrying).toBe(false);
    expect(queues.stillSaving).toBe(false);
  });

  it("is still saving while a change made after a refused save waits for its turn", async () => {
    vi.mocked(patchAttemptRequest).mockRejectedValueOnce(new ApiError("notes.api: Too big", 400));
    const queues = createSaveQueues("url-shortener", "20261218-043415-e9vr", initial);
    queues.attempt.push({ ...initial, notes: { ...initial.notes, api: "x".repeat(10) } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.attempt.error?.retrying).toBe(false);

    queues.attempt.push({ ...initial, notes: { ...initial.notes, api: "x" } });
    expect(queues.attempt.state).toBe("error");
    expect(queues.stillSaving).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(queues.attempt.state).toBe("idle");
    expect(queues.stillSaving).toBe(false);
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

describe("saveStatusOf", () => {
  const idle = { state: "idle", error: null } as const;
  const panned = { state: "pending", error: null } as const;
  const offline = { state: "error", error: { message: "Failed to fetch", retrying: true } } as const;

  it("shows the worse of the two queues, and the error behind it", () => {
    expect(saveStatusOf(panned, idle)).toEqual({ state: "pending", error: null });
    expect(saveStatusOf(offline, { state: "saving", error: null })).toEqual(offline);
    expect(saveStatusOf(idle, offline)).toEqual(offline);
  });

  it("shows only the notes' queue while the drawing isn't saved (changed in another tab)", () => {
    expect(saveStatusOf(panned, idle, false)).toEqual({ state: "idle", error: null });
    expect(saveStatusOf(offline, { state: "saving", error: null }, false)).toEqual({ state: "saving", error: null });
  });
});
