import type { Question } from "@/lib/content/parse";
import { formatDateTime } from "@/lib/format";
import { verdictLabel } from "@/lib/labels";
import { shownEvidence, type ShownEvidence } from "./evidence";
import { DIMENSIONS, type EvaluationResult, type KeyPointStatus, type Shortcoming } from "./types";
import { unreadableThreadNotes } from "./view";

const STATUS_LABEL: Record<KeyPointStatus, string> = { covered: "Covered", partial: "Partial", missing: "Missing" };
/** Beside the status of a key point the candidate addressed only after the interviewer named it. */
const PROMPTED = "after a prompt";

/** One table cell: a single line with pipes escaped. */
const cell = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();

/** Text inside a list item: blank lines would end the item, so they collapse and later lines are indented under it. */
const item = (s: string, indent = "  ") =>
  s
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l, i) => i === 0 || l.trim() !== "")
    .join(`\n${indent}`)
    .trim();

/**
 * The model's claim, not checked in code (unlike a quote), so it is attributed to the interviewer; it
 * names where it looked: the interview too, when there was one (`gradedInterview`).
 */
const notFound = (r: Pick<EvaluationResult, "gradedInterview">) =>
  `The interviewer found nothing on this in the ${r.gradedInterview ? "notes, diagram or interview" : "notes or diagram"}`;
const PARAPHRASE = "Interviewer's paraphrase:";
const SAID = "You said:";

/**
 * A key point's evidence cell: the candidate's words in quotes (labelled when said in the interview, as a
 * bare quote has always been the notes or diagram), the evaluator's paraphrase, or a dash.
 */
function evidenceCell(shown: ShownEvidence, notFoundText: string): string {
  if (!shown) return "–";
  if (shown.kind === "not-found") return notFoundText;
  if (shown.kind === "paraphrase") return cell(`${PARAPHRASE} ${shown.text}`);
  return cell(shown.from === "said" ? `${SAID} “${shown.text}”` : `“${shown.text}”`);
}

/** The line under a gap, on one line so it stays inside the nested list. */
function gapEvidenceLine(shown: ShownEvidence, notFoundText: string): string {
  if (!shown) return "";
  if (shown.kind === "not-found") return `\n  - ${notFoundText}.`;
  if (shown.kind === "paraphrase") return `\n  - ${PARAPHRASE} ${shown.text}`;
  return `\n  - ${shown.from === "said" ? SAID : "You wrote:"} “${shown.text}”`;
}

/** A backed shortcoming and what backs it. */
const shortcomingText = (s: Shortcoming) => `${s.what} (${s.basisLabel ?? s.basis})`;

/** The evaluation as a standalone Markdown document, saved as `evaluation.md` next to the attempt. */
export function renderEvaluationMarkdown(r: EvaluationResult, question: Question): string {
  const lines: string[] = [
    `# Evaluation: ${question.title}`,
    "",
    `**Score:** ${r.score}/100 · **Verdict:** ${verdictLabel(r.verdict)} · **Model:** ${r.model} · ` +
      `**Evaluated:** ${formatDateTime(r.createdAt)} (${Math.round(r.durationMs / 1000)} s)`,
    "",
    r.summary,
    "",
    ...unreadableThreadNotes(r).flatMap((note) => [`> ${note}`, ""]),
    "## Dimensions",
    "",
  ];
  // Evaluations saved before shortcomings were asked for have none: no column for them then.
  const withShortcomings = r.dimensions.some((d) => d.shortcomings !== undefined);
  lines.push(
    withShortcomings ? "| Dimension | Score | Justification | Shortcomings |" : "| Dimension | Score | Justification |",
    withShortcomings ? "| --- | --- | --- | --- |" : "| --- | --- | --- |",
  );
  for (const d of DIMENSIONS) {
    const scored = r.dimensions.find((x) => x.id === d.id);
    const shortcomings = withShortcomings
      ? ` ${scored?.shortcomings?.length ? cell(scored.shortcomings.map(shortcomingText).join("; ")) : "–"} |`
      : "";
    lines.push(
      `| ${d.label} | ${scored ? `${scored.score}/4` : "–"} | ${cell(scored?.justification ?? "")} |${shortcomings}`,
    );
  }

  // Evaluations saved before evidence was asked for have none: no column for it then.
  const withEvidence = r.keyPoints.some((k) => k.evidence !== undefined);
  lines.push(
    "",
    "## Key points",
    "",
    withEvidence ? "| Key point | Weight | Status | Evidence | Reason |" : "| Key point | Weight | Status | Reason |",
    withEvidence ? "| --- | --- | --- | --- | --- |" : "| --- | --- | --- | --- |",
  );
  for (const kp of question.keyPoints) {
    const assessed = r.keyPoints.find((x) => x.id === kp.id);
    const status = STATUS_LABEL[assessed?.status ?? "missing"] + (assessed?.prompted ? ` (${PROMPTED})` : "");
    const reason = assessed?.reason ?? "Not assessed by the evaluator.";
    const evidence = withEvidence
      ? ` ${evidenceCell(assessed ? shownEvidence(assessed, assessed.status === "missing") : null, notFound(r))} |`
      : "";
    lines.push(`| ${cell(kp.title)} | ${kp.weight} | ${status} |${evidence} ${cell(reason)} |`);
  }

  lines.push("", "## Strengths", "", ...r.strengths.map((s) => `- ${item(s)}`));
  lines.push("", "## Gaps", "");
  lines.push(
    ...(r.gaps.length
      ? r.gaps.map((g) => `- **${g.title}** (${g.severity}): ${item(g.detail)}` + gapEvidenceLine(shownEvidence(g, true), notFound(r)))
      : ["None."]),
  );
  if (r.beyondTheBar?.length) {
    lines.push("", "## Beyond the bar", "", ...r.beyondTheBar.map((b) => `- **${b.title}**: ${item(b.detail)}`));
  }
  lines.push("", "## Valid alternatives", "");
  lines.push(
    ...(r.validAlternatives.length ? r.validAlternatives.map((a) => `- **${a.title}**: ${item(a.detail)}`) : ["None."]),
  );
  lines.push("", "## Follow-up questions", "", ...r.followUpQuestions.map((q, i) => `${i + 1}. ${item(q, "   ")}`), "");
  return lines.join("\n");
}
