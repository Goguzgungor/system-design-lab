import { describe, expect, it } from "vitest";
import { isTogglePaletteKey, isToggleSideKey } from "./shortcuts";

const key = (over: Partial<KeyboardEvent>) =>
  ({ key: "\\", code: "Backslash", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over }) as KeyboardEvent;

describe("isToggleSideKey (Ctrl/⌘ \\)", () => {
  it("matches Ctrl or Cmd with backslash", () => {
    expect(isToggleSideKey(key({ ctrlKey: true }))).toBe(true);
    expect(isToggleSideKey(key({ metaKey: true }))).toBe(true);
    // Layouts where the key reports a different character still have the backslash key's code.
    expect(isToggleSideKey(key({ metaKey: true, key: "#" }))).toBe(true);
  });

  it("leaves Shift (the palette's shortcut), Alt and a plain backslash alone", () => {
    expect(isToggleSideKey(key({ ctrlKey: true, shiftKey: true, key: "|" }))).toBe(false);
    expect(isToggleSideKey(key({ ctrlKey: true, altKey: true }))).toBe(false);
    expect(isToggleSideKey(key({}))).toBe(false);
  });
});

describe("isTogglePaletteKey (Ctrl/⌘ Shift \\)", () => {
  it("matches Ctrl or Cmd with Shift and backslash (reported as | with Shift)", () => {
    expect(isTogglePaletteKey(key({ ctrlKey: true, shiftKey: true, key: "|" }))).toBe(true);
    expect(isTogglePaletteKey(key({ metaKey: true, shiftKey: true, key: "|" }))).toBe(true);
    expect(isTogglePaletteKey(key({ metaKey: true, shiftKey: true, key: "\\", code: "" }))).toBe(true);
  });

  it("leaves the side panel's shortcut, Alt and other keys alone", () => {
    expect(isTogglePaletteKey(key({ ctrlKey: true }))).toBe(false);
    expect(isTogglePaletteKey(key({ ctrlKey: true, shiftKey: true, altKey: true, key: "|" }))).toBe(false);
    expect(isTogglePaletteKey(key({ ctrlKey: true, shiftKey: true, key: "?", code: "Slash" }))).toBe(false);
    expect(isTogglePaletteKey(key({ shiftKey: true, key: "|" }))).toBe(false);
  });
});
