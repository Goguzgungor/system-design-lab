import { ChevronRightIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense, type ReactNode } from "react";
import { Score } from "@/components/attempts/evaluation-result";
import { Markdown } from "@/components/markdown/markdown";
import { AttemptsTable, type AttemptRow } from "@/components/questions/attempts-table";
import { DifficultyBadge } from "@/components/questions/difficulty-badge";
import { QuestionStatusLabel } from "@/components/questions/question-status";
import { StartAttemptButton } from "@/components/questions/start-attempt-button";
import { RefreshOnReturn } from "@/components/refresh-on-return";
import { RelativeTime } from "@/components/relative-time";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { computeProgress } from "@/lib/attempts/progress";
import { computeQuality } from "@/lib/dashboard/quality";
import { listAttempts } from "@/lib/attempts/store";
import { getAllQuestions, getQuestion, toSummary } from "@/lib/content/load";
import { runContext } from "@/lib/evaluation/run-context";
import { settledSummary } from "@/lib/evaluation/stale";
import { categoryLabel } from "@/lib/labels";
import { attemptHref } from "@/lib/routes";

export async function generateStaticParams() {
  return (await getAllQuestions()).map((q) => ({ slug: q.slug }));
}

/** Content is the same for every request, so the header and problem belong to the static shell. */
async function loadQuestion(slug: string) {
  "use cache";
  const question = await getQuestion(slug);
  return question && { ...toSummary(question), problem: question.sections.Problem };
}

/** Attempts are read per request (only this question's); shared by the boundaries below within one render. */
const loadAttempts = cache(async (slug: string) => {
  await connection();
  const attempts = await listAttempts(slug);
  const ctx = runContext();
  return { attempts, progress: computeProgress(attempts)[slug], quality: computeQuality(attempts)[slug], now: ctx.now, ctx };
});

export async function generateMetadata({ params }: PageProps<"/questions/[slug]">): Promise<Metadata> {
  const question = await loadQuestion((await params).slug);
  return { title: question?.title ?? "Question not found" };
}

// The slug is read inside Suspense so every link to this route shares one prefetched app shell.
export default function QuestionPage({ params }: PageProps<"/questions/[slug]">) {
  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-8 lg:px-10">
      <Suspense fallback={<OverviewSkeleton />}>
        <QuestionOverview params={params} />
      </Suspense>
    </div>
  );
}

async function QuestionOverview({ params }: Pick<PageProps<"/questions/[slug]">, "params">) {
  const { slug } = await params;
  const question = await loadQuestion(slug);
  if (!question) notFound();

  return (
    <>
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[13px] text-muted-foreground">
        <Link href="/questions" className="underline-offset-4 hover:text-foreground hover:underline">
          Questions
        </Link>
        <ChevronRightIcon className="size-3.5" aria-hidden />
        <span aria-current="page" className="truncate">
          {question.title}
        </span>
      </nav>

      <header className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-balance">{question.title}</h1>
          <p className="mt-2 max-w-2xl text-[15px] text-muted-foreground">{question.summary}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Suspense fallback={<Skeleton className="h-8 w-40" />}>
            <HeaderActions slug={slug} />
          </Suspense>
        </div>
      </header>

      <div className="mt-8 grid gap-x-12 gap-y-8 xl:grid-cols-[minmax(0,1fr)_15rem]">
        <aside aria-label="Details" className="xl:col-start-2 xl:row-start-1">
          <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-3 text-[13px] sm:grid-cols-[6.5rem_minmax(0,1fr)_6.5rem_minmax(0,1fr)] xl:grid-cols-[6.5rem_minmax(0,1fr)]">
            <Property label="Difficulty">
              <DifficultyBadge difficulty={question.difficulty} />
            </Property>
            <Property label="Category">
              <Link
                href={`/questions?category=${question.category}`}
                className="underline-offset-4 hover:underline"
              >
                {categoryLabel(question.category)}
              </Link>
            </Property>
            <Property label="Time limit">
              <span className="tabular-nums">{question.timeLimitMinutes} min</span>
            </Property>
            <Suspense
              fallback={
                <>
                  <Property label="Status">
                    <Skeleton className="h-4 w-20" />
                  </Property>
                  <Property label="Best score">
                    <Skeleton className="h-4 w-12" />
                  </Property>
                </>
              }
            >
              <ProgressProperties slug={slug} />
            </Suspense>
            {/* Tags name the approach, so they wait for a finished attempt. */}
            <Suspense fallback={null}>
              <TopicsProperty slug={slug} tags={question.tags} />
            </Suspense>
          </dl>
        </aside>

        <div className="flex min-w-0 flex-col gap-10 xl:col-start-1 xl:row-start-1">
          <section aria-labelledby="problem-heading">
            <h2 id="problem-heading" className="text-sm font-medium text-muted-foreground">
              Problem
            </h2>
            <Markdown source={question.problem} className="mt-3 max-w-[68ch] text-[15px] leading-7" />
          </section>

          <section aria-labelledby="attempts-heading" className="flex flex-col gap-3">
            <h2 id="attempts-heading" className="text-sm font-medium text-muted-foreground">
              Attempts
            </h2>
            <Suspense fallback={<Skeleton className="h-28 rounded-xl" />}>
              <Attempts slug={slug} timeLimitMinutes={question.timeLimitMinutes} />
            </Suspense>
          </section>
        </div>
      </div>
    </>
  );
}

