import { CircleDotIcon } from "lucide-react";
import { openAttemptsNote, statusLabel, type QuestionStatus } from "@/lib/labels";
import { cn } from "@/lib/utils";

/** Status colours, shared by the status icon and the dashboard's progress squares. */
export const STATUS_FILL: Record<QuestionStatus, string> = {
  "not-started": "bg-foreground/12",
  "in-progress": "bg-blue-500",
  solved: "bg-emerald-500",
};

/** Dashed ring (not started), half-filled ring (in progress), filled check (solved). */
export function StatusIcon({ status, className }: { status: QuestionStatus; className?: string }) {
  const base = cn("size-3.5 shrink-0", className);
  if (status === "solved") {
    return (
      <svg viewBox="0 0 14 14" aria-hidden className={cn(base, "text-emerald-500")}>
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
 * Status with its icon; solved questions also show their best evaluation score, and open attempts the status
 * doesn't already imply ("Solved 74 · 1 open").
 */
export function QuestionStatusLabel({
  status,
  bestScore,
  openAttempts = 0,
  className,
}: {
  status: QuestionStatus;
  bestScore?: number;
  openAttempts?: number;
  className?: string;
}) {
  const openNote = openAttemptsNote(status, openAttempts);
  return (
    <span
      data-slot="question-status"
      data-status={status}
      className={cn(
        "inline-flex items-center gap-1.5 text-[13px]",
        status === "not-started" ? "text-muted-foreground" : "text-foreground",
        className,
      )}
    >
      <StatusIcon status={status} />
      {statusLabel(status)}
      {bestScore !== undefined && (
        <span className="text-muted-foreground tabular-nums" title="Best evaluation score">
          {bestScore}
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
  );
}
