const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Notes are typed in a plain text area, where a line break means a new line. Markdown would join
 * such lines into one paragraph (an endpoint list would run together), so every line followed by
 * another non-empty line ends in a hard break (two spaces). Fenced code blocks are left as they are.
 */
export function preserveLineBreaks(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  let fence: string | null = null;
  return lines
    .map((line, i) => {
      const marker = FENCE.exec(line)?.[1];
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null;
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      const next = lines[i + 1];
      return line.trim() && next?.trim() ? `${line.trimEnd()}  ` : line;
    })
    .join("\n");
}
