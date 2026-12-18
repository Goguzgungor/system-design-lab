"use client";

import { MessageCircleQuestionIcon } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { QA } from "@/lib/content/parse";

/**
 * The problem statement and the clarifying questions. Asking reveals the next question with the
 * interviewer's answer, in order, like asking the interviewer; "Show all" reveals the rest.
 */
export function ProblemPanel({
  problem,
  clarifications,
  revealed,
  onRevealedChange,
}: {
  problem: string;
  clarifications: QA[];
  revealed: number[];
  onRevealedChange: (revealed: number[]) => void;
}) {
  const shown = clarifications.flatMap((qa, index) => (revealed.includes(index) ? [{ qa, index }] : []));
  const next = clarifications.findIndex((_, index) => !revealed.includes(index));
  // Two workspaces can be in the page at once (one kept hidden), so ids are generated.
  const headingId = useId();

  // Bring a newly revealed answer into view (not on first render: earlier reveals are restored as-is).
  const lastRef = useRef<HTMLLIElement>(null);
  const countRef = useRef(shown.length);
  useEffect(() => {
    if (shown.length > countRef.current) lastRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    countRef.current = shown.length;
  }, [shown.length]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScrollArea className="min-h-0 flex-1">
        <div className="px-4 pt-3 pb-4">
          <h2 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Problem</h2>
          <Markdown source={problem} className="mt-2 text-[13px] leading-6" />

          {shown.length > 0 && (
            <section aria-labelledby={headingId} className="mt-5">
              <h2
                id={headingId}
                className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase"
              >
                Clarifying questions
              </h2>
              <ol className="mt-2 flex flex-col gap-3">
                {shown.map(({ qa, index }, i) => (
                  <li
                    key={index}
                    ref={i === shown.length - 1 ? lastRef : undefined}
                    className="border-l-2 border-border pl-3"
                  >
                    <Markdown source={qa.question} className="text-[13px] leading-5 font-medium text-foreground" />
                    <Markdown source={qa.answer} className="mt-1 text-[13px] leading-5 text-muted-foreground" />
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </ScrollArea>

      {clarifications.length > 0 && (
        // Pinned below the scrolling problem, so the count and the button never need a scroll to be found.
        <div className="shrink-0 border-t border-border bg-background px-4 py-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {shown.length} of {clarifications.length} asked
            </span>
            {next === -1 ? (
              <span className="text-[12px] text-muted-foreground">All clarifying questions asked.</span>
            ) : (
              <span className="ml-auto flex items-center gap-1.5">
                <Button variant="outline" size="sm" onClick={() => onRevealedChange([...revealed, next])}>
                  <MessageCircleQuestionIcon />
                  Ask a clarifying question
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() =>
                    onRevealedChange([...revealed, ...clarifications.flatMap((_, i) => (revealed.includes(i) ? [] : [i]))])
                  }
                >
                  Show all
                </Button>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
