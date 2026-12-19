"use client";

import { ChevronRightIcon, CircleAlertIcon, LoaderCircleIcon, MessageSquareTextIcon, RotateCwIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { CliErrorFix, EvaluatorStatusLine, useEvaluatorStatus } from "@/components/evaluator-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { HeldButton } from "./held-button";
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
import type { EvaluationResult as EvaluationResultType, EvaluationState, FeedbackLanguage } from "@/lib/evaluation/types";
import {
  POLL_INTERVAL_MS,
  elapsedSeconds,
  evaluationView,
  isFastModel,
  isTakingLong,
  pollStep,
  startConflictOutcome,
  type EvaluationPhase,
} from "@/lib/evaluation/view";
import { formatDateTime, formatDuration, formatElapsedSeconds } from "@/lib/format";
import { feedbackLanguageLabel, verdictLabel } from "@/lib/labels";
import { EvaluationReport } from "./evaluation-report";

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** How long a run takes, for the copy (measured: about 20 s with sonnet). */
const TIMING = "Usually under a minute with sonnet; opus can take a few minutes.";

/** What starts the first evaluation: not "Ask the interviewer", which read like the debrief's chat beside it. */
const EVALUATE = "Evaluate my attempt";

/**
 * The confirmation before a run starts, in the words of what started it: an empty attempt, the debrief's
 * "Re-evaluate with this discussion", "Run again" (or "Try again") over a result, or the first run.
 */
export function confirmCopy({
  empty,
  fromDebrief,
  replaces,
}: {
  empty: boolean;
  fromDebrief: boolean;
  /** Which result the run would replace, if any. */
  replaces: "current" | "previous" | null;
}): { title: string; action: string } {
  if (empty) return { title: "Evaluate an empty attempt?", action: "Evaluate anyway" };
  if (fromDebrief) return { title: "Re-evaluate with this discussion?", action: "Re-evaluate" };
  if (replaces) return { title: "Run the evaluation again?", action: "Run again" };
  return { title: `${EVALUATE}?`, action: EVALUATE };
}

/** What the evaluation panel shares with the debrief under it (see `useEvaluationRun`). */
export interface EvaluationRun {
  phase: EvaluationPhase;
  /**
   * There is an evaluation to discuss: the current one, or the one before a new run while that run is
   * going or after it failed.
   */
  evaluated: boolean;
  /** When the run behind the current result started: what was said before then, it read. Null without one. */
  currentSince: string | null;
  /** The interviewer can't be reached here (the status check says the CLI is missing). */
  unavailable: boolean;
  /** A new run is being asked for. */
  starting: boolean;
  /** Asks for a new run that reads the discussion: the panel's own start, confirming first like "Run again". */
  reevaluate: () => void;
  /**
   * The debrief tells whether the interviewer is replying in it: a new run waits for the reply, as it reads
   * the whole discussion (see `REPLY_PENDING`).
   */
  setReplying: (replying: boolean) => void;
  /** Why a new run can't start now, if it can't: the debrief's reply is still coming. */
  heldFor: string | null;
}

/** Why "Run again" and "Re-evaluate with this discussion" wait while the debrief's reply is still coming. */
export const REPLY_PENDING = "Wait for the interviewer's reply: a new evaluation reads the whole discussion.";

const EvaluationRunContext = createContext<EvaluationRun | null>(null);

/** The evaluation run of the panel this is rendered in (its `debrief`); null outside one. */
export function useEvaluationRun(): EvaluationRun | null {
  return useContext(EvaluationRunContext);
}

/**
 * The AI interviewer's evaluation of a finished attempt: ask for one, follow a run (it polls while the
 * page is visible, so a reload or coming back picks it up), see why one failed and retry, or read the
 * result. `children` (the follow-ups) belong to the server's current result and show only with it.
 *
 * The latest run's status decides what is shown: a result from an earlier run appears only as the
 * previous evaluation of a failed run, never as the current one.
 *
 * `debrief` comes under the panel, in every phase, with the run in reach (`useEvaluationRun`): its
 * "Re-evaluate with this discussion" starts a run here, so it shows and is followed like any other.
 */
export function EvaluationPanel({
  slug,
  attemptId,
  state: serverState,
  settings,
  timeoutMs,
  empty,
  debrief,
  children,
}: {
  slug: string;
  attemptId: string;
  /** From the server render; newer server data (after a refresh) replaces what the panel shows. */
  state: EvaluationState;
  /** What a new evaluation would use. */
  settings: { evaluatorModel: string; feedbackLanguage: FeedbackLanguage };
  /** How long a run may take before the CLI is stopped (`CLAUDE_TIMEOUT_MS`). */
  timeoutMs: number;
  /** Nothing drawn, every note blank and nothing typed in the interview: starting asks for confirmation first. */
  empty: boolean;
  /** The discussion of the evaluation, shown under the panel (see `useEvaluationRun`). */
  debrief?: ReactNode;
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
  const statusLine = <EvaluatorStatusLine check={check} onRetry={recheck} interviewer />;
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // What asked for the run being confirmed: "Run again" (or the first run), or the debrief. Kept while the
  // dialog closes, so its words don't change as it fades.
  const [confirmFor, setConfirmFor] = useState<"run" | "debrief">("run");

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

  // A run asked for from the debrief below: the panel shrinks to its running state, which would leave the
  // reader somewhere further down the page, so it is brought into view once it shows the run.
  const sectionRef = useRef<HTMLElement>(null);
  const revealRunRef = useRef(false);
  useEffect(() => {
    if (view.phase !== "running" || !revealRunRef.current) return;
    revealRunRef.current = false;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    sectionRef.current?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  }, [view.phase]);

  async function start(origin = confirmFor) {
    setConfirmOpen(false);
    setStarting(true);
    setStartError(null);
    try {
      const summary = await startEvaluationRequest(slug, attemptId);
      // The last result stays as the previous one until this run succeeds.
      revealRunRef.current = origin === "debrief";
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

  // Starting asks first when it would replace a result or evaluate an empty attempt.
  const replaces = view.current || view.previous ? (view.phase === "done" ? "current" : "previous") : null;
  function requestStart(origin: "run" | "debrief" = "run") {
    setConfirmFor(origin);
    if (replaces || empty) setConfirmOpen(true);
    else void start(origin);
  }

  const startDisabled = starting || unavailable;
  // A new run reads the whole debrief: it waits for a reply still coming there.
  const [debriefReplying, setDebriefReplying] = useState(false);
  const heldFor = debriefReplying ? REPLY_PENDING : null;
  const run: EvaluationRun = {
    phase: view.phase,
    evaluated: Boolean(view.current ?? view.previous),
    currentSince: view.current && view.summary ? view.summary.startedAt : null,
    unavailable,
    starting,
    reevaluate: () => {
      if (!heldFor) requestStart("debrief");
    },
    setReplying: setDebriefReplying,
    heldFor,
  };
  const fromDebrief = confirmFor === "debrief" && !empty;
  const confirm = confirmCopy({ empty, fromDebrief, replaces });
  const startErrorNote = startError && (
    <p role="alert" className="text-[13px] text-destructive">
      Couldn&apos;t start the evaluation: {startError}
    </p>
  );

  return (
    <EvaluationRunContext value={run}>
      <section ref={sectionRef} aria-labelledby={headingId} data-phase={view.phase} className="scroll-mt-16 rounded-xl border">
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-5 py-2.5">
          <h2 id={headingId} className="flex items-center gap-2 text-sm font-medium">
            <MessageSquareTextIcon className="size-4 text-muted-foreground" aria-hidden />
            Interviewer evaluation
          </h2>
          {view.phase === "done" && (
            <HeldButton variant="outline" size="sm" onClick={() => requestStart()} disabled={startDisabled} heldFor={heldFor}>
              {starting ? <LoaderCircleIcon className="animate-spin" /> : <RotateCwIcon />}
              Run again
            </HeldButton>
          )}
        </div>

        <div className="flex flex-col gap-4 px-5 py-5">
          {view.phase === "never" && (
            <>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="max-w-prose">
                  <p className="text-sm">
                    An AI interviewer grades your diagram, your notes and what you said in the interview against the
                    rubric and this question&apos;s key points (asking clarifying questions counts, as in a real
                    interview), then asks follow-up questions. {TIMING}{" "}
                    You can leave the page meanwhile.
                  </p>
                  <p className="mt-1.5 text-[13px] text-muted-foreground">
                    Model <span className="font-medium text-foreground">{settings.evaluatorModel}</span>, feedback in{" "}
                    {feedbackLanguageLabel(settings.feedbackLanguage)} ·{" "}
                    <Link href="/settings" className="underline underline-offset-4 hover:text-foreground">
                      Change
                    </Link>
                  </p>
                  {empty && (
                    <p className="mt-2 text-[13px] text-amber-700 dark:text-amber-400">{EMPTY_ATTEMPT_NOTE}</p>
                  )}
                </div>
                <Button onClick={() => requestStart()} disabled={startDisabled} className="shrink-0 self-start">
                  {starting ? <LoaderCircleIcon className="animate-spin" /> : <MessageSquareTextIcon />}
                  {EVALUATE}
                </Button>
              </div>
              {statusLine}
              {startErrorNote}
            </>
          )}

          {view.phase === "running" && view.summary && (
            <>
              <Running
                startedAt={view.summary.startedAt}
                model={view.summary.model ?? settings.evaluatorModel}
                timeoutMs={timeoutMs}
              />
              {view.previous && <PreviousEvaluation result={view.previous} />}
            </>
          )}

          {view.phase === "error" && (
            <>
              <Alert variant="destructive">
                <CircleAlertIcon />
                <AlertTitle>The evaluation failed</AlertTitle>
                <AlertDescription>
                  <div>{view.summary?.error ?? "No reason was recorded."}</div>
                  {/* `claude --version` works without a login, so only a run tells; installing is the status line's. */}
                  {view.summary?.error && (
                    <CliErrorFix
                      error={view.summary.error}
                      only={["login", "timeout"]}
                      model={view.summary.model}
                      className="mt-1"
                    />
                  )}
                </AlertDescription>
              </Alert>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <HeldButton onClick={() => requestStart()} disabled={startDisabled} heldFor={heldFor}>
                  {starting ? <LoaderCircleIcon className="animate-spin" /> : <RotateCwIcon />}
                  Try again
                </HeldButton>
                {statusLine}
              </div>
              {startErrorNote}
              {view.previous && <PreviousEvaluation result={view.previous} />}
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
              <DialogTitle>{confirm.title}</DialogTitle>
              <DialogDescription>
                {empty && <>{EMPTY_ATTEMPT_NOTE} </>}
                {replaces &&
                  (fromDebrief ? (
                    <>
                      A new evaluation with {settings.evaluatorModel} reads this discussion too. It replaces the{" "}
                      {replaces} result and your follow-up answers once it succeeds.
                    </>
                  ) : (
                    <>
                      A new evaluation with {settings.evaluatorModel} replaces the {replaces} result and your follow-up
                      answers once it succeeds.
                    </>
                  ))}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button onClick={() => void start()}>{confirm.action}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </section>
      {debrief}
    </EvaluationRunContext>
  );
}

const EMPTY_ATTEMPT_NOTE =
  "Nothing was drawn, every note is blank and nothing was said in the interview, so the interviewer can only say that. Use “Edit as new attempt” to work on it first.";

/** The last successful result while a newer run is running or failed: collapsed, rendered once opened. */
function PreviousEvaluation({ result }: { result: EvaluationResultType }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="group rounded-lg border" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex cursor-pointer items-center gap-2 px-4 py-2.5 text-[13px] text-muted-foreground select-none hover:text-foreground">
        <ChevronRightIcon className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
        <span className="font-medium text-foreground">Previous evaluation</span>
        <span className="tabular-nums">
          {Math.round(result.score)}/100 · {verdictLabel(result.verdict)} · {formatDateTime(result.createdAt)}
        </span>
      </summary>
      {open && (
        <div className="border-t px-4 py-4">
          <EvaluationReport result={result} />
        </div>
      )}
    </details>
  );
}

/** `model` is the run's own when its summary records it (every running summary does now), else the settings'. */
function Running({ startedAt, model, timeoutMs }: { startedAt: string; model: string; timeoutMs: number }) {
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
        {elapsed !== null && isTakingLong(elapsed, model, timeoutMs) && (
          <p className="mt-2 text-[13px] text-amber-700 dark:text-amber-400">
            Taking longer than usual. A run is stopped after {formatDuration(timeoutMs / 1000)} (CLAUDE_TIMEOUT_MS); you
            can then try again{isFastModel(model) ? "." : ", or with sonnet, which is faster."}
          </p>
        )}
      </div>
    </div>
  );
}
