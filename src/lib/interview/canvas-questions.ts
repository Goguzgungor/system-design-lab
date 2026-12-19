import { elementsById, isMarker } from "@/lib/canvas/markers";
import { GAP_MARKERS_MAX } from "./prompt";

type El = Record<string, unknown>;

/** The longest question given, in characters; Find gaps writes far shorter ones. */
export const CANVAS_QUESTION_MAX_LENGTH = 160;

const isEl = (v: unknown): v is El => typeof v === "object" && v !== null;
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** `question` within the longest length: cut at the last word that fits (anywhere when there is none), with "…". */
function shortened(question: string): string {
  if (question.length <= CANVAS_QUESTION_MAX_LENGTH) return question;
  const room = question.slice(0, CANVAS_QUESTION_MAX_LENGTH);
  const lastSpace = room.lastIndexOf(" ");
  const kept = lastSpace > 0 ? room.slice(0, lastSpace) : room.slice(0, CANVAS_QUESTION_MAX_LENGTH - 1);
  return `${kept.trimEnd()}…`;
}

/**
 * The questions of the "?" notes on the canvas (see canvas/markers.ts), in order and each once: what the
 * interviewer has already asked there. A note's question is the text of its label, without the "?" in
 * front; Excalidraw's wrapping is undone. Deleted notes don't count.
 *
 * Notes can be copied, pasted or edited, so this gives no more than Find gaps makes (the first ones: it
 * puts the most important first), each cut to a sentence's length: they go into every interview turn.
 */
export function canvasQuestions(elements: readonly unknown[]): string[] {
  const all = elementsById(elements);
  const questions: string[] = [];
  for (const el of elements) {
    if (!isEl(el) || el.type !== "text" || el.isDeleted === true || !isMarker(el, all)) continue;
    const box = typeof el.containerId === "string" ? all.get(el.containerId) : undefined;
    if (isEl(box) && box.isDeleted === true) continue;
    const raw = typeof el.originalText === "string" ? el.originalText : typeof el.text === "string" ? el.text : "";
    const question = shortened(oneLine(raw).replace(/^\?\s*/, ""));
    if (question && !questions.includes(question)) questions.push(question);
    if (questions.length === GAP_MARKERS_MAX) break;
  }
  return questions;
}
