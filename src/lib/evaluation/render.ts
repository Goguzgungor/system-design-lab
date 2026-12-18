import type { Question } from "@/lib/content/parse";
import { formatDateTime } from "@/lib/format";
import { verdictLabel } from "@/lib/labels";
import { DIMENSIONS, type EvaluationResult, type KeyPointStatus } from "./types";

const STATUS_LABEL: Record<KeyPointStatus, string> = { covered: "Covered", partial: "Partial", missing: "Missing" };

/** One table cell: a single line with pipes escaped. */
const cell = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();

const NOT_FOUND = "Not found in the notes or diagram";
/** The candidate's words in quotes; an empty quote means the evaluator found nothing. */
const evidenceText = (evidence: string) => (evidence ? `“${evidence}”` : NOT_FOUND);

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
    "## Dimensions",
    "",
    "| Dimension | Score | Justification |",
    "| --- | --- | --- |",
  ];
  for (const d of DIMENSIONS) {
    const scored = r.dimensions.find((x) => x.id === d.id);
    lines.push(`| ${d.label} | ${scored ? `${scored.score}/4` : "–"} | ${cell(scored?.justification ?? "")} |`);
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
    const status = STATUS_LABEL[assessed?.status ?? "missing"];
    const reason = assessed?.reason ?? "Not assessed by the evaluator.";
    const evidence = withEvidence ? ` ${assessed?.evidence === undefined ? "–" : cell(evidenceText(assessed.evidence))} |` : "";
    lines.push(`| ${cell(kp.title)} | ${kp.weight} | ${status} |${evidence} ${cell(reason)} |`);
  }

  lines.push("", "## Strengths", "", ...r.strengths.map((s) => `- ${s}`));
  lines.push("", "## Gaps", "");
  lines.push(
    ...(r.gaps.length
      ? r.gaps.map(
          (g) =>
            `- **${g.title}** (${g.severity}): ${g.detail}` +
            (g.evidence === undefined ? "" : `\n  - ${g.evidence ? `You wrote: ${evidenceText(g.evidence)}` : `${NOT_FOUND}.`}`),
        )
      : ["None."]),
  );
  if (r.beyondTheBar?.length) {
    lines.push("", "## Beyond the bar", "", ...r.beyondTheBar.map((b) => `- **${b.title}**: ${b.detail}`));
  }
  lines.push("", "## Valid alternatives", "");
  lines.push(
    ...(r.validAlternatives.length ? r.validAlternatives.map((a) => `- **${a.title}**: ${a.detail}`) : ["None."]),
  );
  lines.push("", "## Follow-up questions", "", ...r.followUpQuestions.map((q, i) => `${i + 1}. ${q}`), "");
  return lines.join("\n");
}
