import { describe, expect, it } from "vitest";
import type { StoredScene } from "@/lib/attempts/types";
import { DRAFT_MAX_AGE_MS, clearDraft, draftKey, readDraft, saveDraft, type UnsavedDraft } from "./unsaved-draft";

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

  it("ignores a draft older than the reload window", () => {
    const storage = fakeStorage();
    saveDraft(storage, key, { savedAt: 1_000, scene, attempt });
    expect(readDraft(storage, key, 1_000 + DRAFT_MAX_AGE_MS + 1)).toBeNull();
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
});
