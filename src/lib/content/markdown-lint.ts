/** Markdown mistakes `npm run content:check` reports (they parse, but don't render as the author meant). */

const BOLD_LINE = /^\*\*[^*].*\*\*:?$/;
const NUMBERED_ITEM = /^(\d+)\. /;
const FENCE = /^(```|~~~)/;

/**
 * Numbered items that render as one run-on paragraph: a bold line (`**Step**`) is a paragraph, and an
 * ordered list can only interrupt a paragraph when it starts at 1. So `**Cache miss**` directly followed
 * by `5. …` needs a blank line between them. Line numbers are 1-based.
 */
export function findRunOnLists(markdown: string): { line: number; text: string }[] {
  const lines = markdown.split("\n");
  const out: { line: number; text: string }[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (FENCE.test(line)) inFence = !inFence;
    if (inFence || i === 0) continue;
    const item = NUMBERED_ITEM.exec(line);
    if (item && Number(item[1]) !== 1 && BOLD_LINE.test(lines[i - 1].trim())) out.push({ line: i + 1, text: line });
  }
  return out;
}
