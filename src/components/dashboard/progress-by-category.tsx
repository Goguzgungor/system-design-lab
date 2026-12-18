import Link from "next/link";
import type { ReactNode } from "react";
import { DifficultyGlyph } from "@/components/questions/difficulty-badge";
import { REVISIT_FILL, STATUS_FILL } from "@/components/questions/question-status";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Difficulty, QuestionCategory } from "@/lib/content/constants";
import { needsRevisit } from "@/lib/dashboard/quality";
import type { ProgressGroup, QuestionStatusItem } from "@/lib/dashboard/stats";
import {
  categoryLabel,
  difficultyLabel,
  openAttemptsNote,
  statusLabel,
  verdictLabel,
  type QuestionStatus,
} from "@/lib/labels";
import { questionHref } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * Solved questions by difficulty and by category. Every square is one question, coloured by its
 * status; hovering names it and clicking opens it. The question table below is the accessible view.
 */
export function ProgressByCategory({
  byDifficulty,
  byCategory,
}: {
  byDifficulty: ProgressGroup<Difficulty>[];
  byCategory: ProgressGroup<QuestionCategory>[];
}) {
  return (
    <section aria-labelledby="progress-heading" className="flex flex-col gap-3">
      <h2 id="progress-heading" className="text-sm font-medium">
        Progress
      </h2>
      <div className="flex flex-col gap-5 rounded-xl border px-4 py-4">
        <div className="flex flex-col gap-3">
          <h3 className="text-xs text-muted-foreground">By difficulty</h3>
          <ul className="flex flex-col gap-3">
            {byDifficulty.map((g) => (
              <GroupItem key={g.key} group={g} href={`/questions?difficulty=${g.key}`}>
                <DifficultyGlyph difficulty={g.key} />
                {difficultyLabel(g.key)}
              </GroupItem>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="text-xs text-muted-foreground">By category</h3>
          <ul className="grid grid-cols-2 gap-x-5 gap-y-3">
            {byCategory.map((g) => (
              <GroupItem key={g.key} group={g} href={`/questions?category=${g.key}`}>
                {categoryLabel(g.key)}
              </GroupItem>
            ))}
          </ul>
        </div>

        <Legend />
      </div>
    </section>
  );
}

/** A group's name (linking to the filtered list), its solved count, and one square per question. */
function GroupItem({ group, href, children }: { group: ProgressGroup<string>; href: string; children: ReactNode }) {
  return (
    <li className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <Link
          href={href}
          className="inline-flex min-w-0 items-center gap-1.5 truncate underline-offset-4 outline-none hover:underline focus-visible:underline"
        >
          {children}
        </Link>
        <SolvedCount group={group} />
      </div>
      <Squares questions={group.questions} />
    </li>
  );
}

function SolvedCount({ group }: { group: ProgressGroup<string> }) {
  return (
    <span className="text-muted-foreground tabular-nums" aria-label={`${group.solved} of ${group.total} solved`}>
      <span className="font-medium text-foreground">{group.solved}</span>/{group.total}
    </span>
  );
}

function Squares({ questions }: { questions: QuestionStatusItem[] }) {
  return (
    <div className="flex flex-wrap gap-[3px]" aria-hidden>
      {questions.map((q) => {
        const revisit = q.status === "solved" && needsRevisit(q.quality);
        return (
          <Tooltip key={q.slug}>
            <TooltipTrigger
              render={
                <Link
                  href={questionHref(q.slug)}
                  tabIndex={-1}
                  className={cn(
                    "block size-2.5 rounded-[2px] transition-transform hover:scale-125 motion-reduce:transition-none",
                    revisit ? REVISIT_FILL : STATUS_FILL[q.status],
                  )}
                />
              }
            />
            <TooltipContent side="top" className="flex-col items-start gap-0.5">
              <span className="font-medium">{q.title}</span>
              <span className="opacity-70">
                {[
                  statusLabel(q.status),
                  q.quality &&
                    `${q.quality.bestVerdict ? verdictLabel(q.quality.bestVerdict) + " " : ""}${Math.round(q.quality.bestScore)}`,
                  revisit && "Revisit",
                  openAttemptsNote(q.status, q.openAttempts),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

const LEGEND: QuestionStatus[] = ["solved", "in-progress", "not-started"];

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
      {LEGEND.map((s) => (
        <li key={s} className="inline-flex items-center gap-1.5">
          <span className={cn("size-2.5 rounded-[2px]", STATUS_FILL[s])} aria-hidden />
          {statusLabel(s)}
        </li>
      ))}
      <li className="inline-flex items-center gap-1.5" title="Solved, best evaluation below Hire or under 60">
        <span className={cn("size-2.5 rounded-[2px]", REVISIT_FILL)} aria-hidden />
        Revisit
      </li>
    </ul>
  );
}
