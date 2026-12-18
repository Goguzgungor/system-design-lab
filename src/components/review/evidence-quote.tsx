import { cn } from "@/lib/utils";

/**
 * The candidate's own words an assessment rests on, as the interviewer quoted them; an empty quote
 * means it searched the notes and diagram and found nothing. Nothing for evaluations saved before
 * evidence was asked for.
 */
export function EvidenceQuote({ evidence, className }: { evidence: string | undefined; className?: string }) {
  if (evidence === undefined) return null;
  return (
    <p className={cn("border-l-2 pl-2 text-xs leading-5 text-muted-foreground", className)}>
      {evidence ? (
        <>
          <span className="font-medium text-foreground/80">You wrote:</span>{" "}
          <span className="break-words">{`“${evidence}”`}</span>
        </>
      ) : (
        "Not found in your notes or diagram."
      )}
    </p>
  );
}
