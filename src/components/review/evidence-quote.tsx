import type { ShownEvidence } from "@/lib/evaluation/evidence";
import { cn } from "@/lib/utils";

/**
 * What an assessment rests on: the candidate's own words when the quote was found verbatim in their
 * notes or diagram, otherwise the interviewer's paraphrase (never labelled as the candidate's), or that
 * the interviewer found nothing (its claim, so attributed to it). Nothing when there is nothing to show
 * (see `shownEvidence`).
 */
export function EvidenceQuote({ shown, className }: { shown: ShownEvidence; className?: string }) {
  if (!shown) return null;
  return (
    <p className={cn("border-l-2 pl-2 text-xs leading-5 text-muted-foreground", className)}>
      {shown.kind === "not-found" ? (
        // The model's claim, not checked in code (unlike a quote), so it is the interviewer's.
        "The interviewer found nothing on this in your notes or diagram."
      ) : (
        <>
          <span className="font-medium text-foreground/80">
            {shown.kind === "quote" ? "You wrote:" : "Interviewer's paraphrase:"}
          </span>{" "}
          <span className="break-words">{shown.kind === "quote" ? `“${shown.text}”` : shown.text}</span>
        </>
      )}
    </p>
  );
}
