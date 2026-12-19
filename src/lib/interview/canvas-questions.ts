import { elementsById, isMarker } from "@/lib/canvas/markers";

type El = Record<string, unknown>;

const isEl = (v: unknown): v is El => typeof v === "object" && v !== null;
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * The questions of the "?" notes on the canvas (see canvas/markers.ts), in order and each once: what the
 * interviewer has already asked there. A note's question is the text of its label, without the "?" in
 * front; Excalidraw's wrapping is undone. Deleted notes don't count.
 */
export function canvasQuestions(elements: readonly unknown[]): string[] {
  const all = elementsById(elements);
  const questions: string[] = [];
  for (const el of elements) {
    if (!isEl(el) || el.type !== "text" || el.isDeleted === true || !isMarker(el, all)) continue;
    const box = typeof el.containerId === "string" ? all.get(el.containerId) : undefined;
    if (isEl(box) && box.isDeleted === true) continue;
    const raw = typeof el.originalText === "string" ? el.originalText : typeof el.text === "string" ? el.text : "";
    const question = oneLine(raw).replace(/^\?\s*/, "");
    if (question && !questions.includes(question)) questions.push(question);
  }
  return questions;
}
