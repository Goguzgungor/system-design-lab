import { LoaderCircleIcon } from "lucide-react";
import type { EvaluationSummary, Verdict } from "@/lib/attempts/types";
import { verdictLabel } from "@/lib/labels";
import { cn } from "@/lib/utils";

const VERDICT_TONE: Record<Verdict, string> = {
  "strong-hire": "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  hire: "bg-emerald-500/8 text-emerald-700 dark:text-emerald-400",
  "no-hire": "bg-amber-500/12 text-amber-800 dark:text-amber-300",
  "strong-no-hire": "bg-rose-500/12 text-rose-700 dark:text-rose-300",
};

export function VerdictBadge({ verdict, className }: { verdict: Verdict; className?: string }) {
  return (
    <span
      data-slot="verdict-badge"
      className={cn(
        "inline-flex h-5 items-center rounded-md px-1.5 text-xs font-medium whitespace-nowrap",
        VERDICT_TONE[verdict],
        className,
      )}
    >
      {verdictLabel(verdict)}
    </span>
  );
}

export function Score({ score, className }: { score: number; className?: string }) {
  return (
    <span className={cn("tabular-nums", className)} aria-label={`Score ${score} of 100`}>
      <span className="font-medium text-foreground">{score}</span>
      <span className="text-muted-foreground">/100</span>
    </span>
  );
}

/**
 * One evaluation's state in a table cell: score and verdict, running, failed, or none yet. A re-run that
 * is running or failed also names the score it would replace ("Evaluation failed · previous 72").
 * Pass the summary through `settledSummary` first, so a run that died reads as failed.
 */
export function EvaluationResult({ evaluation }: { evaluation?: EvaluationSummary }) {
  if (!evaluation) return <span className="text-muted-foreground">Not evaluated</span>;
  const previous = evaluation.status !== "done" && evaluation.last && (
    <span
      className="whitespace-nowrap text-muted-foreground tabular-nums"
      title={[`Previous evaluation: ${Math.round(evaluation.last.score)}/100`, evaluation.last.verdict && verdictLabel(evaluation.last.verdict)]
        .filter(Boolean)
        .join(", ")}
    >
      · previous {Math.round(evaluation.last.score)}
    </span>
  );
  if (evaluation.status === "running") {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-muted-foreground">
        <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        Evaluating
        {previous}
      </span>
    );
  }
  if (evaluation.status === "error") {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span className="text-destructive" title={evaluation.error}>
          Evaluation failed
        </span>
        {previous}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      {evaluation.score !== undefined && <Score score={evaluation.score} />}
      {evaluation.verdict && <VerdictBadge verdict={evaluation.verdict} />}
    </span>
  );
}
