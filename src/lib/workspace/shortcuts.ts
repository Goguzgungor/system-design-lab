/**
 * The workspace's own keyboard shortcuts. Excalidraw binds nothing to backslash, so Ctrl/Cmd+\ and
 * Ctrl/Cmd+Shift+\ are free. The key is matched by its code as well, for layouts where it reports
 * another character (and Shift turns it into `|`).
 */

type ShortcutEvent = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

const isBackslash = (event: ShortcutEvent) => event.code === "Backslash" || event.key === "\\" || event.key === "|";
const hasCommand = (event: ShortcutEvent) => (event.metaKey || event.ctrlKey) && !event.altKey;

/** Ctrl/⌘ \ hides or shows the interview and notes. */
export const isToggleSideKey = (event: ShortcutEvent) => hasCommand(event) && !event.shiftKey && isBackslash(event);

/** Ctrl/⌘ Shift \ hides or shows the component palette. */
export const isTogglePaletteKey = (event: ShortcutEvent) => hasCommand(event) && event.shiftKey && isBackslash(event);
