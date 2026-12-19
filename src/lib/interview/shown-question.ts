/**
 * How a "?" note's question is shown (see gaps.ts). A leaf module, so the interview prompt
 * (canvas-questions.ts) can cut exactly as the note shows without importing the gaps runner.
 */

/**
 * The longest question a "?" note shows. The model is asked for at most GAP_QUESTION_MAX (90, in prompt.ts)
 * characters; a somewhat longer one is still shown whole, wrapped into a taller note.
 */
export const GAP_QUESTION_SHOWN_MAX = 160;
/** A cut after a sentence keeps at least this much of the room; otherwise the cut is after a word. */
const SENTENCE_CUT_MIN = GAP_QUESTION_SHOWN_MAX / 2;

/**
 * A question as its note shows it: on one line, whole up to GAP_QUESTION_SHOWN_MAX characters. A longer
 * one (rare) is cut with an ellipsis after its last whole sentence that fits, when that keeps at least
 * half the room, else after its last whole word; a single overlong word is cut where it must be.
 */
export function shownQuestion(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= GAP_QUESTION_SHOWN_MAX) return line;
  // Room for " …" after a sentence.
  const sentences = line.slice(0, GAP_QUESTION_SHOWN_MAX - 1).match(/^.*[.?!](?= )/);
  if (sentences && sentences[0].length >= SENTENCE_CUT_MIN) return `${sentences[0]} …`;
  // Room for "…" after a word.
  const room = line.slice(0, GAP_QUESTION_SHOWN_MAX);
  const space = room.lastIndexOf(" ", GAP_QUESTION_SHOWN_MAX - 1);
  const kept = space > 0 ? room.slice(0, space) : room.slice(0, GAP_QUESTION_SHOWN_MAX - 1);
  return `${kept.replace(/[\s,;:]+$/, "")}…`;
}
