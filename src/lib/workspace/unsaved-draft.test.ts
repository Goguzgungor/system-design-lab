import { describe, expect, it } from "vitest";
import type { StoredScene } from "@/lib/attempts/types";
import {
  DRAFT_MAX_AGE_MS,
  clearDraft,
  draftKey,
  readDraft,
  saveDraft,
  type UnsavedDraft,
  withoutStaleParts,
} from "./unsaved-draft";

/** In-memory Storage; `quota` (characters) makes setItem throw like a full browser storage. */
function fakeStorage(quota = Infinity) {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem(key: string, value: string) {
      if (value.length > quota) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      items.set(key, value);
    },
    removeItem: (key: string) => void items.delete(key),
  };
}

const key = draftKey("url-shortener", "20261218-100657-dlmu");
const scene: StoredScene = { elements: [{ id: "a", type: "rectangle" }], appState: { gridSize: 20 }, files: {} };
const attempt = { notes: { requirements: "typed just now" }, elapsedSeconds: 321 };

describe("unsaved drafts", () => {
  it("round-trips what was unsaved when the page went away", () => {
    const storage = fakeStorage();
    const draft: UnsavedDraft = { savedAt: 1_000, scene, attempt };
    expect(saveDraft(storage, key, draft)).toBe(true);
    expect(readDraft(storage, key, 2_000)).toEqual(draft);
  });

  it("is per attempt", () => {
    const storage = fakeStorage();
    saveDraft(storage, key, { savedAt: 1_000, scene, attempt: null });
    expect(readDraft(storage, draftKey("url-shortener", "20261218-000000-zzzz"), 2_000)).toBeNull();
  });

  it("ignores a draft older than a week, and keeps a younger one (the staleness guard prevents reverts)", () => {
    const storage = fakeStorage();
    saveDraft(storage, key, { savedAt: 1_000, scene, attempt });
    expect(DRAFT_MAX_AGE_MS).toBe(7 * 24 * 60 * 60_000);
    expect(readDraft(storage, key, 1_000 + 6 * 24 * 60 * 60_000)).not.toBeNull();
    expect(readDraft(storage, key, 1_000 + DRAFT_MAX_AGE_MS + 1)).toBeNull();
  });

  it("keeps what the drawing was based on and which tab wrote it", () => {
    const storage = fakeStorage();
    const draft: UnsavedDraft = { savedAt: 1_000, scene, attempt: null, sceneBase: null, tabId: "tab-a" };
    saveDraft(storage, key, draft);
    expect(readDraft(storage, key, 2_000)).toEqual(draft);
    saveDraft(storage, key, { ...draft, sceneBase: "2026-12-18T10:00:00.000Z" });
    expect(readDraft(storage, key, 2_000)?.sceneBase).toBe("2026-12-18T10:00:00.000Z");
    storage.setItem(key, JSON.stringify({ ...draft, sceneBase: 5 }));
    expect(readDraft(storage, key, 2_000)).toBeNull();
    storage.setItem(key, JSON.stringify({ ...draft, tabId: 5 }));
    expect(readDraft(storage, key, 2_000)).toBeNull();
  });

  it("ignores anything that isn't a draft", () => {
    const storage = fakeStorage();
    storage.setItem(key, "{not json");
    expect(readDraft(storage, key, 2_000)).toBeNull();
    storage.setItem(key, JSON.stringify({ savedAt: 1_000, scene: { elements: "nope" }, attempt: null }));
    expect(readDraft(storage, key, 2_000)).toBeNull();
    storage.setItem(key, JSON.stringify({ savedAt: 1_000, scene: null, attempt: { notes: { other: "x" } } }));
    expect(readDraft(storage, key, 2_000)).toBeNull();
    storage.setItem(key, JSON.stringify({ savedAt: 1_000, scene: null, attempt: { elapsedSeconds: -1 } }));
    expect(readDraft(storage, key, 2_000)).toBeNull();
  });

  it("keeps at least the notes when the drawing doesn't fit in storage", () => {
    const big: StoredScene = { ...scene, files: { f: { dataURL: "x".repeat(5_000) } } };
    const storage = fakeStorage(2_000);
    expect(saveDraft(storage, key, { savedAt: 1_000, scene: big, attempt })).toBe(true);
    expect(readDraft(storage, key, 2_000)).toEqual({ savedAt: 1_000, scene: null, attempt });
  });

  it("clears", () => {
    const storage = fakeStorage();
    saveDraft(storage, key, { savedAt: 1_000, scene, attempt });
    clearDraft(storage, key);
    expect(readDraft(storage, key, 2_000)).toBeNull();
  });

  it("removes the previous draft when the new one can't be stored at all", () => {
    const storage = fakeStorage(2_000);
    saveDraft(storage, key, { savedAt: 1_000, scene, attempt });
    const huge = { notes: { requirements: "x".repeat(5_000) } };
    expect(saveDraft(storage, key, { savedAt: 2_000, scene: null, attempt: huge })).toBe(false);
    expect(readDraft(storage, key, 3_000)).toBeNull();
  });
});

