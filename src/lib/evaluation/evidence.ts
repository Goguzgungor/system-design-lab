import { NOTE_SECTIONS, type NoteSection } from "@/lib/attempts/types";
import type { ChatMessage } from "@/lib/interview/types";
import type { EvaluationOutput, QuoteSource } from "./types";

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

/**
 * All the candidate wrote and drew, as the evaluator saw it: the diagram's text and every notes section.
 * What they said in the interview is checked apart from it (`candidateSaid`), so a quote's source is known.
 */
export function candidateText(graphText: string, notes: Record<NoteSection, string>): string {
  return [graphText, ...NOTE_SECTIONS.map((s) => notes[s] ?? "")].join("\n");
}

/**
 * The candidate's own words in a conversation thread: their messages, not the interviewer's, and not a
 * suggested clarifying question they picked (its words are the question author's). The evaluation takes
 * them from the interview only; the debrief is never evidence of the design.
 */
export function candidateSaid(messages: readonly ChatMessage[]): string[] {
  return messages.filter((m) => m.role === "candidate" && m.kind !== "clarification").map((m) => m.text);
}

/** How a key point's or a gap's evidence is shown, the same way on the review page and in `evaluation.md`. */
export type ShownEvidence =
  /** The candidate's own words, checked to be verbatim: written in the notes or diagram, or said in the interview. */
  | { kind: "quote"; text: string; from: QuoteSource }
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
  item: { evidence?: string; verbatim?: boolean; quotedFrom?: QuoteSource },
  emptyMeansNotFound: boolean,
): ShownEvidence {
  if (item.evidence === undefined) return null;
  if (!item.evidence) return emptyMeansNotFound ? { kind: "not-found" } : null;
  const text = item.evidence.replace(/\s+/g, " ").trim();
  // Checked before the source was recorded: only the notes and diagram were searched then.
  return item.verbatim === true ? { kind: "quote", text, from: item.quotedFrom ?? "written" } : { kind: "paraphrase", text };
}

/** Where a quote is word for word: the notes or diagram first, then each interview message on its own. */
function quoteSource(quote: string, written: string, said: readonly string[]): QuoteSource | null {
  if (isVerbatim(quote, written)) return "written";
  return said.some((message) => isVerbatim(quote, message)) ? "said" : null;
}

/**
 * Marks every quote (non-empty evidence) of the key points and gaps with whether it is verbatim, and where
 * it was found, so only the candidate's actual words are shown as theirs, as written or as said. `written`
 * is `candidateText`; `said` their interview messages (`candidateSaid`), never the debrief. Computed in
 * code, never taken from the model.
 */
export function markVerbatim<T extends Pick<EvaluationOutput, "keyPoints" | "gaps">>(
  out: T,
  written: string,
  said: readonly string[] = [],
): T {
  const mark = <E extends { evidence?: string; verbatim?: boolean; quotedFrom?: QuoteSource }>(e: E): E => {
    if (!e.evidence) return e;
    const source = quoteSource(e.evidence, written, said);
    return source ? { ...e, verbatim: true, quotedFrom: source } : { ...e, verbatim: false };
  };
  return { ...out, keyPoints: out.keyPoints.map(mark), gaps: out.gaps.map(mark) };
}
