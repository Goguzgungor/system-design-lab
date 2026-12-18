import { NOTE_SECTIONS, type NoteSection } from "@/lib/attempts/types";
import type { EvaluationOutput } from "./types";

/**
 * Text compared for quoting: lower case, typographic quotes, dashes and arrows made plain, whitespace
 * collapsed, so a quote matches whatever the model did to the candidate's punctuation and line breaks.
 */
function plain(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’‚‛′`]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/→/g, "->")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim();
}

/** Quote marks around the quote and a final stop are the model's, not the candidate's. */
const strip = (quote: string) => quote.replace(/^["'\s]+|["'\s.,;:]+$/g, "");

/**
 * Whether a quote appears word for word in the candidate's text (the diagram as the model saw it and the
 * notes), case, whitespace and typographic punctuation aside. A paraphrase, or a quote stitched together
 * from separate places, is not verbatim.
 */
export function isVerbatim(quote: string, candidate: string): boolean {
  const q = strip(plain(quote));
  return q.length > 0 && plain(candidate).includes(q);
}

/** All the candidate wrote and drew, as the evaluator saw it: the diagram's text and every notes section. */
export function candidateText(graphText: string, notes: Record<NoteSection, string>): string {
  return [graphText, ...NOTE_SECTIONS.map((s) => notes[s] ?? "")].join("\n");
}

/** How a key point's or a gap's evidence is shown, the same way on the review page and in `evaluation.md`. */
export type ShownEvidence =
  /** The candidate's own words, checked to be verbatim. */
  | { kind: "quote"; text: string }
  /** The evaluator's words for what the candidate gave: not found word for word, or never checked. */
  | { kind: "paraphrase"; text: string }
  | { kind: "not-found" }
  | null;

/**
 * `emptyMeansNotFound`: whether an empty quote is worth saying "not found" for (a gap, or a key point
 * marked missing). Beside a covered or partial key point it would contradict the status, so nothing is
 * shown. Evidence saved before it was asked for (undefined) shows nothing.
 */
export function shownEvidence(
  item: { evidence?: string; verbatim?: boolean },
  emptyMeansNotFound: boolean,
): ShownEvidence {
  if (item.evidence === undefined) return null;
  if (!item.evidence) return emptyMeansNotFound ? { kind: "not-found" } : null;
  const text = item.evidence.replace(/\s+/g, " ").trim();
  return item.verbatim === true ? { kind: "quote", text } : { kind: "paraphrase", text };
}

/**
 * Marks every quote (non-empty evidence) of the key points and gaps with whether it is verbatim, so only
 * the candidate's actual words are shown as theirs. Computed in code, never taken from the model.
 */
export function markVerbatim<T extends Pick<EvaluationOutput, "keyPoints" | "gaps">>(out: T, candidate: string): T {
  const mark = <E extends { evidence?: string; verbatim?: boolean }>(e: E): E =>
    e.evidence ? { ...e, verbatim: isVerbatim(e.evidence, candidate) } : e;
  return { ...out, keyPoints: out.keyPoints.map(mark), gaps: out.gaps.map(mark) };
}
