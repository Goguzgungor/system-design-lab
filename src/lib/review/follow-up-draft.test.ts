import { describe, expect, it } from "vitest";
import { followUpDraftKey, readFollowUpDraft, writeFollowUpDraft } from "./follow-up-draft";

function fakeStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

const throwingStorage = {
  getItem: () => {
    throw new DOMException("denied", "SecurityError");
  },
  setItem: () => {
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  },
  removeItem: () => {
    throw new DOMException("denied", "SecurityError");
  },
};

describe("follow-up answer drafts", () => {
  it("are kept per attempt, evaluation session and question", () => {
    const keys = new Set([
      followUpDraftKey("url-shortener", "20261218-100657-dlmu", "session-1", 0),
      followUpDraftKey("url-shortener", "20261218-100657-dlmu", "session-1", 1),
      followUpDraftKey("url-shortener", "20261218-100657-dlmu", "session-2", 0),
      followUpDraftKey("url-shortener", "20261218-110000-abcd", "session-1", 0),
      followUpDraftKey("pastebin", "20261218-100657-dlmu", "session-1", 0),
    ]);
    expect(keys.size).toBe(5);
  });

  it("round-trip the typed text; blank text removes the draft", () => {
    const storage = fakeStorage();
    const key = followUpDraftKey("url-shortener", "20261218-100657-dlmu", "session-1", 0);
    expect(readFollowUpDraft(storage, key)).toBe("");
    writeFollowUpDraft(storage, key, "Shard the counter.\n");
    expect(readFollowUpDraft(storage, key)).toBe("Shard the counter.\n");
    writeFollowUpDraft(storage, key, "  \n");
    expect(storage.items.size).toBe(0);
  });

  it("read as empty and write nothing when storage refuses", () => {
    expect(readFollowUpDraft(throwingStorage, "k")).toBe("");
    expect(() => writeFollowUpDraft(throwingStorage, "k", "text")).not.toThrow();
    expect(() => writeFollowUpDraft(throwingStorage, "k", "")).not.toThrow();
    expect(readFollowUpDraft(null, "k")).toBe("");
    expect(() => writeFollowUpDraft(null, "k", "text")).not.toThrow();
  });
});
