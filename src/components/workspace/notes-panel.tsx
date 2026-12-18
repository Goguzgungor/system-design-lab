"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { NOTE_LABELS, NOTE_MAX_LENGTH, NOTE_SECTIONS, type NoteSection } from "@/lib/attempts/types";
import { cn } from "@/lib/utils";

/** Tab names short enough for five tabs in a narrow panel; the full label names the text area. */
const TAB_LABELS: Record<NoteSection, string> = {
  requirements: "Requirements",
  estimation: "Estimation",
  api: "API",
  dataModel: "Data model",
  deepDives: "Deep dives",
};

const PLACEHOLDERS: Record<NoteSection, string> = {
  requirements: [
    "Functional",
    "- Users can …",
    "",
    "Non-functional",
    "- Scale, latency (p99), availability, consistency …",
    "",
    "Out of scope",
    "- …",
  ].join("\n"),
  estimation: [
    "- Daily active users: …",
    "- Reads / writes per second (average, peak): …",
    "- Storage per year: …",
    "- Bandwidth: …",
  ].join("\n"),
  api: ["POST /v1/things  { … }  → 201 { id }", "GET  /v1/things/{id}     → 200 { … }", "", "- Auth, pagination, idempotency: …"].join(
    "\n",
  ),
  dataModel: [
    "things(id PK, owner_id, created_at, …)",
    "- Index: …",
    "- Partition / shard key: …",
    "",
    "Store choice and why: …",
  ].join("\n"),
  deepDives: [
    "- Bottleneck: … → fix: …",
    "- Trade-off: … vs … (chose …, because …)",
    "- Failure mode: … → mitigation: …",
  ].join("\n"),
};

/** The character count shows from this share of the limit on. */
const LENGTH_WARNING_AT = 0.9;

/** Notes for the interview phases, one tab each. Plain Markdown text. */
export function NotesPanel({
  notes,
  onChange,
}: {
  notes: Record<NoteSection, string>;
  onChange: (section: NoteSection, text: string) => void;
}) {
  return (
    <section aria-labelledby="notes-heading" className="flex h-full flex-col">
      <div className="flex items-center justify-between px-4 pt-3">
        <h2 id="notes-heading" className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          Notes
        </h2>
        <span className="text-[11px] text-muted-foreground">Markdown</span>
      </div>
      <Tabs defaultValue={NOTE_SECTIONS[0]} className="min-h-0 flex-1 gap-0">
        <TabsList variant="line" className="h-auto min-h-8 w-full flex-wrap justify-start gap-x-0 gap-y-1 px-2">
          {NOTE_SECTIONS.map((section) => (
            <TabsTrigger
              key={section}
              value={section}
              title={NOTE_LABELS[section]}
              className="h-7 flex-none px-1 text-[12px]"
            >
              {TAB_LABELS[section]}
              {/* Marks sections that have notes. */}
              <span
                aria-hidden
                className={cn(
                  "absolute top-1 -right-0.5 size-1 rounded-full bg-current opacity-0",
                  notes[section].trim() && "opacity-60",
                )}
              />
            </TabsTrigger>
          ))}
        </TabsList>
        {NOTE_SECTIONS.map((section) => (
          <TabsContent key={section} value={section} className="flex min-h-0 flex-col gap-1 px-3 pt-2 pb-3">
            <Textarea
              aria-label={NOTE_LABELS[section]}
              value={notes[section]}
              onChange={(e) => onChange(section, e.target.value)}
              placeholder={PLACEHOLDERS[section]}
              // The API stores up to this much per section; longer text could never be saved.
              maxLength={NOTE_MAX_LENGTH}
              className="field-sizing-fixed min-h-0 w-full flex-1 resize-none text-[13px] leading-5 placeholder:text-muted-foreground/70 md:text-[13px]"
            />
            {notes[section].length >= NOTE_MAX_LENGTH * LENGTH_WARNING_AT && (
              <p
                aria-live="polite"
                className={cn(
                  "text-right text-[11px] text-muted-foreground tabular-nums",
                  notes[section].length >= NOTE_MAX_LENGTH && "text-amber-700 dark:text-amber-400",
                )}
              >
                {notes[section].length.toLocaleString("en-US")} / {NOTE_MAX_LENGTH.toLocaleString("en-US")}{" "}
                characters
              </p>
            )}
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
