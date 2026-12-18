import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { QuestionTable, QuestionTableSkeleton } from "@/components/questions/question-table";
import { RefreshOnReturn } from "@/components/refresh-on-return";
import { getProgress } from "@/lib/attempts/store";
import { getAllQuestions, toSummary } from "@/lib/content/load";
import { sortCatalog, toQuestionRows } from "@/lib/questions/filters";

export const metadata: Metadata = { title: "Questions" };

export default function QuestionsPage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-8 lg:px-10">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Questions</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          The full catalog, easiest first. Open one to read the problem and start an attempt.
        </p>
      </header>
      <Suspense fallback={<QuestionTableSkeleton rows={12} />}>
        <Questions />
      </Suspense>
    </div>
  );
}

/** Per request: statuses change while the app runs. `now` anchors the relative dates. */
async function loadRows() {
  await connection();
  const [questions, progress] = await Promise.all([getAllQuestions(), getProgress()]);
  return { now: Date.now(), rows: toQuestionRows(sortCatalog(questions.map(toSummary)), progress) };
}

async function Questions() {
  const { now, rows } = await loadRows();
  return (
    <>
      <RefreshOnReturn />
      <QuestionTable rows={rows} now={now} />
    </>
  );
}
