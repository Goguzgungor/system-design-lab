"use client";

import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
  MessageSquareTextIcon,
  RotateCwIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { VerdictBadge } from "@/components/attempts/evaluation-result";
import { EvaluatorStatusLine, useEvaluatorStatus } from "@/components/evaluator-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useNow } from "@/hooks/use-now";
import { ApiError } from "@/lib/api/attempts-client";
import { getEvaluationStateRequest, startEvaluationRequest } from "@/lib/api/evaluation-client";
import type { Verdict } from "@/lib/attempts/types";
import { startPolling } from "@/lib/evaluation/poller";
import type {
  EvaluationResult,
  EvaluationState,
  FeedbackLanguage,
  GapSeverity,
  RubricScore,
} from "@/lib/evaluation/types";
import {
  POLL_INTERVAL_MS,
  dimensionRows,
  elapsedSeconds,
  evaluationView,
  isTakingLong,
  sortGapsBySeverity,
} from "@/lib/evaluation/view";
import { formatDateTime, formatElapsedSeconds } from "@/lib/format";
import { feedbackLanguageLabel, gapSeverityLabel, rubricScoreLabel, verdictLabel } from "@/lib/labels";
import { cn } from "@/lib/utils";

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The AI interviewer's evaluation of a finished attempt: ask for one, follow a run (it polls while the
 * page is visible, so a reload or coming back picks it up), see why one failed and retry, or read the
 * result. `children` (the follow-ups) belong to the server's current result and show only with it.
 *
 * The latest run's status decides what is shown: a result from an earlier run appears only as the
 * previous evaluation of a failed run, never as the current one.
 */