describe("withoutStaleParts", () => {
  const draft: UnsavedDraft = { savedAt: Date.parse("2026-12-18T10:00:00.000Z"), scene, attempt };

  it("keeps a draft the server has nothing newer than", () => {
    expect(
      withoutStaleParts(draft, { attemptSavedAt: "2026-12-18T09:59:59.000Z", sceneSavedAt: "2026-12-18T09:59:58.000Z" }),
    ).toEqual(draft);
    expect(withoutStaleParts(draft, { attemptSavedAt: "2026-12-18T09:59:59.000Z", sceneSavedAt: null })).toEqual(draft);
  });

  it("drops each part the server saved again after the draft was written", () => {
    expect(
      withoutStaleParts(draft, { attemptSavedAt: "2026-12-18T10:00:01.000Z", sceneSavedAt: "2026-12-18T09:59:58.000Z" }),
    ).toEqual({ ...draft, attempt: null });
    expect(
      withoutStaleParts(draft, { attemptSavedAt: "2026-12-18T09:59:59.000Z", sceneSavedAt: "2026-12-18T10:00:01.000Z" }),
    ).toEqual({ ...draft, scene: null });
  });

  describe("a drawing another tab replaced", () => {
    const based: UnsavedDraft = { ...draft, sceneBase: "2026-12-18T09:00:00.000Z", tabId: "tab-a" };
    const server = (sceneSavedBy: string | null, sceneSavedAt = "2026-12-18T09:30:00.000Z") => ({
      attemptSavedAt: "2026-12-18T09:00:00.000Z",
      sceneSavedAt,
      sceneSavedBy,
    });

    it("drops the drawing when another tab saved one after the draft's base, even before the draft was written", () => {
      // The out-of-date tab was refused ("changed in another tab") and reloaded: its drawing must not come back.
      expect(withoutStaleParts(based, server("tab-b"))).toEqual({ ...based, scene: null });
      expect(withoutStaleParts(based, server(null))).toEqual({ ...based, scene: null });
      expect(withoutStaleParts({ ...based, sceneBase: null }, server("tab-b"))).toEqual({
        ...based,
        sceneBase: null,
        scene: null,
      });
    });

    it("keeps it when the newer drawing is this tab's own (its beacon) or nothing newer is stored", () => {
      expect(withoutStaleParts(based, server("tab-a"))).toEqual(based);
      expect(withoutStaleParts(based, server("tab-b", "2026-12-18T09:00:00.000Z"))).toEqual(based);
    });

    it("judges a draft without a base (written by an older page) by its time alone", () => {
      expect(withoutStaleParts(draft, server("tab-b"))).toEqual(draft);
    });
  });

  it("is null when nothing in the draft is newer than the server", () => {
    expect(
      withoutStaleParts(draft, { attemptSavedAt: "2026-12-18T10:00:01.000Z", sceneSavedAt: "2026-12-18T10:00:02.000Z" }),
    ).toBeNull();
    expect(
      withoutStaleParts({ ...draft, scene: null }, { attemptSavedAt: "2026-12-18T10:00:01.000Z", sceneSavedAt: null }),
    ).toBeNull();
  });
});
