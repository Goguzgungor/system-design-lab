"use client";

import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useId, type ClipboardEvent } from "react";
import { toast } from "sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { NOTE_LABELS, NOTE_MAX_LENGTH, NOTE_SECTIONS, type NoteSection } from "@/lib/attempts/types";
import { cn } from "@/lib/utils";
import { charactersCutOnPaste } from "@/lib/workspace/note-limit";

const formatCount = (n: number) => n.toLocaleString("en-US");

/** The text area keeps the paste within the limit by dropping the rest; say so instead of doing it silently. */
function warnIfPasteIsCut(event: ClipboardEvent<HTMLTextAreaElement>, section: NoteSection) {
  const cut = charactersCutOnPaste(event.currentTarget, event.clipboardData.getData("text"), NOTE_MAX_LENGTH);
  if (cut === 0) return;
  toast.warning("The pasted text was cut short", {
    description: `${NOTE_LABELS[section]} holds up to ${formatCount(NOTE_MAX_LENGTH)} characters; the last ${formatCount(cut)} didn't fit.`,
  });
}

/**
 * Tab names short enough for the five tabs to fit on one line, from the panel's default width down to
 * its minimum. The full label is each tab's accessible name, names the text area and shows on hover.
 */
const TAB_LABELS: Record<NoteSection, string> = {
  requirements: "Reqs",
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

/**
 * Notes for the interview phases, one tab each. Plain Markdown text.
 *
 * With `onCollapsedChange`, a button in the header collapses them to their tab strip (`collapsed`) and
 * shows them again; picking a tab while collapsed shows them too, at that tab.
 */
export function NotesPanel({
  notes,
  onChange,
  collapsed = false,
  onCollapsedChange,
}: {
  notes: Record<NoteSection, string>;
  onChange: (section: NoteSection, text: string) => void;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}) {
  // Two workspaces can be in the page at once (one kept hidden), so the ids are generated.
  const headingId = useId();
  const contentId = useId();
  const showing = !(collapsed && onCollapsedChange);
  return (
    <section aria-labelledby={headingId} className="@container/notes flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pt-3">
        <h2 id={headingId} className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          Notes
        </h2>
        <div className="flex items-center gap-2">
          {showing && <span className="text-[11px] text-muted-foreground">Markdown</span>}
          {onCollapsedChange && (
            <button
              type="button"
              aria-label={collapsed ? "Show notes" : "Hide notes"}
              aria-expanded={!collapsed}
              data-notes-toggle
              aria-controls={contentId}
              title={collapsed ? "Show notes" : "Hide notes: the interview gets the whole height"}
              onClick={() => onCollapsedChange(!collapsed)}
              className="-mr-1 flex items-center gap-0.5 rounded px-1 text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {collapsed ? "Show" : "Hide"}
              {collapsed ? <ChevronUpIcon className="size-3" aria-hidden /> : <ChevronDownIcon className="size-3" aria-hidden />}
            </button>
          )}
        </div>
      </div>
      <Tabs id={contentId} defaultValue={NOTE_SECTIONS[0]} className={cn("min-h-0 flex-1 gap-0", !showing && "pb-1")}>
        {/* One line: tighter below the default width (300 px); scrolls sideways only if text is enlarged. */}
        <TabsList
          variant="line"
          className="h-auto min-h-8 w-full flex-nowrap justify-start gap-0 overflow-x-auto px-1 [scrollbar-width:none] group-data-horizontal/tabs:h-auto"
        >
          {NOTE_SECTIONS.map((section) => (
            <TabsTrigger
              key={section}
              value={section}
              aria-label={NOTE_LABELS[section]}
              spellCheck={false}
              title={NOTE_LABELS[section]}
              // Collapsed, a tab shows the notes again, at that tab.
              onClick={showing ? undefined : () => onCollapsedChange?.(false)}
              className="h-7 flex-auto px-1 text-[12px] @max-[18.5rem]/notes:px-0.5 @max-[18.5rem]/notes:text-[11px]"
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
        {/* Collapsed, only the tab strip shows; the tabs keep which one is picked. */}
        {showing && NOTE_SECTIONS.map((section) => (
          <TabsContent key={section} value={section} className="flex min-h-0 flex-col gap-1 px-3 pt-2 pb-3">
            <Textarea
              aria-label={NOTE_LABELS[section]}
              spellCheck={false}
              value={notes[section]}
              onChange={(e) => onChange(section, e.target.value)}
              onPaste={(e) => warnIfPasteIsCut(e, section)}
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
                {formatCount(notes[section].length)} / {formatCount(NOTE_MAX_LENGTH)}{" "}
                characters
              </p>
            )}
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
