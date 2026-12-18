import { NotebookPenIcon } from "lucide-react";
import { useId } from "react";
import { Markdown } from "@/components/markdown/markdown";
import { NOTE_LABELS, NOTE_SECTIONS, type NoteSection } from "@/lib/attempts/types";
import { preserveLineBreaks } from "@/lib/review/notes";

/**
 * The attempt's notes, read-only, one block per interview phase. Phases without notes stay listed
 * so a skipped phase is easy to spot.
 */
export function YourNotes({ notes }: { notes: Record<NoteSection, string> }) {
  const headingId = useId();
  const anyWritten = NOTE_SECTIONS.some((section) => notes[section].trim());

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div>
        <h2 id={headingId} className="text-sm font-medium">
          Your notes
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">What you wrote during the attempt, by interview phase.</p>
      </div>

      {anyWritten ? (
        <div className="divide-y rounded-xl border">
          {NOTE_SECTIONS.map((section) => {
            const text = notes[section].trim();
            return (
              <div key={section} className="px-4 py-3.5">
                <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                  {NOTE_LABELS[section]}
                </h3>
                {text ? (
                  <Markdown source={preserveLineBreaks(text)} className="mt-1.5 text-[13px] leading-6 break-words" />
                ) : (
                  <p className="mt-1 text-[13px] text-muted-foreground/80">Nothing written</p>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-8 text-center">
          <NotebookPenIcon className="size-5 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">No notes in this attempt</p>
          <p className="max-w-xs text-[13px] text-muted-foreground">
            Next time, jot down requirements, estimates, the API and the data model as you go: interviewers
            expect them before the diagram.
          </p>
        </div>
      )}
    </section>
  );
}
