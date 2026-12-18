import { describe, expect, it } from "vitest";
import { charactersCutOnPaste } from "./note-limit";

describe("charactersCutOnPaste", () => {
  const field = (value: string, selectionStart = value.length, selectionEnd = selectionStart) => ({
    value,
    selectionStart,
    selectionEnd,
  });

  it("is 0 when the pasted text fits", () => {
    expect(charactersCutOnPaste(field("abc"), "de", 5)).toBe(0);
    // Replacing a selection frees its characters.
    expect(charactersCutOnPaste(field("abcde", 0, 3), "xyz", 5)).toBe(0);
  });

  it("counts what the length limit cuts off", () => {
    expect(charactersCutOnPaste(field("abc"), "defgh", 5)).toBe(3);
    expect(charactersCutOnPaste(field("abcde"), "x", 5)).toBe(1);
  });

  it("counts Windows line endings as one character, like the text area", () => {
    expect(charactersCutOnPaste(field(""), "a\r\nb\rc", 5)).toBe(0);
    expect(charactersCutOnPaste(field(""), "a\r\nb\r\ncd", 5)).toBe(1);
  });
});
