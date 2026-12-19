import { useMemo, useSyncExternalStore } from "react";
import { SIDE_SPLIT_KEY, parseSideSplit, serializeSideSplit, type SideSplit } from "@/lib/workspace/side-split";

/** Tells this tab's workspaces (one may be kept hidden by Next) that the split changed. */
const CHANGE_EVENT = "sdl:workspace-side-split-change";

// When storage can't be written (private mode, say), the split still applies to this page.
let unsaved: string | null = null;
let unsavable = false;

function read(): string | null {
  if (unsavable) return unsaved;
  try {
    return window.localStorage.getItem(SIDE_SPLIT_KEY);
  } catch {
    return unsaved;
  }
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SIDE_SPLIT_KEY || event.key === null) onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function setSideSplit(split: SideSplit): void {
  const raw = serializeSideSplit(split);
  try {
    window.localStorage.setItem(SIDE_SPLIT_KEY, raw);
    unsavable = false;
  } catch {
    unsavable = true;
    unsaved = raw;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * The side panel's split between the interview and the notes (see `SideSplit`), kept in localStorage so
 * a reload (or another attempt) opens it as it was left; the default on the server.
 */
export function useSideSplit(): [split: SideSplit, setSplit: (split: SideSplit) => void] {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  return [useMemo(() => parseSideSplit(raw), [raw]), setSideSplit];
}
