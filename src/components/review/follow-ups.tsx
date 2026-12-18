"use client";

import { ChevronRightIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { CliErrorFix } from "@/components/evaluator-status";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ModelText } from "./model-text";
import { useNow } from "@/hooks/use-now";
import { ApiError } from "@/lib/api/attempts-client";
import { answerFollowUpRequest, getFollowUpsRequest } from "@/lib/api/evaluation-client";
import { startPolling } from "@/lib/evaluation/poller";
import type { FollowUp, FollowUpGrade, FollowUpGrading, RubricScore } from "@/lib/evaluation/types";
import { POLL_INTERVAL_MS, elapsedSeconds, isGrading, mergeFollowUps, submitConflictOutcome } from "@/lib/evaluation/view";
import { formatElapsedSeconds } from "@/lib/format";
import { followUpGradeLabel } from "@/lib/labels";
import { followUpDraftKey, readFollowUpDraft, writeFollowUpDraft } from "@/lib/review/follow-up-draft";
import { cn } from "@/lib/utils";

/** The API's limit on an answer. */
const ANSWER_MAX_LENGTH = 20_000;

const GRADE_TONE: Record<RubricScore, string> = {
  1: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
  2: "bg-amber-500/12 text-amber-800 dark:text-amber-300",
  3: "bg-emerald-500/8 text-emerald-700 dark:text-emerald-400",
  4: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
};

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    // Storage disabled for this site.
    return null;
  }
}

const neverChanges = () => () => {};

interface Target {
  slug: string;
  attemptId: string;
  /** The evaluation the questions belong to; drafts are kept per session. */
  sessionId: string;
}

/**
 * The interviewer's follow-up questions for the current evaluation: answer each in a few sentences and
 * it is graded in the evaluation's CLI session, in the background (5–20 s). Answered ones collapse to
 * the question and grade.
 *
 * `followUps` comes from the server, each with any grading running or failed (so a reload shows an
 * answer still being graded), and is refreshed when the page is shown again (answers given in another
 * tab appear). While an answer is being graded the list polls the server, as the evaluation does while
 * it runs, and shows the grade when it lands. Newer data wins per question (see `mergeFollowUps`), and
 * each question keeps its own state, so a refresh neither clears a draft nor drops a grading.
 */
