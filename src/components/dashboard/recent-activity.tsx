import Link from "next/link";
import type { ReactNode } from "react";
import { Score, VerdictBadge } from "@/components/attempts/evaluation-result";
import { DifficultyBadge } from "@/components/questions/difficulty-badge";
import { StartAttemptButton } from "@/components/questions/start-attempt-button";
import { RelativeTime } from "@/components/relative-time";
import { buttonVariants } from "@/components/ui/button";
import type { AttemptWithQuestion, DashboardStats } from "@/lib/dashboard/stats";
import { isOverTimeLimit } from "@/lib/format";
import { categoryLabel } from "@/lib/labels";
import { attemptHref, questionHref, reviewHref } from "@/lib/routes";
import { cn } from "@/lib/utils";

function SectionHeading({ id, children, action }: { id: string; children: string; action?: ReactNode }) {
  return (
    <div className="flex h-6 items-center justify-between gap-3">
      <h2 id={id} className="text-sm font-medium">
        {children}
      </h2>
      {action}
    </div>
  );
}

/** The latest in-progress attempt; with none open, the next question not yet tried. */
export function ContinueCard({
  stats: { continueAttempt, openAttempts, openQuestions, upNext },
  now,
}: {
  stats: Pick<DashboardStats, "continueAttempt" | "openAttempts" | "openQuestions" | "upNext">;
  now: number;
}) {
  return (
    <section aria-labelledby="continue-heading" className="flex flex-col gap-3">
      <SectionHeading
        id="continue-heading"
        action={
          // Only worth a link when there is more open work than the card shows. The count matches the list it opens.
          openAttempts > 1 && (
            <Link
              href="/questions?status=open&sort=-activity"
              className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              {openQuestions} open {openQuestions === 1 ? "question" : "questions"}
            </Link>
          )
        }
      >
        {continueAttempt ? "Continue" : "Up next"}
      </SectionHeading>
      {continueAttempt ? (
        <OpenAttempt item={continueAttempt} now={now} />
      ) : upNext ? (
        <div className="flex flex-col gap-3 rounded-xl border px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-[13px] text-muted-foreground">Nothing in progress. The next question you haven&apos;t tried:</p>
            <Link
              href={questionHref(upNext.slug)}
              className="mt-1.5 block truncate text-[15px] font-medium underline-offset-4 hover:underline"
            >
              {upNext.title}
            </Link>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
              <DifficultyBadge difficulty={upNext.difficulty} />
              <span>{categoryLabel(upNext.category)}</span>
              <span className="tabular-nums">{upNext.timeLimitMinutes} min</span>
            </div>
          </div>
          <StartAttemptButton slug={upNext.slug} className="self-start sm:self-center">
            Start attempt
          </StartAttemptButton>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed px-4 py-4 text-[13px] text-muted-foreground">
          Every question has at least one finished attempt. Pick one below to practise it again.
        </div>
      )}
    </section>
  );
}

function OpenAttempt({ item: { attempt, question }, now }: { item: AttemptWithQuestion; now: number }) {
  const limit = question.timeLimitMinutes;
  const used = Math.floor(attempt.elapsedSeconds / 60);
  const over = isOverTimeLimit(attempt.elapsedSeconds, limit);
  return (
    <div className="flex flex-col gap-3.5 rounded-xl border px-4 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link
            href={questionHref(question.slug)}
            className="block truncate text-[15px] font-medium underline-offset-4 hover:underline"
          >
            {question.title}
          </Link>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
            <DifficultyBadge difficulty={question.difficulty} />
            <span>
              Started <RelativeTime iso={attempt.createdAt} now={now} />
            </span>
            <span>
              Last saved <RelativeTime iso={attempt.updatedAt} now={now} />
            </span>
          </div>
        </div>
        <Link
          href={attemptHref(question.slug, attempt.id)}
          className={cn(buttonVariants(), "self-start")}
        >
          Resume
        </Link>
      </div>
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <div
          role="meter"
          aria-label="Time used"
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(used, limit)}
          className="h-1 flex-1 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn("h-full rounded-full", over ? "bg-amber-500" : "bg-blue-500")}
            style={{ width: `${Math.min(100, (attempt.elapsedSeconds / (limit * 60)) * 100)}%` }}
          />
        </div>
        <span className={cn("tabular-nums", over && "text-amber-700 dark:text-amber-400")}>
          {used} of {limit} min
        </span>
      </div>
    </div>
  );
}

/** The latest finished evaluations, each linking to its review. */
export function RecentEvaluations({ items, now }: { items: AttemptWithQuestion[]; now: number }) {
  return (
    <section aria-labelledby="evaluations-heading" className="flex flex-col gap-3">
      <SectionHeading
        id="evaluations-heading"
        action={
          items.length > 0 && (
            <Link
              href="/evaluations"
              className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              All evaluations
            </Link>
          )
        }
      >
        Recent evaluations
      </SectionHeading>
      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-4">
          <p className="text-[13px] font-medium">No evaluations yet</p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Finish an attempt, then ask for an interviewer evaluation from its review page. Scores and verdicts
            show up here.
          </p>
        </div>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {items.map(({ attempt, question }) => (
            <li key={attempt.id} className="relative flex items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-muted/40">
              <Link
                href={reviewHref(question.slug, attempt.id)}
                className="min-w-0 flex-1 truncate font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring/60 focus-visible:after:ring-inset"
              >
                {question.title}
              </Link>
              {attempt.evaluation?.verdict && <VerdictBadge verdict={attempt.evaluation.verdict} />}
              {attempt.evaluation?.score !== undefined && <Score score={attempt.evaluation.score} className="w-14 text-right" />}
              <RelativeTime
                iso={attempt.evaluation?.finishedAt ?? attempt.updatedAt}
                now={now}
                className="w-16 shrink-0 text-right text-muted-foreground"
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
