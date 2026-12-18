import type { EvaluationOutput, Shortcoming } from "./types";

/** A basis as the model may write it: case, spacing, quote marks and a final stop aside. */
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[\s"'`“”‘’]+|[\s"'`“”‘’.]+$/g, "");

/**
 * Keeps each dimension's shortcomings that a key point (by id) or one of the evaluation's gaps (by title)
 * backs, with the basis written canonically and a label for it; the rest are depth beyond the bar by
 * construction, so they are dropped from the dimension and recorded in `unbackedShortcomings`. A dimension
 * scored below 4 with no backed shortcoming left is recorded in `unexplainedScores`. Both are for debugging
 * the grader. Dimensions without a shortcomings list (saved before it existed) are left alone.
 */
export function backShortcomings<T extends EvaluationOutput>(
  out: T,
  keyPoints: readonly { id: string; title: string }[],
): T & Required<Pick<EvaluationOutput, "unbackedShortcomings" | "unexplainedScores">> {
  const bases = new Map<string, Pick<Shortcoming, "basis" | "basisLabel">>();
  for (const g of out.gaps) bases.set(norm(g.title), { basis: g.title, basisLabel: `Gap: ${g.title}` });
  // A key point id wins over a gap with the same text.
  for (const k of keyPoints) bases.set(norm(k.id), { basis: k.id, basisLabel: `Key point: ${k.title}` });

  const unbackedShortcomings: NonNullable<EvaluationOutput["unbackedShortcomings"]> = [];
  const unexplainedScores: NonNullable<EvaluationOutput["unexplainedScores"]> = [];
  const dimensions = out.dimensions.map((d) => {
    if (!d.shortcomings) return d;
    const shortcomings: Shortcoming[] = [];
    for (const s of d.shortcomings) {
      const backing = bases.get(norm(s.basis));
      if (backing) shortcomings.push({ what: s.what, ...backing });
      else unbackedShortcomings.push({ dimension: d.id, what: s.what, basis: s.basis });
    }
    if (d.score < 4 && shortcomings.length === 0) unexplainedScores.push({ dimension: d.id, score: d.score });
    return { ...d, shortcomings };
  });
  return { ...out, dimensions, unbackedShortcomings, unexplainedScores };
}
