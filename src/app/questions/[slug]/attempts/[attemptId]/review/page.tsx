import { ChevronRightIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { EvaluationResult } from "@/components/attempts/evaluation-result";
import { QuestionNotFound } from "@/components/questions/question-not-found";
import { DifficultyBadge } from "@/components/questions/difficulty-badge";
import { StartAttemptButton } from "@/components/questions/start-attempt-button";
import { RefreshOnReturn } from "@/components/refresh-on-return";
import { DebriefPanel } from "@/components/review/debrief-panel";
import { DiagramCompare } from "@/components/review/diagram-compare";
import { EvaluationPanel } from "@/components/review/evaluation-panel";
import { FollowUps } from "@/components/review/follow-ups";
import { InterviewTranscript } from "@/components/review/interview-transcript";
import { KeypointChecklist } from "@/components/review/keypoint-checklist";
import { ReferenceSolution } from "@/components/review/reference-solution";
import { pickReferenceSections } from "@/components/review/reference-tabs";
import { ReviewNav } from "@/components/review/review-nav";
import { YourNotes } from "@/components/review/your-notes";
import { Skeleton } from "@/components/ui/skeleton";
import { getAttempt, getScene, isValidAttemptId, listAttempts } from "@/lib/attempts/store";
import { extractGraph } from "@/lib/canvas/extract";
import { keyPointHints } from "@/lib/canvas/signals";
import { getQuestion } from "@/lib/content/load";
import { getEvaluationState, getFollowUps } from "@/lib/evaluation/runner";
import { runContext } from "@/lib/evaluation/run-context";
import { lastOutcome } from "@/lib/evaluation/stale";
import { evaluationView } from "@/lib/evaluation/view";
import { formatDateTime, formatDuration, isOverTimeLimit } from "@/lib/format";
import { getConversationState } from "@/lib/interview/runner";
import { getConversation } from "@/lib/interview/store";
import type { ChatMessage, ConversationState } from "@/lib/interview/types";
import { isEmptyAttempt } from "@/lib/review/empty-attempt";
import { reviewSection } from "@/lib/review/sections";
import { attemptHref, questionHref } from "@/lib/routes";
import { getSettings } from "@/lib/settings";
import { cn } from "@/lib/utils";

/** Content is the same for every request. */
async function loadQuestion(slug: string) {
  "use cache";
  return getQuestion(slug);
}

/** What was said in the interview. An unreadable thread doesn't keep the review from showing: none is shown. */
async function loadInterview(slug: string, attemptId: string): Promise<ChatMessage[]> {
  try {
    return await getConversation(slug, attemptId, "interview");
  } catch (err) {
    console.error(`review ${slug}/${attemptId}: could not read the interview: ${(err as Error).message}`);
    return [];
  }
}

/** The debrief so far, with the reply running for it (after a reload mid-reply). Unreadable: it starts empty. */
async function loadDebrief(slug: string, attemptId: string): Promise<ConversationState> {
  try {
    return await getConversationState(slug, attemptId, "debrief");
  } catch (err) {
    console.error(`review ${slug}/${attemptId}: could not read the debrief: ${(err as Error).message}`);
    return { messages: [], pending: null, error: null };
  }
}

export async function generateMetadata({
  params,
}: PageProps<"/questions/[slug]/attempts/[attemptId]/review">): Promise<Metadata> {
  const question = await loadQuestion((await params).slug);
  return { title: question ? `Review: ${question.title}` : "Question not found" };
}

export default function ReviewPage({ params }: PageProps<"/questions/[slug]/attempts/[attemptId]/review">) {
  return (
    // Wide: the sidebar is a rail here (see sidebar-rail.ts), so the comparison gets the room.
    <div className="mx-auto w-full max-w-screen-2xl px-6 py-8 lg:px-10">
      <Suspense fallback={<ReviewSkeleton />}>
        <Review params={params} />
      </Suspense>
    </div>
  );
}

async function Review({ params }: Pick<PageProps<"/questions/[slug]/attempts/[attemptId]/review">, "params">) {
  const { slug, attemptId } = await params;
  const question = await loadQuestion(slug);
  // An unknown question is not an unknown attempt.
  if (!question) return <QuestionNotFound />;
  if (!isValidAttemptId(attemptId)) notFound();

  // The attempt, its drawing, its siblings (for its number) and its evaluation are read per request.
  await connection();
  const attempt = await getAttempt(slug, attemptId);
  if (!attempt) notFound();
  // Only a finished attempt has a review; an open one carries on in the workspace.
  if (attempt.status !== "finished") redirect(attemptHref(slug, attemptId));
  const [scene, attempts, evaluation, settings, interview] = await Promise.all([
    getScene(slug, attemptId),
    listAttempts(slug),
    getEvaluationState(slug, attemptId),
    getSettings(),
    loadInterview(slug, attemptId),
  ]);
  // Only the latest run's result counts, once that run is done. The debrief goes on about the result
  // there is: the current one, or the one before a new run while it runs (on hold) or after it failed.
  const { current, previous } = evaluationView(evaluation);
  const discussed = current ?? previous;
  const [followUps, debrief] = await Promise.all([
    current ? getFollowUps(slug, attemptId) : [],
    discussed ? loadDebrief(slug, attemptId) : null,
  ]);

  // Newest first, so the first attempt ever made is number 1.
  const index = attempts.findIndex((a) => a.id === attempt.id);
  const number = index === -1 ? null : attempts.length - index;
  const hints = keyPointHints(question.keyPoints, extractGraph(scene?.elements ?? []));
  const overLimit = isOverTimeLimit(attempt.elapsedSeconds, question.timeLimitMinutes);
  const attemptName = number ? `Attempt ${number}` : "Attempt";

  return (
    <>
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[13px] text-muted-foreground">
        <Link href="/questions" className="underline-offset-4 hover:text-foreground hover:underline">
          Questions
        </Link>
        <ChevronRightIcon className="size-3.5 shrink-0" aria-hidden />
        <Link href={questionHref(slug)} className="truncate underline-offset-4 hover:text-foreground hover:underline">
          {question.title}
        </Link>
        <ChevronRightIcon className="size-3.5 shrink-0" aria-hidden />
        <span aria-current="page" className="shrink-0">
          {attemptName} review
        </span>
      </nav>

      <header className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-balance">{question.title}</h1>
          <dl className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px]">
            <Meta label="Difficulty">
              <DifficultyBadge difficulty={question.difficulty} />
            </Meta>
            <Meta label="Finished">
              {formatDateTime(attempt.finishedAt ?? attempt.updatedAt)}
            </Meta>
            <Meta label="Time">
              <span className="tabular-nums">
                <span
                  className={cn(overLimit && "font-medium text-amber-700 dark:text-amber-400")}
                  title={overLimit ? `Over the ${question.timeLimitMinutes}-minute limit` : undefined}
                >
                  {formatDuration(attempt.elapsedSeconds)}
                </span>
                <span className="text-muted-foreground"> of {question.timeLimitMinutes} min</span>
              </span>
            </Meta>
            {/* The score, also while a re-run runs or after it failed ("Evaluation failed · previous 72"). */}
            {evaluation.summary && lastOutcome(evaluation.summary) && (
              <Meta label="Evaluation">
                <EvaluationResult evaluation={evaluation.summary} />
              </Meta>
            )}
          </dl>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <StartAttemptButton
            slug={slug}
            fromAttemptId={attempt.id}
            variant="outline"
            title="Start a new attempt from a copy of this diagram, these notes and the clarifying questions you revealed"
          >
            Edit as new attempt
          </StartAttemptButton>
        </div>
      </header>

      <ReviewNav attemptId={attempt.id} omit={interview.length ? [] : ["interview"]} />

      <div {...reviewSection(attempt.id, "evaluation", "mt-6")}>
        <EvaluationPanel
          slug={slug}
          attemptId={attempt.id}
          state={evaluation}
          settings={settings}
          timeoutMs={runContext().timeoutMs}
          empty={isEmptyAttempt(scene?.elements, attempt.notes, interview)}
          debrief={
            discussed &&
            debrief && (
              // A new result is a fresh start from the server's state (a run's outcome can come with a
              // reply recorded meanwhile); while a run goes on, the discussion stays as it is.
              <DebriefPanel key={discussed.sessionId} slug={slug} attemptId={attempt.id} initial={debrief} />
            )
          }
        >
          {current && (
            <FollowUps
              key={current.sessionId}
              slug={slug}
              attemptId={attempt.id}
              sessionId={current.sessionId}
              followUps={followUps}
            />
          )}
        </EvaluationPanel>
      </div>

      {interview.length > 0 && (
        <div {...reviewSection(attempt.id, "interview", "mt-10")}>
          <InterviewTranscript messages={interview} />
        </div>
      )}

      <div {...reviewSection(attempt.id, "compare", "mt-10")}>
        <DiagramCompare scene={scene} graph={question.graph} />
      </div>

      <div className="mt-12 grid items-start gap-x-10 gap-y-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div {...reviewSection(attempt.id, "key-points")}>
          <KeypointChecklist
            // Next keeps a left page alive and may show it again with fresh server data: a self-check
            // changed since (in another tab) starts the list over from the stored ticks.
            key={JSON.stringify(attempt.selfCheck)}
            slug={slug}
            attemptId={attempt.id}
            keyPoints={question.keyPoints}
            selfCheck={attempt.selfCheck}
            hints={hints}
            evaluation={current && { keyPoints: current.keyPoints }}
          />
        </div>
        <div {...reviewSection(attempt.id, "notes")}>
          <YourNotes notes={attempt.notes} />
        </div>
      </div>

      <div {...reviewSection(attempt.id, "reference", "mt-14")}>
        <ReferenceSolution
          problem={question.sections.Problem}
          clarifyingQuestions={question.clarifyingQuestions}
          sections={pickReferenceSections(question.sections)}
          followUpQuestions={question.followUpQuestions}
        />
      </div>

      {/* Back (or Change → Settings → Back) shows this page again: re-read the evaluation, its follow-ups,
          the self-check and the settings, which may have changed elsewhere meanwhile. */}
      <RefreshOnReturn />
    </>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-center">{children}</dd>
    </div>
  );
}

function ReviewSkeleton() {
  return (
    <div aria-busy aria-label="Loading review">
      <Skeleton className="h-4 w-72" />
      <Skeleton className="mt-5 h-7 w-96 max-w-full" />
      <Skeleton className="mt-3 h-4 w-[30rem] max-w-full" />
      <Skeleton className="mt-10 h-4 w-48" />
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Skeleton className="h-[max(22rem,calc(100dvh_-_9rem))] rounded-xl" />
        <Skeleton className="h-[max(22rem,calc(100dvh_-_9rem))] rounded-xl" />
      </div>
    </div>
  );
}
