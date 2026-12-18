import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ProgressByCategory } from "@/components/dashboard/progress-by-category";
import { ContinueCard, RecentEvaluations } from "@/components/dashboard/recent-activity";
import { RevisitPanel, WeakestAreasPanel } from "@/components/dashboard/quality-panels";
import { StatsCards } from "@/components/dashboard/stats-cards";
import { QuestionTable, QuestionTableSkeleton } from "@/components/questions/question-table";
import { RefreshOnReturn } from "@/components/refresh-on-return";
import { Skeleton } from "@/components/ui/skeleton";
import { getAllQuestions, toSummary } from "@/lib/content/load";
import { computeProgress } from "@/lib/attempts/progress";
import { listAttempts } from "@/lib/attempts/store";
import { revisitList } from "@/lib/dashboard/quality";
import { computeDashboardStats } from "@/lib/dashboard/stats";
import { latestEvaluatedAttempts, weakestAreas } from "@/lib/dashboard/weakest";
import { getEvaluation } from "@/lib/evaluation/runner";
import { sortCatalog, toQuestionRows } from "@/lib/questions/filters";

// The layout's title template only applies to nested segments, not to this page.
export const metadata: Metadata = { title: { absolute: "Dashboard · System Design Lab" } };

export default function DashboardPage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-8 lg:px-10">
      <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
      <Suspense fallback={<DashboardSkeleton />}>
        <Dashboard />
      </Suspense>
    </div>
  );
}

/**
 * Per request: attempts change while the app runs. Every attempt file is read once; stats and table rows
 * both derive from that one list. `now` anchors every relative date on the page.
 */
async function loadDashboard() {
  await connection();
  const [questions, attempts] = await Promise.all([getAllQuestions(), listAttempts()]);
  const summaries = sortCatalog(questions.map(toSummary));
  const stats = computeDashboardStats(summaries, attempts);
  // Weakest areas: the dimension scores of each question's latest evaluation (they live in evaluation.json).
  const known = new Set(summaries.map((q) => q.slug));
  const latest = latestEvaluatedAttempts(attempts).filter((a) => known.has(a.slug));
  const results = (await Promise.all(latest.map((a) => getEvaluation(a.slug, a.id)))).filter((r) => r !== null);
  return {
    now: Date.now(),
    stats,
    rows: toQuestionRows(summaries, computeProgress(attempts)),
    revisit: revisitList(summaries, stats.quality),
    weakest: weakestAreas(results),
  };
}

async function Dashboard() {
  const { now, stats, rows, revisit, weakest } = await loadDashboard();

  return (
    <>
      <RefreshOnReturn />
      <StatsCards stats={stats} />
      <div className="grid gap-x-6 gap-y-8 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-8">
          <ContinueCard stats={stats} now={now} />
          <div className="grid items-start gap-x-6 gap-y-8 md:grid-cols-2">
            <RevisitPanel items={revisit} />
            <WeakestAreasPanel areas={weakest} />
          </div>
          <RecentEvaluations items={stats.recentEvaluations} now={now} />
        </div>
        <ProgressByCategory byDifficulty={stats.byDifficulty} byCategory={stats.byCategory} />
      </div>
      <section aria-labelledby="questions-heading" className="mt-2 flex flex-col gap-3">
        <h2 id="questions-heading" className="text-sm font-medium">
          Questions
        </h2>
        <QuestionTable rows={rows} quality={stats.quality} now={now} />
      </section>
    </>
  );
}

function DashboardSkeleton() {
  return (
    <>
      <Skeleton className="h-[94px] rounded-xl" />
      <div className="grid gap-x-6 gap-y-8 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex flex-col gap-8">
          <Skeleton className="h-32 rounded-xl" />
          <Skeleton className="h-36 rounded-xl" />
          <Skeleton className="h-44 rounded-xl" />
        </div>
        <Skeleton className="h-96 rounded-xl" />
      </div>
      <QuestionTableSkeleton />
    </>
  );
}
