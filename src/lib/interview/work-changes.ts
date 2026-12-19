import { NOTE_SECTIONS, type NoteSection } from "@/lib/attempts/types";

/** The candidate's work as the interviewer read it: the notes, and the diagram as text (`graphToText`, or ""). */
export interface WorkSnapshot {
  notes: Record<NoteSection, string>;
  diagram: string;
}

/** Lines added (a changed line counts as added) and lines removed. */
export interface LineChanges {
  added: string[];
  removed: string[];
}

/** What changed from one snapshot to the next: note sections that changed (in order), and the diagram. */
export interface WorkChanges {
  notes: ({ section: NoteSection } & LineChanges)[];
  diagram: LineChanges;
}

/** The text's lines that say something: trimmed, blank ones left out. */
const contentLines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/** The diagram text's components, connections, arrows and annotations: its "- …" lines, placeholders left out. */
const diagramLines = (text: string) => contentLines(text).filter((line) => line.startsWith("- ") && line !== "- (none)");

/** Each line of `after` that `before` doesn't have (as many times as it has it), in order. */
function linesAdded(before: readonly string[], after: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const line of before) left.set(line, (left.get(line) ?? 0) + 1);
  return after.filter((line) => {
    const n = left.get(line) ?? 0;
    if (n > 0) left.set(line, n - 1);
    return n === 0;
  });
}

const lineChanges = (before: readonly string[], after: readonly string[]): LineChanges => ({
  added: linesAdded(before, after),
  removed: linesAdded(after, before),
});

/**
 * What the candidate wrote or drew between two looks at their work, line by line: what a check-in can
 * comment on. Blank lines, spacing and lines that only moved don't count, nor does the diagram's layout
 * (its text has none).
 */
export function workChanges(before: WorkSnapshot, after: WorkSnapshot): WorkChanges {
  const notes: WorkChanges["notes"] = [];
  for (const section of NOTE_SECTIONS) {
    const changes = lineChanges(contentLines(before.notes[section] ?? ""), contentLines(after.notes[section] ?? ""));
    if (changes.added.length || changes.removed.length) notes.push({ section, ...changes });
  }
  return { notes, diagram: lineChanges(diagramLines(before.diagram), diagramLines(after.diagram)) };
}

/** Whether anything was written, changed or removed. */
export function hasChanges(changes: WorkChanges): boolean {
  return changes.notes.length > 0 || changes.diagram.added.length > 0 || changes.diagram.removed.length > 0;
}