function OverviewSkeleton() {
  return (
    <div aria-busy aria-label="Loading question">
      <Skeleton className="h-4 w-56" />
      <Skeleton className="mt-5 h-7 w-96 max-w-full" />
      <Skeleton className="mt-3 h-4 w-[36rem] max-w-full" />
      <div className="mt-10 grid gap-x-12 gap-y-8 xl:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-full max-w-[68ch]" />
          <Skeleton className="h-4 w-full max-w-[68ch]" />
          <Skeleton className="h-4 w-2/3" />
        </div>
        <Skeleton className="h-48 rounded-xl" />
      </div>
    </div>
  );
}

function Property({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "col-span-full grid grid-cols-subgrid items-start" : "contents"}>
      <dt className="py-0.5 text-muted-foreground">{label}</dt>
      <dd className={wide ? "min-w-0 py-0.5 sm:col-span-3 xl:col-span-1" : "min-w-0 py-0.5"}>{children}</dd>
    </div>
  );
}

async function HeaderActions({ slug }: { slug: string }) {
  const { attempts } = await loadAttempts(slug);
  const open = attempts
    .filter((a) => a.status === "in-progress")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!open) return <StartAttemptButton slug={slug} />;
  return (
    <>
      <StartAttemptButton slug={slug} variant="outline" />
      <Link href={attemptHref(slug, open.id)} className={buttonVariants()}>
        Resume attempt
      </Link>
    </>
  );
}

async function ProgressProperties({ slug }: { slug: string }) {
  const { progress, quality, now } = await loadAttempts(slug);
  return (
    <>
      <Property label="Status">
        <QuestionStatusLabel status={progress?.status ?? "not-started"} quality={quality} openAttempts={progress?.openAttempts} />
        {progress?.lastActivity && (
          <span className="mt-0.5 block text-xs text-muted-foreground">
            Last activity <RelativeTime iso={progress.lastActivity} now={now} />
          </span>
        )}
      </Property>
      <Property label="Best score">
        {quality ? (
          <Score score={Math.round(quality.bestScore)} />
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </Property>
    </>
  );
}

async function TopicsProperty({ slug, tags }: { slug: string; tags: string[] }) {
  const { progress } = await loadAttempts(slug);
  if (!progress || progress.finished === 0 || tags.length === 0) return null;
  return (
    <Property label="Topics" wide>
      <ul className="flex flex-wrap gap-1">
        {tags.map((tag) => (
          <li key={tag} className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            {tag}
          </li>
        ))}
      </ul>
    </Property>
  );
}

async function Attempts({ slug, timeLimitMinutes }: { slug: string; timeLimitMinutes: number }) {
  const { attempts, now, ctx } = await loadAttempts(slug);
  // Only what the table shows goes to the client, not every attempt's notes. A run that can no longer
  // finish (it died with an earlier server) reads as failed, as on the review page.
  const rows = attempts.map(
    ({ id, status, createdAt, elapsedSeconds, evaluation, finishedEmpty }): AttemptRow => ({
      id,
      status,
      createdAt,
      elapsedSeconds,
      ...(evaluation && { evaluation: settledSummary(evaluation, ctx) }),
      ...(finishedEmpty && { finishedEmpty }),
    }),
  );
  return (
    <>
      <RefreshOnReturn />
      <AttemptsTable slug={slug} attempts={rows} timeLimitMinutes={timeLimitMinutes} now={now} />
    </>
  );
}