export function EvaluationPanel({
  slug,
  attemptId,
  state: serverState,
  settings,
  children,
}: {
  slug: string;
  attemptId: string;
  /** From the server render; newer server data (after a refresh) replaces what the panel shows. */
  state: EvaluationState;
  /** What a new evaluation would use. */
  settings: { evaluatorModel: string; feedbackLanguage: FeedbackLanguage };
  children?: ReactNode;
}) {
  const router = useRouter();
  const headingId = useId();
  const [state, setState] = useState(serverState);
  const [shownServerState, setShownServerState] = useState(serverState);
  if (serverState !== shownServerState) {
    setShownServerState(serverState);
    setState(serverState);
  }
  const view = evaluationView(state);
  const serverSessionId = evaluationView(serverState).current?.sessionId;
  const evaluator = useEvaluatorStatus();
  const unavailable = evaluator?.available === false;
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Leaving the page (Next keeps it hidden for Back) closes the confirmation.
  useLayoutEffect(() => () => setConfirmOpen(false), []);

  // Announce each run's end once, from the poll that saw it.
  const announcedRef = useRef<string | null>(null);

  // Follow a running evaluation while the page is shown: effects clean up when Next hides the page,
  // which stops polling; showing it again starts over with a poll at once.
  useEffect(() => {
    if (view.phase !== "running") return;
    const poller = startPolling({
      intervalMs: POLL_INTERVAL_MS,
      isHidden: () => document.visibilityState === "hidden",
      poll: async (signal) => {
        const next = await getEvaluationStateRequest(slug, attemptId, signal);
        if (signal.aborted) return false;
        setState(next);
        const summary = next.summary;
        if (summary?.status === "running") return true;
        // The header's score, the key points' assessments and the follow-ups come from the server.
        router.refresh();
        if (summary && announcedRef.current !== summary.startedAt) {
          announcedRef.current = summary.startedAt;
          if (summary.status === "done") {
            toast.success("The interviewer's evaluation is ready", {
              description:
                summary.score !== undefined && summary.verdict
                  ? `${summary.score}/100 · ${verdictLabel(summary.verdict)}`
                  : undefined,
            });
          } else {
            toast.error("The evaluation failed", { description: summary.error });
          }
        }
        return false;
      },
    });
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") poller.wake();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      poller.stop();
    };
  }, [view.phase, slug, attemptId, router]);

  async function start() {
    setConfirmOpen(false);
    setStarting(true);
    setStartError(null);
    try {
      const summary = await startEvaluationRequest(slug, attemptId);
      // The last result stays as the previous one until this run succeeds.
      setState((current) => ({ ...current, summary }));
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Started meanwhile (another tab)? Show what the server has.
        const latest = await getEvaluationStateRequest(slug, attemptId).catch(() => null);
        if (latest) setState(latest);
        if (latest?.summary?.status === "running") return;
      }
      setStartError(errorMessage(err));
    } finally {
      setStarting(false);
    }
  }

  /** Run again: confirm first when a result would be replaced. */
  function rerun() {
    if (view.current || view.previous) setConfirmOpen(true);
    else void start();
  }

  const startDisabled = starting || unavailable;
  const startErrorNote = startError && (
    <p role="alert" className="text-[13px] text-destructive">
      Couldn&apos;t start the evaluation: {startError}
    </p>
  );

  return (
    <section aria-labelledby={headingId} data-phase={view.phase} className="rounded-xl border">
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-5 py-2.5">
        <h2 id={headingId} className="flex items-center gap-2 text-sm font-medium">
          <MessageSquareTextIcon className="size-4 text-muted-foreground" aria-hidden />
          Interviewer evaluation
        </h2>
        {view.phase === "done" && (
          <Button variant="outline" size="sm" onClick={rerun} disabled={startDisabled}>
            {starting ? <LoaderCircleIcon className="animate-spin" /> : <RotateCwIcon />}
            Run again
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-4 px-5 py-5">
        {view.phase === "never" && (
          <>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="max-w-prose">
                <p className="text-sm">
                  An AI interviewer grades your diagram and notes against the rubric and this question&apos;s key points,
                  then asks follow-up questions. It takes a minute or three; you can leave the page meanwhile.
                </p>
                <p className="mt-1.5 text-[13px] text-muted-foreground">
                  Model <span className="font-medium text-foreground">{settings.evaluatorModel}</span>, feedback in{" "}
                  {feedbackLanguageLabel(settings.feedbackLanguage)} ·{" "}
                  <Link href="/settings" className="underline underline-offset-4 hover:text-foreground">
                    Change
                  </Link>
                </p>
              </div>
              <Button onClick={() => void start()} disabled={startDisabled} className="shrink-0 self-start">
                {starting ? <LoaderCircleIcon className="animate-spin" /> : <MessageSquareTextIcon />}
                Ask the interviewer
              </Button>
            </div>
            <EvaluatorStatusLine status={evaluator} />
            {startErrorNote}
          </>
        )}

        {view.phase === "running" && view.summary && <Running startedAt={view.summary.startedAt} />}

        {view.phase === "error" && (
          <>
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertTitle>The evaluation failed</AlertTitle>
              <AlertDescription>{view.summary?.error ?? "No reason was recorded."}</AlertDescription>
            </Alert>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button onClick={rerun} disabled={startDisabled}>
                {starting ? <LoaderCircleIcon className="animate-spin" /> : <RotateCwIcon />}
                Try again
              </Button>
              <EvaluatorStatusLine status={evaluator} />
            </div>
            {startErrorNote}
            {view.previous && (
              <details className="group rounded-lg border">
                <summary className="flex cursor-pointer items-center gap-2 px-4 py-2.5 text-[13px] text-muted-foreground select-none hover:text-foreground">
                  <ChevronRightIcon className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
                  <span className="font-medium text-foreground">Previous evaluation</span>
                  <span className="tabular-nums">
                    {Math.round(view.previous.score)}/100 · {verdictLabel(view.previous.verdict)} ·{" "}
                    {formatDateTime(view.previous.createdAt)}
                  </span>
                </summary>
                <div className="border-t px-4 py-4">
                  <EvaluationReport result={view.previous} />
                </div>
              </details>
            )}
          </>
        )}

        {view.phase === "done" && (
          <>
            {/* Beside "Run again" in the header: why it is disabled, or why it didn't start. */}
            {unavailable && <EvaluatorStatusLine status={evaluator} />}
            {startErrorNote}
            {view.current ? (
              <>
                <EvaluationReport result={view.current} />
                {view.current.sessionId === serverSessionId && children}
              </>
            ) : (
              <Alert>
                <CircleAlertIcon />
                <AlertTitle>The evaluation&apos;s details couldn&apos;t be read</AlertTitle>
                <AlertDescription>
                  Its file is missing or was changed by hand. Run the evaluation again for a new one.
                </AlertDescription>
              </Alert>
            )}
          </>
        )}
      </div>

      <Dialog open={confirmOpen} onOpenChange={(open) => !starting && setConfirmOpen(open)}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Run the evaluation again?</DialogTitle>
            <DialogDescription>
              A new evaluation with {settings.evaluatorModel} replaces the {view.phase === "done" ? "current" : "previous"}{" "}
              result and your follow-up answers once it succeeds.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
            <Button onClick={() => void start()}>Run again</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function Running({ startedAt }: { startedAt: string }) {
  const now = useNow(true);
  const elapsed = now === null ? null : elapsedSeconds(startedAt, now);
  return (
    <div aria-busy="true" className="flex items-start gap-3">
      <LoaderCircleIcon
        className="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
        aria-hidden
      />
      <div className="min-w-0">
        <p role="status" className="text-sm font-medium">
          The interviewer is reviewing your attempt…
        </p>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {elapsed !== null && <span className="tabular-nums">Running for {formatElapsedSeconds(elapsed)}. </span>}
          It usually takes one to three minutes. You can leave this page; the evaluation carries on.
        </p>
        {elapsed !== null && isTakingLong(elapsed) && (
          <p className="mt-2 text-[13px] text-amber-700 dark:text-amber-400">
            Taking longer than usual. If the server restarted, this resets after 10 minutes; you can retry then.
          </p>
        )}
      </div>
    </div>
  );
}

const RING_TONE: Record<Verdict, string> = {
  "strong-hire": "stroke-emerald-500",
  hire: "stroke-emerald-500",
  "no-hire": "stroke-amber-500",
  "strong-no-hire": "stroke-rose-500",
};

const RING_RADIUS = 30;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function ScoreRing({ score, verdict }: { score: number; verdict: Verdict }) {
  const value = Math.round(Math.min(100, Math.max(0, score)));
  return (
    <div role="img" aria-label={`Score ${value} of 100`} className="relative grid size-20 shrink-0 place-items-center">
      <svg viewBox="0 0 72 72" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx="36" cy="36" r={RING_RADIUS} fill="none" strokeWidth="6" className="stroke-muted" />
        {value > 0 && (
          <circle
            cx="36"
            cy="36"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={RING_LENGTH}
            strokeDashoffset={RING_LENGTH * (1 - value / 100)}
            className={RING_TONE[verdict]}
          />
        )}
      </svg>
      <span className="text-xl leading-none font-semibold tabular-nums">{value}</span>
    </div>
  );
}

const SCORE_TONE: Record<RubricScore, string> = {
  1: "bg-rose-500",
  2: "bg-amber-500",
  3: "bg-emerald-500/70",
  4: "bg-emerald-500",
};

const SEVERITY_TONE: Record<GapSeverity, string> = {
  critical: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
  major: "bg-amber-500/12 text-amber-800 dark:text-amber-300",
  minor: "bg-muted text-muted-foreground",
};

function ReportHeading({ children }: { children: ReactNode }) {
  return <h3 className="text-[13px] font-medium">{children}</h3>;
}

/** One evaluation result: score, verdict and summary, the rubric dimensions, strengths, gaps, alternatives. */
function EvaluationReport({ result }: { result: EvaluationResult }) {
  const gaps = sortGapsBySeverity(result.gaps);
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
        <ScoreRing score={result.score} verdict={result.verdict} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <VerdictBadge verdict={result.verdict} />
            <span className="text-xs text-muted-foreground tabular-nums">
              {result.model} · {formatDateTime(result.createdAt)} · took {Math.round(result.durationMs / 1000)} s
            </span>
          </div>
          <p className="mt-2 max-w-prose text-sm leading-6 whitespace-pre-line text-pretty">{result.summary}</p>
        </div>
      </div>

      <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex flex-col gap-3">
          <ReportHeading>Rubric</ReportHeading>
          <ul className="flex flex-col gap-4">
            {dimensionRows(result).map((d) => (
              <li key={d.id}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[13px] font-medium">{d.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    <span className="font-medium text-foreground">{d.score}</span>/4 · {rubricScoreLabel(d.score)}
                  </span>
                </div>
                <div
                  role="meter"
                  aria-label={d.label}
                  aria-valuemin={1}
                  aria-valuemax={4}
                  aria-valuenow={d.score}
                  aria-valuetext={`${d.score} of 4, ${rubricScoreLabel(d.score).toLowerCase()}`}
                  className="mt-1.5 grid grid-cols-4 gap-1"
                >
                  {[1, 2, 3, 4].map((step) => (
                    <span
                      key={step}
                      className={cn("h-1.5 rounded-full", step <= d.score ? SCORE_TONE[d.score] : "bg-muted")}
                    />
                  ))}
                </div>
                <p className="mt-2 text-[13px] leading-5 whitespace-pre-line text-muted-foreground">{d.justification}</p>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-7">
          <div className="flex flex-col gap-2.5">
            <ReportHeading>Strengths</ReportHeading>
            {result.strengths.length ? (
              <ul className="flex flex-col gap-2">
                {result.strengths.map((s, i) => (
                  <li key={i} className="flex gap-2 text-[13px] leading-5">
                    <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted-foreground">None noted.</p>
            )}
          </div>

          <div className="flex flex-col gap-2.5">
            <ReportHeading>Gaps</ReportHeading>
            {gaps.length ? (
              <ul className="flex flex-col gap-3">
                {gaps.map((g, i) => (
                  <li key={i} className="text-[13px] leading-5">
                    <div className="flex items-start justify-between gap-3">
                      <span className="font-medium">{g.title}</span>
                      <span
                        className={cn(
                          "inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[11px] font-medium",
                          SEVERITY_TONE[g.severity],
                        )}
                      >
                        {gapSeverityLabel(g.severity)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-muted-foreground">{g.detail}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted-foreground">None noted.</p>
            )}
          </div>

          <div className="flex flex-col gap-2.5">
            <ReportHeading>Valid alternatives</ReportHeading>
            {result.validAlternatives.length ? (
              <ul className="flex flex-col gap-3">
                {result.validAlternatives.map((a, i) => (
                  <li key={i} className="text-[13px] leading-5">
                    <span className="font-medium">{a.title}</span>
                    <p className="mt-0.5 text-muted-foreground">{a.detail}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted-foreground">No departures from the reference to call out.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
