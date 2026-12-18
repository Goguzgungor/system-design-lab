import { useState, useSyncExternalStore } from "react";
import { clearDraft, draftKey, readDraft, saveDraft, type UnsavedDraft } from "@/lib/workspace/unsaved-draft";

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    // Storage disabled for this site.
    return null;
  }
}

/** This tab's unsaved draft of one attempt: read once, kept in memory; storage written on demand. */
function createDraftStore(key: string) {
  let loaded = false;
  let draft: UnsavedDraft | null = null;
  return {
    get(): UnsavedDraft | null {
      if (!loaded) {
        loaded = true;
        const storage = sessionStore();
        draft = storage && readDraft(storage, key, Date.now());
      }
      return draft;
    },
    /** Keeps what is unsaved for the next load of this page, or forgets the stored draft if nothing is. */
    save(unsaved: Omit<UnsavedDraft, "savedAt"> | null) {
      const storage = sessionStore();
      if (!storage) return;
      if (unsaved) saveDraft(storage, key, { savedAt: Date.now(), ...unsaved });
      else clearDraft(storage, key);
    },
    /** Forgets the stored draft (the one already read stays, so it is applied only once). */
    clear() {
      const storage = sessionStore();
      if (storage) clearDraft(storage, key);
    },
  };
}

export type DraftStore = ReturnType<typeof createDraftStore>;

const neverChanges = () => () => {};
const noDraft = () => null;

/**
 * What this tab left unsaved in the attempt when the page last went away (see unsaved-draft.ts). It is
 * null on the server and while hydrating, so the first render matches the server's HTML, and the stored
 * draft right after.
 */
export function useUnsavedDraft(slug: string, attemptId: string): [UnsavedDraft | null, DraftStore] {
  const [store] = useState(() => createDraftStore(draftKey(slug, attemptId)));
  const draft = useSyncExternalStore(neverChanges, store.get, noDraft);
  return [draft, store];
}
