import { useSyncExternalStore } from "react";

/** Whether the component palette is hidden, kept so a reload (or another attempt) shows it as it was left. */
const PALETTE_HIDDEN_KEY = "sdl:workspace-palette-hidden";
/** Tells this tab's workspaces (one may be kept hidden by Next) that the choice changed. */
const CHANGE_EVENT = "sdl:workspace-palette-hidden-change";

// The choice when storage is unavailable (private mode): it still applies to this page.
let unsaved = false;

function read(): boolean {
  try {
    const stored = window.localStorage.getItem(PALETTE_HIDDEN_KEY);
    return stored === null ? unsaved : stored === "1";
  } catch {
    return unsaved;
  }
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === PALETTE_HIDDEN_KEY || event.key === null) onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function setPaletteHidden(hidden: boolean): void {
  unsaved = hidden;
  try {
    window.localStorage.setItem(PALETTE_HIDDEN_KEY, hidden ? "1" : "0");
  } catch {
    // Storage unavailable: `unsaved` holds the choice for this page.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Whether the palette is hidden (shown on the server), and the setter that remembers the choice. */
export function usePaletteHidden(): [hidden: boolean, setHidden: (hidden: boolean) => void] {
  return [useSyncExternalStore(subscribe, read, () => false), setPaletteHidden];
}
