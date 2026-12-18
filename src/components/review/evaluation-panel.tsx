"use client";

import { ChevronRightIcon, CircleAlertIcon, LoaderCircleIcon, MessageSquareTextIcon, RotateCwIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { CliErrorFix, EvaluatorStatusLine, useEvaluatorStatus } from "@/components/evaluator-status";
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
import { startPolling } from "@/lib/evaluation/poller";
import type { EvaluationState, FeedbackLanguage } from "@/lib/evaluation/types";
import {
  POLL_INTERVAL_MS,
  elapsedSeconds,
  evaluationView,
  isTakingLong,
  pollStep,
  startConflictOutcome,
} from "@/lib/evaluation/view";
import { formatDateTime, formatElapsedSeconds } from "@/lib/format";
import { feedbackLanguageLabel, verdictLabel } from "@/lib/labels";
import { EvaluationReport } from "./evaluation-report";

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** How long a run takes, for the copy (measured: about 20 s with sonnet). */
const TIMING = "Usually under a minute with sonnet; opus can take a few minutes.";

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
  const { check, unavailable, retry: recheck } = useEvaluatorStatus();
  const statusLine = <EvaluatorStatusLine check={check} onRetry={recheck} />;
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
        const step = pollStep(next, announcedRef.current);
        announcedRef.current = step.announced;
        // The header's score, the key points' assessments and the follow-ups come from the server.
        if (step.refresh) router.refresh();
        if (step.toast) {
          const show = step.toast.tone === "success" ? toast.success : toast.error;
          show(step.toast.title, { description: step.toast.description });
        }
        return step.continue;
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
        const outcome = startConflictOutcome(latest, errorMessage(err));
        if (outcome.state) setState(outcome.state);
        setStartError(outcome.startError);
      } else {
        setStartError(errorMessage(err));
      }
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
                  then asks follow-up questions. {TIMING} You can leave the page meanwhile.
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
            {statusLine}
            {startErrorNote}
          </>
        )}

        {view.phase === "running" && view.summary && <Running startedAt={view.summary.startedAt} />}

        {view.phase === "error" && (
          <>
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertTitle>The evaluation failed</AlertTitle>
              <AlertDescription>
                <div>{view.summary?.error ?? "No reason was recorded."}</div>
                {/* `claude --version` works without a login, so only a run tells; installing is the status line's. */}
                {view.summary?.error && <CliErrorFix error={view.summary.error} only="login" className="mt-1" />}
              </AlertDescription>
            </Alert>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button onClick={rerun} disabled={startDisabled}>
                {starting ? <LoaderCircleIcon className="animate-spin" /> : <RotateCwIcon />}
                Try again
              </Button>
              {statusLine}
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
            {unavailable && statusLine}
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
          {TIMING} You can leave this page; the evaluation carries on.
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
