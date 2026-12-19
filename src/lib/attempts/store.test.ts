import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFileAtomic } from "@/lib/fs/atomic";
import { restoreSafeEnv } from "@/test/safe-env";
import {
  AttemptFinishedError,
  CorruptFileError,
  SceneChangedError,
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
  restoreSafeEnv();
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

  it("duplicates notes, scene and the revealed clarifying questions but resets state", async () => {
    const src = await createAttempt("url-shortener");
    await updateAttempt("url-shortener", src.id, {
      notes: { ...src.notes, api: "POST /urls" },
      revealedClarifications: [0, 3],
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
    // The grader counts the questions asked: an iteration keeps them rather than starting at 0 asked.
    expect(copy.revealedClarifications).toEqual([0, 3]);
    expect(copy.status).toBe("in-progress");
    expect(copy.elapsedSeconds).toBe(0);
    expect(copy.selfCheck).toEqual({});
    expect(copy.evaluation).toBeUndefined();
    expect(copy.finishedAt).toBeUndefined();
    expect(await getScene("url-shortener", copy.id)).toEqual(scene);
  });

  it("starts a new interview when duplicating: neither the conversation nor what the interviewer last read is copied", async () => {
    const src = await createAttempt("url-shortener");
    await saveScene("url-shortener", src.id, scene);
    const srcDir = attemptDir("url-shortener", src.id);
    await writeFileAtomic(path.join(srcDir, "interview.json"), JSON.stringify({ messages: [] }));
    await writeFileAtomic(
      path.join(srcDir, "interview-seen.json"),
      JSON.stringify({ messageId: "m1", work: { notes: {}, diagram: "" } }),
    );

    const copy = await createAttempt("url-shortener", { fromAttemptId: src.id });
    const files = await fs.readdir(attemptDir("url-shortener", copy.id));
    expect(files).not.toContain("interview.json");
    expect(files).not.toContain("interview-seen.json");
    expect(files.sort()).toEqual(["attempt.json", "scene.excalidraw"]);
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

  it("saveScene returns the new save time, later than the previous one even within a millisecond", async () => {
    const a = await createAttempt("one");
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-18T10:00:00.000Z"));
    const first = await saveScene("one", a.id, scene);
    const second = await saveScene("one", a.id, scene);
    expect(first).toBe("2026-12-18T10:00:00.000Z");
    expect(second).toBe("2026-12-18T10:00:00.001Z");
    expect((await getAttempt("one", a.id))?.sceneSavedAt).toBe(second);
  });

  describe("saveScene from a tab that may be out of date", () => {
    const newer: StoredScene = { elements: [{ id: "a" }, { id: "b" }], appState: {}, files: {} };

    it("rejects a save based on an older drawing than the one another tab stored since", async () => {
      const a = await createAttempt("one");
      const base = await saveScene("one", a.id, scene, { baseSceneSavedAt: null, tabId: "tab-a" });
      await saveScene("one", a.id, newer, { baseSceneSavedAt: base, tabId: "tab-b" });

      await expect(
        saveScene("one", a.id, { ...scene, appState: { scrollX: 40 } }, { baseSceneSavedAt: base, tabId: "tab-a" }),
      ).rejects.toBeInstanceOf(SceneChangedError);
      expect(await getScene("one", a.id)).toEqual(newer);
    });

    it("rejects a tab that opened before any drawing was saved once another tab saved one", async () => {
      const a = await createAttempt("one");
      await saveScene("one", a.id, newer, { baseSceneSavedAt: null, tabId: "tab-b" });
      await expect(saveScene("one", a.id, scene, { baseSceneSavedAt: null, tabId: "tab-a" })).rejects.toBeInstanceOf(
        SceneChangedError,
      );
    });

    it("accepts a save based on the stored drawing, and records which tab saved it", async () => {
      const a = await createAttempt("one");
      const base = await saveScene("one", a.id, scene, { baseSceneSavedAt: null, tabId: "tab-a" });
      const next = await saveScene("one", a.id, newer, { baseSceneSavedAt: base, tabId: "tab-b" });
      expect(await getScene("one", a.id)).toEqual(newer);
      expect(await getAttempt("one", a.id)).toMatchObject({ sceneSavedAt: next, sceneSavedBy: "tab-b" });
    });

    it("accepts a save when the newer drawing came from the same tab (its beacon, say)", async () => {
      const a = await createAttempt("one");
      const base = await saveScene("one", a.id, scene, { baseSceneSavedAt: null, tabId: "tab-a" });
      // The beacon's answer never reaches the page, so the next save still carries the old base.
      await saveScene("one", a.id, newer, { baseSceneSavedAt: base, tabId: "tab-a" });
      await saveScene("one", a.id, scene, { baseSceneSavedAt: base, tabId: "tab-a" });
      expect(await getScene("one", a.id)).toEqual(scene);
    });

    it("accepts a save without a base (an older page), as before", async () => {
      const a = await createAttempt("one");
      await saveScene("one", a.id, newer, { baseSceneSavedAt: null, tabId: "tab-b" });
      await saveScene("one", a.id, scene);
      expect(await getScene("one", a.id)).toEqual(scene);
      expect((await getAttempt("one", a.id))?.sceneSavedBy).toBeUndefined();
    });
  });

  it("finishing records whether the attempt was empty: nothing drawn and no notes", async () => {
    const empty = await createAttempt("one");
    expect((await finishAttempt("one", empty.id, 0)).finishedEmpty).toBe(true);

    const blankScene = await createAttempt("one");
    await saveScene("one", blankScene.id, { elements: [], appState: { scrollX: 10 }, files: {} });
    await updateAttempt("one", blankScene.id, { notes: { api: "  \n " } });
    expect((await finishAttempt("one", blankScene.id, 0)).finishedEmpty).toBe(true);

    const drawn = await createAttempt("one");
    await saveScene("one", drawn.id, scene);
    expect((await finishAttempt("one", drawn.id, 0)).finishedEmpty).toBe(false);

    const deleted = await createAttempt("one");
    await saveScene("one", deleted.id, { elements: [{ id: "x", isDeleted: true }], appState: {}, files: {} });
    expect((await finishAttempt("one", deleted.id, 0)).finishedEmpty).toBe(true);

    // "?" notes from Find gaps are not part of the design.
    const onlyNotes = await createAttempt("one");
    const marker = { id: "m", type: "rectangle", customData: { sdlMarker: true } };
    await saveScene("one", onlyNotes.id, { elements: [marker], appState: {}, files: {} });
    expect((await finishAttempt("one", onlyNotes.id, 0)).finishedEmpty).toBe(true);

    const noted = await createAttempt("one");
    await updateAttempt("one", noted.id, { notes: { deepDives: "Hot keys" } });
    expect((await finishAttempt("one", noted.id, 0)).finishedEmpty).toBe(false);
    expect((await getAttempt("one", noted.id))?.finishedEmpty).toBe(false);
  });

  describe("an attempt whose design was described in the interview", () => {
    const at = "2026-12-19T10:00:00.000Z";
    const writeInterview = (id: string, body: string) => fs.writeFile(path.join(attemptDir("one", id), "interview.json"), body);

    it("isn't empty once the candidate typed a message to the interviewer", async () => {
      const said = await createAttempt("one");
      await writeInterview(
        said.id,
        JSON.stringify({
          messages: [
            { id: "1", role: "candidate", text: "I'd put a cache in front of the database.", at },
            { id: "2", role: "interviewer", text: "Why there?", at },
          ],
        }),
      );
      expect((await finishAttempt("one", said.id, 0)).finishedEmpty).toBe(false);
    });

    it("is still empty with only suggested clarifying questions, “How am I doing?” or the interviewer's words", async () => {
      const picked = await createAttempt("one");
      await writeInterview(
        picked.id,
        JSON.stringify({
          messages: [
            { id: "1", role: "candidate", text: "How much traffic?", at, kind: "clarification", clarification: 0 },
            { id: "2", role: "interviewer", text: "About 100M links a day.", at, kind: "clarification", clarification: 0 },
            { id: "3", role: "interviewer", text: "What are the requirements?", at, kind: "checkin" },
            { id: "4", role: "candidate", text: "How am I doing so far? What should I focus on next?", at },
            { id: "5", role: "interviewer", text: "Start with the requirements.", at },
          ],
        }),
      );
      expect((await finishAttempt("one", picked.id, 0)).finishedEmpty).toBe(true);
    });

    it("counts an unreadable interview as said (it can't be told), as an unreadable drawing counts as drawn", async () => {
      const unreadable = await createAttempt("one");
      await writeInterview(unreadable.id, "{ not json");
      expect((await finishAttempt("one", unreadable.id, 0)).finishedEmpty).toBe(false);
    });
  });

  it("getAttempt reports valid JSON with the wrong shape as a corrupt file", async () => {
    const a = await createAttempt("one");
    await fs.writeFile(path.join(attemptDir("one", a.id), "attempt.json"), "{}");
    await expect(getAttempt("one", a.id)).rejects.toBeInstanceOf(CorruptFileError);
  });

  it("deleting the last attempt of a question removes its folder; others keep it", async () => {
    const a = await createAttempt("one");
    const b = await createAttempt("one");
    await deleteAttempt("one", a.id);
    expect(await fs.readdir(path.join(dir, "attempts", "one"))).toEqual([b.id]);
    await deleteAttempt("one", b.id);
    expect(await fs.readdir(path.join(dir, "attempts"))).toEqual([]);
  });

  it("removing the emptied question folder doesn't break an attempt being created there at the same time", async () => {
    const last = await createAttempt("one");
    const questionDir = path.join(dir, "attempts", "one");
    const realMkdir = fs.mkdir.bind(fs);
    let madeQuestionDir!: () => void;
    const questionDirMade = new Promise<void>((resolve) => (madeQuestionDir = resolve));
    let resume!: () => void;
    const resumed = new Promise<void>((resolve) => (resume = resolve));
    // `mkdir -p` makes the question folder, then (a moment later) the attempt's folder inside it.
    vi.spyOn(fs, "mkdir").mockImplementation(async (target, options) => {
      if (String(target).startsWith(questionDir + path.sep) && String(target) !== attemptDir("one", last.id)) {
        await realMkdir(path.dirname(String(target)), { recursive: true });
        madeQuestionDir();
        await resumed;
        await realMkdir(String(target));
        return undefined;
      }
      return realMkdir(target, options);
    });

    const creating = createAttempt("one");
    await questionDirMade;
    const deleting = deleteAttempt("one", last.id);
    // Give the delete time to reach the question folder while the new attempt's folder isn't made yet.
    await new Promise((resolve) => setTimeout(resolve, 30));
    resume();
    const [created] = await Promise.all([creating, deleting]);

    expect(await getAttempt("one", created.id)).toMatchObject({ id: created.id });
    expect(await fs.readdir(questionDir)).toEqual([created.id]);
  });

  it("returns null scene when none saved, and deletes attempts", async () => {
    const a = await createAttempt("one");
    expect(await getScene("one", a.id)).toBeNull();
    await deleteAttempt("one", a.id);
    expect(await getAttempt("one", a.id)).toBeNull();
  });

  it("reports progress per question", async () => {
    const a = await createAttempt("one");
    await updateAttempt("one", a.id, { notes: { requirements: "Shorten URLs" } });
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
