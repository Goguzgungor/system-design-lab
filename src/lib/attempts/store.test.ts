import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFileAtomic } from "@/lib/fs/atomic";
import {
  AttemptFinishedError,
  attemptDir,
  createAttempt,
  deleteAttempt,
  finishAttempt,
  getAttempt,
  getProgress,
  getScene,
  isValidAttemptId,
  listAttempts,
  newAttemptId,
  saveScene,
  setEvaluationSummary,
  updateAttempt,
} from "./store";
import type { StoredScene } from "./types";

let dir: string;
const scene: StoredScene = { elements: [{ id: "a" }], appState: {}, files: {} };

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-store-"));
  process.env.DATA_DIR = dir;
});

afterEach(async () => {
  delete process.env.DATA_DIR;
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("ids", () => {
  it("formats ids from local time", () => {
    const id = newAttemptId(new Date(2026, 11, 18, 2, 3, 4));
    expect(id.startsWith("20261218-020304-")).toBe(true);
    expect(isValidAttemptId(id)).toBe(true);
  });

  it("rejects malformed ids", () => {
    for (const bad of ["", "../x", "20261218-020304-ABCD", "20261218-020304-abc", "x/20261218-020304-abcd"]) {
      expect(isValidAttemptId(bad)).toBe(false);
    }
  });
});

describe("attempts", () => {
  it("round-trips create and get", async () => {
    const a = await createAttempt("url-shortener");
    expect(a.status).toBe("in-progress");
    expect(await getAttempt("url-shortener", a.id)).toEqual(a);
  });

  it("returns null for a missing attempt", async () => {
    expect(await getAttempt("url-shortener", "20261218-020304-abcd")).toBeNull();
  });

  it("rejects unsafe slugs and ids before touching the filesystem", async () => {
    await expect(createAttempt("../evil")).rejects.toThrow();
    await expect(getAttempt("url-shortener", "../../x")).resolves.toBeNull();
    await expect(getAttempt("Bad_Slug", "20261218-020304-abcd")).resolves.toBeNull();
    expect(() => attemptDir("a", "../b")).toThrow();
    await expect(deleteAttempt("url-shortener", "../..")).rejects.toThrow();
  });

  it("duplicates notes and scene but resets state", async () => {
    const src = await createAttempt("url-shortener");
    await updateAttempt("url-shortener", src.id, {
      notes: { ...src.notes, api: "POST /urls" },
      elapsedSeconds: 99,
      selfCheck: { k: true },
    });
    await saveScene("url-shortener", src.id, scene);
    await finishAttempt("url-shortener", src.id, 120);
    await setEvaluationSummary("url-shortener", src.id, {
      status: "done",
      startedAt: "t",
      score: 7,
    });

    const copy = await createAttempt("url-shortener", { fromAttemptId: src.id });
    expect(copy.id).not.toBe(src.id);
    expect(copy.notes.api).toBe("POST /urls");
    expect(copy.status).toBe("in-progress");
    expect(copy.elapsedSeconds).toBe(0);
    expect(copy.selfCheck).toEqual({});
    expect(copy.evaluation).toBeUndefined();
    expect(copy.finishedAt).toBeUndefined();
    expect(await getScene("url-shortener", copy.id)).toEqual(scene);
  });

  it("throws when duplicating a missing attempt", async () => {
    await expect(
      createAttempt("url-shortener", { fromAttemptId: "20261218-020304-abcd" }),
    ).rejects.toThrow();
  });

  it("lists newest first, optionally by slug", async () => {
    const a = await createAttempt("one");
    await new Promise((r) => setTimeout(r, 5));
    const b = await createAttempt("two");
    const all = await listAttempts();
    expect(all.map((x) => x.id)).toEqual([b.id, a.id]);
    expect((await listAttempts("one")).map((x) => x.id)).toEqual([a.id]);
    expect(await listAttempts("none")).toEqual([]);
  });

  it("listAttempts skips corrupt attempt.json", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const good = await createAttempt("one");
    const bad = await createAttempt("one");
    await fs.writeFile(path.join(attemptDir("one", bad.id), "attempt.json"), "{");
    const list = await listAttempts();
    expect(list.map((x) => x.id)).toEqual([good.id]);
    expect(warn).toHaveBeenCalled();
  });

  it("listAttempts skips valid JSON with the wrong shape", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const good = await createAttempt("one");
    const bad = await createAttempt("one");
    await fs.writeFile(path.join(attemptDir("one", bad.id), "attempt.json"), "{}");
    expect((await listAttempts()).map((x) => x.id)).toEqual([good.id]);
    expect(warn).toHaveBeenCalled();
  });

  it("concurrent updates do not lose fields", async () => {
    const a = await createAttempt("one");
    await Promise.all([
      updateAttempt("one", a.id, { notes: { ...a.notes, api: "x" } }),
      updateAttempt("one", a.id, { selfCheck: { p: true } }),
      setEvaluationSummary("one", a.id, { status: "running", startedAt: "t" }),
    ]);
    const got = await getAttempt("one", a.id);
    expect(got?.notes.api).toBe("x");
    expect(got?.selfCheck).toEqual({ p: true });
    expect(got?.evaluation?.status).toBe("running");
  });

  it("finish racing a notes update ends finished", async () => {
    const a = await createAttempt("one");
    const results = await Promise.allSettled([
      updateAttempt("one", a.id, { notes: { ...a.notes, api: "x" } }),
      finishAttempt("one", a.id, 10),
      updateAttempt("one", a.id, { notes: { ...a.notes, api: "y" } }),
    ]);
    expect(results[1].status).toBe("fulfilled");
    expect((await getAttempt("one", a.id))?.status).toBe("finished");
  });

  it("updates notes, then locks notes and timer after finishing but not selfCheck", async () => {
    const a = await createAttempt("one");
    const u = await updateAttempt("one", a.id, { elapsedSeconds: 30, revealedClarifications: [1] });
    expect(u.elapsedSeconds).toBe(30);
    expect(u.revealedClarifications).toEqual([1]);

    const f = await finishAttempt("one", a.id, 60);
    expect(f.status).toBe("finished");
    expect(f.elapsedSeconds).toBe(60);
    expect(f.finishedAt).toBeDefined();

    await expect(updateAttempt("one", a.id, { notes: f.notes })).rejects.toBeInstanceOf(AttemptFinishedError);
    await expect(updateAttempt("one", a.id, { elapsedSeconds: 1 })).rejects.toBeInstanceOf(AttemptFinishedError);
    const s = await updateAttempt("one", a.id, { selfCheck: { p: true } });
    expect(s.selfCheck).toEqual({ p: true });
  });

  it("saveScene records when the scene was saved, without touching updatedAt", async () => {
    const a = await createAttempt("one");
    expect(a.sceneSavedAt).toBeUndefined();
    const before = new Date().toISOString();
    await saveScene("one", a.id, scene);
    const after = new Date().toISOString();
    const stored = await getAttempt("one", a.id);
    expect(stored?.sceneSavedAt).toBeDefined();
    expect(stored!.sceneSavedAt! >= before && stored!.sceneSavedAt! <= after).toBe(true);
    expect(stored?.updatedAt).toBe(a.updatedAt);
  });

  it("saveScene and a notes update racing keep both", async () => {
    const a = await createAttempt("one");
    await Promise.all([
      saveScene("one", a.id, scene),
      updateAttempt("one", a.id, { notes: { api: "POST /urls" } }),
    ]);
    const stored = await getAttempt("one", a.id);
    expect(stored?.notes.api).toBe("POST /urls");
    expect(stored?.sceneSavedAt).toBeDefined();
    expect(await getScene("one", a.id)).toEqual(scene);
  });

  it("saveScene on a finished attempt rejects", async () => {
    const a = await createAttempt("one");
    await saveScene("one", a.id, scene);
    await finishAttempt("one", a.id, 1);
    await expect(saveScene("one", a.id, scene)).rejects.toBeInstanceOf(AttemptFinishedError);
    expect(await getScene("one", a.id)).toEqual(scene);
  });

  it("returns null scene when none saved, and deletes attempts", async () => {
    const a = await createAttempt("one");
    expect(await getScene("one", a.id)).toBeNull();
    await deleteAttempt("one", a.id);
    expect(await getAttempt("one", a.id)).toBeNull();
  });

  it("reports progress per question", async () => {
    const a = await createAttempt("one");
    await finishAttempt("one", a.id, 5);
    await setEvaluationSummary("one", a.id, { status: "done", startedAt: "t", score: 8 });
    const b = await createAttempt("one");
    await createAttempt("two");
    const p = await getProgress();
    expect(p.one).toMatchObject({ status: "solved", attempts: 2, bestScore: 8 });
    expect(p.two).toMatchObject({ status: "in-progress", attempts: 1 });
    expect(p.two.bestScore).toBeUndefined();
    expect(p.one.lastActivity).toBeDefined();
    expect(b.id).toBeDefined();
  });
});

