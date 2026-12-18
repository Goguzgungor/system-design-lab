"use client";

import { ArrowRightIcon, ChevronRightIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { QuestionSection } from "@/lib/content/constants";
import type { QA } from "@/lib/content/parse";
import { cn } from "@/lib/utils";

/** The solution's sections, grouped into tabs. Key Points is the checklist above, so it is not repeated. */
const TABS = [
  { value: "requirements", label: "Requirements", sections: ["Functional Requirements", "Non-Functional Requirements"] },
  { value: "estimation", label: "Estimation", sections: ["Capacity Estimation"] },
  { value: "api-data-model", label: "API & Data Model", sections: ["API Design", "Data Model"] },
  { value: "architecture", label: "Architecture", sections: ["High-Level Design"] },
  { value: "deep-dives", label: "Deep Dives", sections: ["Deep Dives"] },
  { value: "trade-offs", label: "Trade-offs & Mistakes", sections: ["Trade-offs and Alternatives", "Common Mistakes"] },
  { value: "follow-ups", label: "Follow-ups", sections: [] },
] as const satisfies readonly { value: string; label: string; sections: readonly QuestionSection[] }[];

type TabValue = (typeof TABS)[number]["value"];
export type ReferenceSections = Record<(typeof TABS)[number]["sections"][number], string>;

const PROSE = "text-[15px] leading-7";

/**
 * The full reference solution: the problem and its clarifications (collapsed), then the solution in
 * tabs. The tab bar stays in view while reading; switching tabs starts the new one at its top.
 */
export function ReferenceSolution({
  problem,
  clarifyingQuestions,
  sections,
  followUpQuestions,
}: {
  problem: string;
  clarifyingQuestions: QA[];
  sections: ReferenceSections;
  followUpQuestions: QA[];
}) {
  const headingId = useId();
  const [tab, setTab] = useState<TabValue>(TABS[0].value);
  const tabsRef = useRef<HTMLDivElement>(null);

  function select(next: TabValue) {
    setTab(next);
    const top = tabsRef.current?.getBoundingClientRect().top ?? 0;
    if (top < 0) tabsRef.current?.scrollIntoView({ block: "start" });
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div>
        <h2 id={headingId} className="text-sm font-medium">
          Reference solution
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          One strong answer, not the only one: valid alternatives are under Trade-offs &amp; Mistakes.
        </p>
      </div>

      <details className="group rounded-xl border">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium outline-none select-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon
            aria-hidden
            className="size-4 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
          Problem and clarifying questions
        </summary>
        <div className="border-t px-4 pt-3 pb-5">
          <Markdown source={problem} className={cn("max-w-3xl", PROSE)} />
          {clarifyingQuestions.length > 0 && (
            <dl className="mt-5 flex max-w-3xl flex-col gap-3">
              {clarifyingQuestions.map((qa, index) => (
                <div key={index} className="border-l-2 pl-3">
                  <dt>
                    <Markdown source={qa.question} className="font-medium text-foreground" />
                  </dt>
                  <dd>
                    <Markdown source={qa.answer} className="mt-0.5 text-muted-foreground" />
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </details>

      <Tabs ref={tabsRef} value={tab} onValueChange={(value) => select(value as TabValue)} className="gap-0">
        <div className="sticky top-0 z-20 -mx-1 border-b bg-background/95 px-1 backdrop-blur-sm">
          <TabsList variant="line" className="h-10 w-full justify-start gap-1 overflow-x-auto">
            {TABS.map(({ value, label }) => (
              <TabsTrigger key={value} value={value} className="flex-none px-2 text-[13px]">
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        {TABS.map(({ value, sections: names }, index) => {
          const next = TABS[index + 1];
          return (
            <TabsContent key={value} value={value} className="max-w-3xl pt-6">
              {value === "follow-ups" ? (
                <FollowUps questions={followUpQuestions} />
              ) : (
                names.map((name) => (
                  <section key={name} className="mb-10 last:mb-0">
                    <h3 className="mb-3 text-base font-semibold tracking-tight">{name}</h3>
                    <Markdown source={sections[name]} className={PROSE} />
                  </section>
                ))
              )}
              {next && (
                <div className="mt-10 flex justify-end border-t pt-4">
                  <Button variant="ghost" size="sm" onClick={() => select(next.value)}>
                    Next: {next.label}
                    <ArrowRightIcon />
                  </Button>
                </div>
              )}
            </TabsContent>
          );
        })}
      </Tabs>
    </section>
  );
}

/** Follow-up questions with their answers hidden, to try answering first. */
function FollowUps({ questions }: { questions: QA[] }) {
  const idPrefix = useId();
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set());
  const allShown = shown.size === questions.length;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold tracking-tight">Follow-up Questions</h3>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShown(allShown ? new Set() : new Set(questions.map((_, index) => index)))}
        >
          {allShown ? "Hide all answers" : "Show all answers"}
        </Button>
      </div>
      <p className="mb-4 text-[13px] text-muted-foreground">
        Interviewers often push further with questions like these. Answer each one out loud before revealing it.
      </p>
      <ol className="flex flex-col gap-3">
        {questions.map((qa, index) => {
          const open = shown.has(index);
          const answerId = `${idPrefix}-answer-${index}`;
          return (
            <li key={index} className="rounded-xl border px-4 py-3.5">
              <div className="flex gap-3">
                <span className="text-sm leading-6 text-muted-foreground tabular-nums">{index + 1}.</span>
                <div className="min-w-0 flex-1">
                  <Markdown source={qa.question} className="text-[15px] leading-6 font-medium text-foreground" />
                  {open && (
                    <div id={answerId} className="mt-2 border-t pt-2">
                      <Markdown source={qa.answer} className={cn("text-muted-foreground", PROSE)} />
                    </div>
                  )}
                  <Button
                    variant="link"
                    size="sm"
                    aria-expanded={open}
                    aria-controls={open ? answerId : undefined}
                    className="-ml-2.5 h-7 text-muted-foreground"
                    onClick={() => {
                      const nextShown = new Set(shown);
                      if (open) nextShown.delete(index);
                      else nextShown.add(index);
                      setShown(nextShown);
                    }}
                  >
                    {open ? "Hide answer" : "Show answer"}
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
