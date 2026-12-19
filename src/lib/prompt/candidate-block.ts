/** Escapes any `<candidate_` or `</candidate_` in `text`, so it can neither open nor close a candidate block. */
export function neutraliseCandidateTags(text: string): string {
  return text.replace(/<(\s*\/?\s*candidate_)/gi, "&lt;$1");
}

/**
 * Wraps candidate-written text in a `<candidate_…>` tag. Any `<candidate_` or `</candidate_` inside the
 * text is escaped, so the candidate cannot close the block early and write outside it.
 */
export function candidateBlock(tag: string, text: string, attrs = ""): string {
  const neutralised = neutraliseCandidateTags(text.trim());
  return `<${tag}${attrs}>\n${neutralised}\n</${tag}>`;
}
