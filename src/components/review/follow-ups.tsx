"use client";

import { ChevronRightIcon, LoaderCircleIcon } from "lucide-react";
import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { CliErrorFix } from "@/components/evaluator-status";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ModelText } from "./model-text";
import { useNow } from "@/hooks/use-now";
import { answerFollowUpRequest } from "@/lib/api/evaluation-client";
import type { FollowUp, FollowUpGrade, RubricScore } from "@/lib/evaluation/types";
import { mergeFollowUps } from "@/lib/evaluation/view";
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
 * it is graded in the evaluation's CLI session (5–20 s). Answered ones collapse to the question and grade.
 *
 * `followUps` comes from the server and is refreshed when the page is shown again (answers given in
 * another tab appear); answers graded here are kept until the server data has them. Each question keeps
 * its own state, so a refresh neither clears a draft nor drops a grading in progress.
 */
export function FollowUps({ followUps, ...target }: Target & { followUps: FollowUp[] }) {
  const headingId = useId();
  const [gradedHere, setGradedHere] = useState<FollowUp[]>([]);
  const items = mergeFollowUps(followUps, gradedHere);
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
          <FollowUpItem
            key={f.index}
            number={i + 1}
            followUp={f}
            target={target}
            onGraded={(graded) => setGradedHere((all) => [...all.filter((x) => x.index !== graded.index), graded])}
          />
        ))}
      </ol>
    </section>
  );
}

function FollowUpItem({
  number,
  followUp,
  target,
  onGraded,
}: {
  number: number;
  followUp: FollowUp;
  target: Target;
  onGraded: (graded: FollowUp) => void;
}) {
  const panelId = useId();
  // Answered before this page loaded: collapsed. Just graded: open, to read the feedback.
  const [expanded, setExpanded] = useState(false);
  const [answeringAgain, setAnsweringAgain] = useState(false);
  const { grade } = followUp;

  if (!grade || answeringAgain) {
    return (
      <li className="px-4 py-4">
        <Question number={number}>{followUp.question}</Question>
        <AnswerForm
          target={target}
          index={followUp.index}
          previous={grade ? followUp.answer : undefined}
          onCancel={grade ? () => setAnsweringAgain(false) : undefined}
          onGraded={(graded) => {
            setExpanded(true);
            setAnsweringAgain(false);
            onGraded(graded);
          }}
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
 * The answer box. What is typed is kept in the tab's sessionStorage until graded, so a reload keeps it;
 * a failed grading keeps it too, with the server's reason. Answering a graded question again starts
 * from the previous answer and can be cancelled; the new grade replaces the old one.
 */
function AnswerForm({
  target: { slug, attemptId, sessionId },
  index,
  previous,
  onCancel,
  onGraded,
}: {
  target: Target;
  index: number;
  previous?: string;
  onCancel?: () => void;
  onGraded: (graded: FollowUp) => void;
}) {
  const textareaId = useId();
  const draftKey = followUpDraftKey(slug, attemptId, sessionId, index);
  // The stored draft is read after hydration (the server has none); typing takes over from it.
  const stored = useSyncExternalStore(neverChanges, () => readFollowUpDraft(sessionStore(), draftKey), () => "");
  const [typed, setTyped] = useState<string | null>(null);
  const answer = typed ?? (stored || previous || "");
  const [gradingSince, setGradingSince] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(gradingSince !== null);
  const grading = gradingSince !== null;

  async function submit(event?: { preventDefault(): void }) {
    event?.preventDefault();
    const text = answer.trim();
    if (!text || grading) return;
    setGradingSince(Date.now());
    setError(null);
    try {
      const graded = await answerFollowUpRequest(slug, attemptId, index, text);
      writeFollowUpDraft(sessionStore(), draftKey, "");
      onGraded(graded);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGradingSince(null);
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
        readOnly={grading}
        maxLength={ANSWER_MAX_LENGTH}
        rows={3}
        placeholder="Your answer"
        className="min-h-20 resize-y"
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="submit" size="sm" disabled={grading || answer.trim() === ""}>
          {grading && <LoaderCircleIcon className="animate-spin" />}
          {previous === undefined ? "Submit answer" : "Submit new answer"}
        </Button>
        {onCancel && !grading && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              writeFollowUpDraft(sessionStore(), draftKey, "");
              onCancel();
            }}
          >
            Cancel
          </Button>
        )}
        {grading ? (
          <span role="status" className="text-xs text-muted-foreground tabular-nums">
            Grading your answer…{now !== null && ` ${formatElapsedSeconds(Math.max(0, Math.floor((now - gradingSince) / 1000)))}`}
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
