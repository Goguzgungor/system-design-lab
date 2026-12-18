const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** A bullet (`-`, `*`, `+`) or numbered (`1.`, `1)`) list item: the marker, then a space or the line's end. */
const LIST_ITEM = /^ {0,3}([-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const INDENTED = /^[ \t]/;

/**
 * Text typed in a plain text area, where a line break means a new line, made into Markdown that keeps
 * those lines:
 * - Markdown would join lines into one paragraph (an endpoint list would run together), so every line
 *   followed by another non-empty line ends in a hard break (two spaces).
 * - Markdown would fold a plain line typed straight after a list into its last item (a lazy
 *   continuation), so a blank line goes before it and the list ends there. Indented lines stay in the
 *   item above them (more on it, or a nested list).
 * Fenced code blocks are left as they are.
 */
export function preserveLineBreaks(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];
  let fence: string | null = null;
  let inList = false;
  lines.forEach((line, i) => {
    const marker = FENCE.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null;
      out.push(line);
      return;
    }
    if (marker) {
      fence = marker;
      if (!INDENTED.test(line)) inList = false;
      out.push(line);
      return;
    }
    const next = lines[i + 1];
    if (!line.trim()) {
      out.push(line);
      return;
    }
    if (LIST_ITEM.test(line)) inList = true;
    else if (inList && !INDENTED.test(line)) {
      inList = false;
      if (lines[i - 1]?.trim()) out.push("");
    }
    out.push(next?.trim() && !endsList(next, inList) ? `${line.trimEnd()}  ` : line);
  });
  return out.join("\n");
}

/** Whether `next`, typed after a line of a list (`inList`), is a plain line that ends the list. */
function endsList(next: string, inList: boolean): boolean {
  return inList && !LIST_ITEM.test(next) && !INDENTED.test(next) && !FENCE.test(next);
}