export function FollowUps({ followUps: serverFollowUps, ...target }: Target & { followUps: FollowUp[] }) {
  const { slug, attemptId } = target;
  const headingId = useId();
  const [items, setItems] = useState(serverFollowUps);
  const [shownServerFollowUps, setShownServerFollowUps] = useState(serverFollowUps);
  if (serverFollowUps !== shownServerFollowUps) {
    setShownServerFollowUps(serverFollowUps);
    setItems(mergeFollowUps(items, serverFollowUps));
  }
  const update = (incoming: readonly FollowUp[]) => setItems((current) => mergeFollowUps(current, incoming));
  const grading = items.some(isGrading);

  // Follow the gradings while the page is shown: effects clean up when Next hides the page, which stops
  // polling, and once nothing is being graded; showing it again starts over with a poll at once.
  useEffect(() => {
    if (!grading) return;
    const poller = startPolling({
      intervalMs: POLL_INTERVAL_MS,
      isHidden: () => document.visibilityState === "hidden",
      poll: async (signal) => {
        const latest = await getFollowUpsRequest(slug, attemptId, signal);
        if (signal.aborted) return false;
        setItems((current) => mergeFollowUps(current, latest));
        // Stopped by this effect's cleanup once nothing shown is being graded.
        return true;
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
  }, [grading, slug, attemptId]);

  if (items.length === 0) return null;
  const answered = items.filter((f) => f.grade).length;

  return (
    <section aria-labelledby={headingId} className="mt-2 flex flex-col gap-3 border-t pt-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <div className="min-w-0">
          <h3 id={headingId} className="text-sm font-medium">
            Follow-up questions
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            What the interviewer would ask next. Answer as you would out loud; each answer is graded against your design.
          </p>
        </div>
        <p className="text-xs text-muted-foreground tabular-nums">
          {answered} of {items.length} answered
        </p>
      </div>
      <ol className="divide-y overflow-hidden rounded-xl border">
        {items.map((f, i) => (
          <FollowUpItem key={f.index} number={i + 1} followUp={f} target={target} onUpdate={update} />
        ))}
      </ol>
    </section>
  );
}

function FollowUpItem({
  number,
  followUp,
  target,
  onUpdate,
}: {
  number: number;
  followUp: FollowUp;
  target: Target;
  onUpdate: (incoming: readonly FollowUp[]) => void;
}) {
  const panelId = useId();
  // Answered before this page loaded: collapsed. Just graded: open, to read the feedback.
  const [expanded, setExpanded] = useState(false);
  const [answeringAgain, setAnsweringAgain] = useState(false);
  const { grade, grading } = followUp;
  const running = grading?.status === "running";
  // A grading seen ending with a grade: open it, and leave the answer box.
  const [wasRunning, setWasRunning] = useState(running);
  if (running !== wasRunning) {
    setWasRunning(running);
    if (!running && grade && !grading) {
      setExpanded(true);
      setAnsweringAgain(false);
    }
  }
  // A failed new answer to a graded question stays in its answer box, with the reason, until cancelled.
  const [closedFailure, setClosedFailure] = useState<string | null>(null);
  const failed = grading?.status === "error" && closedFailure !== grading.startedAt;

  if (!grade || answeringAgain || running || failed) {
    return (
      <li className="px-4 py-4">
        <Question number={number}>{followUp.question}</Question>
        <AnswerForm
          target={target}
          index={followUp.index}
          previous={grade ? followUp.answer : undefined}
          // A failure closed before is not shown again on answering again.
          grading={running || failed ? grading : undefined}
          onCancel={
            grade
              ? () => {
                  setAnsweringAgain(false);
                  if (grading?.status === "error") setClosedFailure(grading.startedAt);
                }
              : undefined
          }
          onUpdate={onUpdate}
        />
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? panelId : undefined}
        onClick={() => setExpanded((open) => !open)}
        className="flex w-full items-start gap-3 px-4 py-3.5 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        <span className="flex min-w-0 flex-1 gap-2 text-sm leading-5 font-medium">
          <ChevronRightIcon
            aria-hidden
            className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-90")}
          />
          <span className="w-4 shrink-0 text-muted-foreground tabular-nums">{number}.</span>
          <span className="min-w-0">{followUp.question}</span>
        </span>
        <GradeBadge grade={grade} />
      </button>
      {expanded && (
        <div id={panelId}>
          <GradedAnswer followUp={{ ...followUp, grade }} onAnswerAgain={() => setAnsweringAgain(true)} />
        </div>
      )}
    </li>
  );
}

/** An answered question, opened: the answer as typed, the interviewer's feedback and ideal answer. */
export function GradedAnswer({
  followUp,
  onAnswerAgain,
}: {
  followUp: FollowUp & { grade: FollowUpGrade };
  onAnswerAgain: () => void;
}) {
  return (
    <div className="flex flex-col gap-3.5 px-4 pb-4 pl-16">
      <AnswerPart title="Your answer">
        <p className="text-[13px] leading-5 whitespace-pre-line">{followUp.answer}</p>
      </AnswerPart>
      <AnswerPart title="Feedback">
        <ModelText text={followUp.grade.feedback} />
      </AnswerPart>
      <AnswerPart title="Ideal answer">
        <ModelText text={followUp.grade.idealAnswer} />
      </AnswerPart>
      <div>
        <Button type="button" variant="outline" size="sm" onClick={onAnswerAgain}>
          Answer again
        </Button>
      </div>
    </div>
  );
}

function Question({ number, children }: { number: number; children: ReactNode }) {
  return (
    <p className="flex gap-2 text-sm leading-5 font-medium">
      <span className="w-4 shrink-0 text-muted-foreground tabular-nums">{number}.</span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}

function GradeBadge({ grade }: { grade: FollowUpGrade }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-xs font-medium whitespace-nowrap tabular-nums",
        GRADE_TONE[grade.score],
      )}
    >
      {grade.score}/4 · {followUpGradeLabel(grade.score)}
    </span>
  );
}

function AnswerPart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-0.5 text-xs font-medium text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

/**
 * The answer box. What is typed is kept in the tab's sessionStorage until it is submitted; from then on
 * the server keeps it with its grading, so a reload shows it being graded (read-only, nothing to submit)
 * and a failed grading shows it again with the reason, to submit again. Answering a graded question
 * again starts from the previous answer and can be cancelled; the new grade replaces the old one.
 */
function AnswerForm({
  target: { slug, attemptId, sessionId },
  index,
  previous,
  grading,
  onCancel,
  onUpdate,
}: {
  target: Target;
  index: number;
  previous?: string;
  /** The answer's grading on the server: running, or failed (with the answer that was submitted). */
  grading?: FollowUpGrading;
  onCancel?: () => void;
  onUpdate: (incoming: readonly FollowUp[]) => void;
}) {
  const textareaId = useId();
  const draftKey = followUpDraftKey(slug, attemptId, sessionId, index);
  // The stored draft is read after hydration (the server has none); typing takes over from it.
  const stored = useSyncExternalStore(neverChanges, () => readFollowUpDraft(sessionStore(), draftKey), () => "");
  const [typed, setTyped] = useState<string | null>(null);
  const running = grading?.status === "running";
  const failed = grading?.status === "error" ? grading : undefined;
  const answer = running ? grading.answer : (typed ?? (stored || failed?.answer || previous || ""));
  // Sending the answer (until the server has recorded its grading), since this time.
  const [submittingSince, setSubmittingSince] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const busy = running || submittingSince !== null;
  const now = useNow(busy);
  const since = running ? grading.startedAt : submittingSince !== null ? new Date(submittingSince).toISOString() : null;
  const error = busy ? null : (submitError ?? (failed ? (failed.error ?? "No reason was recorded.") : null));

  async function submit(event?: { preventDefault(): void }) {
    event?.preventDefault();
    const text = answer.trim();
    if (!text || busy) return;
    setSubmittingSince(Date.now());
    setSubmitError(null);
    try {
      const started = await answerFollowUpRequest(slug, attemptId, index, text);
      // The server keeps the answer with its grading now.
      writeFollowUpDraft(sessionStore(), draftKey, "");
      setTyped(null);
      onUpdate([started]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Submitted meanwhile (another tab)? Show what the server has, and follow its grading.
        const latest = await getFollowUpsRequest(slug, attemptId).catch(() => null);
        if (latest) onUpdate(latest);
        setSubmitError(submitConflictOutcome(latest, index, errorMessage(err)));
      } else {
        setSubmitError(errorMessage(err));
      }
    } finally {
      setSubmittingSince(null);
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 flex flex-col gap-2.5 pl-6">
      <label htmlFor={textareaId} className="sr-only">
        Your answer to question {index + 1}
      </label>
      <Textarea
        id={textareaId}
        value={answer}
        onChange={(event) => {
          setTyped(event.target.value);
          writeFollowUpDraft(sessionStore(), draftKey, event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit(event);
        }}
        readOnly={busy}
        maxLength={ANSWER_MAX_LENGTH}
        rows={3}
        placeholder="Your answer"
        className="min-h-20 resize-y"
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="submit" size="sm" disabled={busy || answer.trim() === ""}>
          {busy && <LoaderCircleIcon className="animate-spin" />}
          {previous === undefined ? "Submit answer" : "Submit new answer"}
        </Button>
        {onCancel && !busy && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              writeFollowUpDraft(sessionStore(), draftKey, "");
              setTyped(null);
              setSubmitError(null);
              onCancel();
            }}
          >
            Cancel
          </Button>
        )}
        {busy ? (
          <span role="status" className="text-xs text-muted-foreground tabular-nums">
            Grading your answer…{now !== null && since !== null && ` ${formatElapsedSeconds(elapsedSeconds(since, now))}`}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">Ctrl/⌘ Enter to submit</span>
        )}
      </div>
      {error && (
        <div role="alert" className="flex flex-col gap-0.5">
          <p className="text-[13px] text-destructive">Couldn&apos;t grade your answer: {error}</p>
          {/* Graded with the evaluation's model, not the one in Settings: no advice on picking a model. */}
          <CliErrorFix error={error} only={["login", "install"]} />
        </div>
      )}
    </form>
  );
}
