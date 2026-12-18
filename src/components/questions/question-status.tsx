import { CircleDotIcon } from "lucide-react";
import { VerdictBadge } from "@/components/attempts/evaluation-result";
import { needsRevisit, type QuestionQuality } from "@/lib/dashboard/quality";
import { openAttemptsNote, statusLabel, type QuestionStatus } from "@/lib/labels";
import { cn } from "@/lib/utils";

/** Status colours, shared by the status icon and the dashboard's progress squares. */
export const STATUS_FILL: Record<QuestionStatus, string> = {
  "not-started": "bg-foreground/12",
  "in-progress": "bg-blue-500",
  solved: "bg-emerald-500",
};

/** A solved question whose best evaluation is below the bar: solved, but not done. */
export const REVISIT_FILL = "bg-amber-500";

/** The amber "Revisit" marker. */
export function RevisitMarker({ className }: { className?: string }) {
  return (
    <span
      data-slot="revisit-marker"
      className={cn("text-xs font-medium text-amber-700 dark:text-amber-400", className)}
      title="Best evaluation is below Hire or under 60"
    >
      Revisit
    </span>
  );
}

/** Dashed ring (not started), half-filled ring (attempted), filled check (solved; amber when it needs a revisit). */
export function StatusIcon({
  status,
  revisit,
  className,
}: {
  status: QuestionStatus;
  revisit?: boolean;
  className?: string;
}) {
  const base = cn("size-3.5 shrink-0", className);
  if (status === "solved") {
    return (
      <svg viewBox="0 0 14 14" aria-hidden className={cn(base, revisit ? "text-amber-500" : "text-emerald-500")}>
        <circle cx="7" cy="7" r="6.25" fill="currentColor" />
        <path d="M4.4 7.2 6.2 9l3.4-3.7" fill="none" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (status === "in-progress") {
    return (
      <svg viewBox="0 0 14 14" aria-hidden className={cn(base, "text-blue-500")}>
        <circle cx="7" cy="7" r="5.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M7 3.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 14 14" aria-hidden className={cn(base, "text-muted-foreground/70")}>
      <circle cx="7" cy="7" r="5.75" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.5 2" />
    </svg>
  );
}

/** Marks the "has open attempt" filter: open work, whatever the question's status. */
export function OpenAttemptIcon({ className }: { className?: string }) {
  return <CircleDotIcon aria-hidden className={cn("size-3.5 shrink-0 text-blue-500", className)} />;
}

/**
 * Status with its icon and best score ("Solved 74 · 1 open"), then a second line with the best evaluation's
 * verdict and, when that is below Hire (or under 60), an amber "Revisit". Solved questions without an
 * evaluation say so, muted; "Solved" itself keeps meaning a finished, non-empty attempt.
 */
export function QuestionStatusLabel({
  status,
  quality,
  openAttempts = 0,
  className,
}: {
  status: QuestionStatus;
  quality?: QuestionQuality;
  openAttempts?: number;
  className?: string;
}) {
  const openNote = openAttemptsNote(status, openAttempts);
  const revisit = needsRevisit(quality);
  const secondLine = quality ? (
    <>
      {quality.bestVerdict && <VerdictBadge verdict={quality.bestVerdict} />}
      {revisit && <RevisitMarker />}
    </>
  ) : status === "solved" ? (
    <span className="text-xs text-muted-foreground/80">Not evaluated</span>
  ) : null;
  return (
    <span data-slot="question-status" data-status={status} className={cn("inline-flex flex-col gap-1 text-[13px]", className)}>
      <span
        className={cn(
          "inline-flex items-center gap-1.5",
          status === "not-started" ? "text-muted-foreground" : "text-foreground",
        )}
      >
        <StatusIcon status={status} revisit={revisit && status === "solved"} />
        {statusLabel(status)}
        {quality && (
          <span className="text-muted-foreground tabular-nums" title="Best evaluation score">
            {Math.round(quality.bestScore)}
          </span>
        )}
        {openNote && (
          <span
            className="whitespace-nowrap text-blue-700 tabular-nums dark:text-blue-400"
            title={`${openAttempts} open ${openAttempts === 1 ? "attempt" : "attempts"}`}
          >
            · {openNote}
          </span>
        )}
      </span>
      {secondLine && <span className="inline-flex items-center gap-2 pl-5">{secondLine}</span>}
    </span>
  );
}