describe("writeFileAtomic", () => {
  it("writes the file and leaves no tmp files", async () => {
    const file = path.join(dir, "nested", "x.json");
    await writeFileAtomic(file, "hello");
    await writeFileAtomic(file, "world");
    expect(await fs.readFile(file, "utf8")).toBe("world");
    const names = await fs.readdir(path.dirname(file));
    expect(names.filter((n) => n.includes(".tmp-"))).toEqual([]);
  });

describe("updateAttempt notes merge", () => {
  it("keeps both sections from concurrent patches", async () => {
    const a = await createAttempt("url-shortener");
    await Promise.all([
      updateAttempt("url-shortener", a.id, { notes: { api: "A" } }),
      updateAttempt("url-shortener", a.id, { notes: { dataModel: "D", estimation: undefined } }),
    ]);
    const got = await getAttempt("url-shortener", a.id);
    expect(got?.notes.api).toBe("A");
    expect(got?.notes.dataModel).toBe("D");
    expect(got?.notes.estimation).toBe("");
  });
});

describe("withAttemptLock", () => {
  it("is shared by separate instances of the store module (route bundles, hot reloads)", async () => {
    const first = await import("./store");
    vi.resetModules();
    const second = await import("./store");
    expect(second).not.toBe(first);

    const order: string[] = [];
    const slow = first.withAttemptLock("url-shortener", "20260101-000000-abcd", async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      order.push("first");
    });
    const fast = second.withAttemptLock("url-shortener", "20260101-000000-abcd", async () => {
      order.push("second");
    });
    await Promise.all([slow, fast]);
    expect(order).toEqual(["first", "second"]);
  });
});

});
