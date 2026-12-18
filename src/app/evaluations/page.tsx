import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { EvaluationResult, Score, VerdictBadge } from "@/components/attempts/evaluation-result";
import { RefreshOnReturn } from "@/components/refresh-on-return";
import { RelativeTime } from "@/components/relative-time";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listAttempts } from "@/lib/attempts/store";
import { getAllQuestions } from "@/lib/content/load";
import { runContext } from "@/lib/evaluation/run-context";
import { listEvaluations } from "@/lib/evaluations/list";
import { reviewHref } from "@/lib/routes";

export const metadata: Metadata = { title: "Evaluations" };

export default function EvaluationsPage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-8 lg:px-10">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Evaluations</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every interviewer evaluation, newest first. Open one to read the feedback and answer its follow-up questions.
        </p>
      </header>
      <Suspense fallback={<EvaluationsSkeleton />}>
        <Evaluations />
      </Suspense>
    </div>
  );
}

/** Per request: evaluations finish while the app runs. `now` anchors the relative dates. */
async function loadRows() {
  await connection();
  const [questions, attempts] = await Promise.all([getAllQuestions(), listAttempts()]);
  const ctx = runContext();
  return { now: ctx.now, rows: listEvaluations(questions, attempts, ctx) };
}

async function Evaluations() {
  const { now, rows } = await loadRows();

  if (rows.length === 0) {
    return (
      <>
        <RefreshOnReturn />
        <div className="rounded-xl border border-dashed px-5 py-5">
          <p className="text-sm font-medium">No evaluations yet</p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Pick a question from{" "}
            <Link href="/questions" className="font-medium text-foreground underline underline-offset-4">
              Questions
            </Link>{" "}
            and finish an attempt, then ask the interviewer for an evaluation on its review page.
          </p>
        </div>
      </>
    );
  }

  return (
    <>
      <RefreshOnReturn />
      <div className="overflow-hidden rounded-xl border">
        <Table aria-label="Evaluations" className="table-fixed">
          <TableHeader className="bg-muted/40">
            <TableRow className="text-xs hover:bg-transparent [&>th]:h-9 [&>th]:font-medium [&>th]:text-muted-foreground">
              <TableHead className="pl-4">Question</TableHead>
              <TableHead className="w-28">Date</TableHead>
              <TableHead className="w-44 xl:w-52">Score</TableHead>
              <TableHead className="w-32">Verdict</TableHead>
              <TableHead className="w-28 pr-4 xl:w-40">Model</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const { evaluation } = row;
              const done = evaluation.status === "done";
              // A re-run that is running or failed: its verdict and model are the previous run's, muted.
              const last = done ? undefined : evaluation.last;
              return (
                <TableRow key={`${row.slug}/${row.attemptId}`} className="relative text-[13px]">
                  <TableCell className="truncate pl-4">
                    <Link
                      href={reviewHref(row.slug, row.attemptId)}
                      className="font-medium underline-offset-4 outline-none after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:after:ring-2 focus-visible:after:ring-ring/60 focus-visible:after:ring-inset"
                    >
                      {row.questionTitle}
                    </Link>
                    <span className="ml-2 text-muted-foreground">Attempt {row.attemptNumber}</span>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    <RelativeTime iso={row.date} now={now} />
                  </TableCell>
                  <TableCell>
                    {done && evaluation.score !== undefined ? (
                      <Score score={Math.round(evaluation.score)} />
                    ) : (
                      <EvaluationResult evaluation={evaluation} />
                    )}
                  </TableCell>
                  <TableCell>
                    {done && evaluation.verdict ? (
                      <VerdictBadge verdict={evaluation.verdict} />
                    ) : last?.verdict ? (
                      <span title="The previous evaluation's verdict" className="opacity-55">
                        <VerdictBadge verdict={last.verdict} />
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="truncate pr-4 text-muted-foreground">
                    {done ? (
                      (evaluation.model ?? "—")
                    ) : last?.model ? (
                      <span title="The previous evaluation's model" className="opacity-70">
                        {last.model}
                      </span>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

function EvaluationsSkeleton() {
  return (
    <div aria-busy aria-label="Loading evaluations" className="flex flex-col gap-2">
      <Skeleton className="h-9 rounded-xl" />
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-10 rounded-md" />
      ))}
    </div>
  );
}
