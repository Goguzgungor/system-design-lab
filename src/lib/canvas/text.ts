/**
 * Excalifont text measurement, so a layout can size shapes and wrap labels before Excalidraw
 * draws them. Excalidraw measures text with a canvas in the browser; this runs anywhere.
 */

/** Advance widths of printable ASCII (U+0020 to U+007E) in Excalifont at 16px, measured with a canvas. */
// prettier-ignore
const ADVANCE_16 = [
  6.4, 5.02, 5.94, 12.53, 11.54, 14.85, 11.49, 3.49, 7.06, 6.43, 8.4, 8.8, 4.11, 6.58, 4.38, 8.98,
  10.62, 6.83, 11.2, 9.73, 9.36, 9.89, 10.24, 8.93, 10.18, 10.06, 4.22, 4.77, 8.8, 8.8, 8.8, 7.46,
  13.26, 10.82, 12.18, 10.06, 12.48, 11.31, 10.58, 12.48, 9.17, 8.72, 9.1, 9.81, 8.69, 12.26, 10.11, 12.27,
  11.17, 12.29, 11.78, 9.95, 13.71, 11.68, 9.47, 12.58, 10.05, 9.02, 13.31, 7.55, 9.42, 7.95, 8.16, 10.72,
  9.6, 9.22, 8.88, 8.06, 9.68, 8.59, 7.95, 8.88, 9.07, 3.9, 5.25, 8.53, 3.6, 10.61, 8.42, 9.6,
  8.59, 8.62, 6.59, 8.69, 8.85, 8.77, 8.4, 11.09, 9.46, 8.48, 9.15, 8.06, 4.78, 8.7, 10.7,
];

/** Other characters (arrows, dashes) come from fallback fonts; a full em is a safe upper bound. */
const FALLBACK_EM = 1;

/** Excalidraw's line height for Excalifont. */
export const LINE_HEIGHT = 1.25;

export function textWidth(text: string, fontSize: number): number {
  let em = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    em += code >= 32 && code <= 126 ? ADVANCE_16[code - 32] / 16 : FALLBACK_EM;
  }
  return em * fontSize;
}

export interface WrappedText {
  /** The text with line breaks inserted. */
  text: string;
  /** Widest line: more than the limit when a word could not be broken to fit. */
  width: number;
  height: number;
}

// A word too wide for a line may break after these (`user_id`, `read-through`, `conns/host`).
const BREAK_AFTER = /(?<=[_/-])/;

/**
 * Greedy word wrap so lines stay within `maxWidth` where possible; existing line breaks are kept.
 * A word wider than a line breaks after `_`, `-` or `/`, never between letters, so a long
 * identifier can make the result wider than `maxWidth` (the caller sizes the shape to fit).
 */
export function wrapText(text: string, fontSize: number, maxWidth: number): WrappedText {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const parts = textWidth(word, fontSize) <= maxWidth ? [word] : word.split(BREAK_AFTER);
      parts.forEach((part, i) => {
        const candidate = line ? `${line}${i === 0 ? " " : ""}${part}` : part;
        if (!line || textWidth(candidate, fontSize) <= maxWidth) {
          line = candidate;
          return;
        }
        lines.push(line);
        line = part;
      });
    }
    lines.push(line);
  }
  return {
    text: lines.join("\n"),
    width: Math.max(...lines.map((l) => textWidth(l, fontSize))),
    height: lines.length * fontSize * LINE_HEIGHT,
  };
}
