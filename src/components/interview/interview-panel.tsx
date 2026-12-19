"use client";

import { ChevronDownIcon, ChevronUpIcon, CircleAlertIcon, GaugeIcon, RotateCwIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import type { QA } from "@/lib/content/parse";
import { CONVERSATION_UNREADABLE, HOW_AM_I_DOING, type ChatMessage } from "@/lib/interview/types";
import { conversationErrorView, failedTurn } from "@/lib/interview/view";
import { cn } from "@/lib/utils";
import { Composer, type ComposerHandle } from "./composer";
import { InterviewerLabel, MessageList, type MessageListHandle } from "./message-list";
import type { Conversation } from "./use-conversation";

export interface InterviewPanelHandle {
  /** Brings message `id` into view. */
  showMessage(id: string): void;
  focusComposer(): void;
  /** Whether the newest message is in view. */
  isAtBottom(): boolean;
}

/** "Settings", linked: where the interviewer's availability is checked and fixed. */
export const SettingsLink = () => (
  <Link href="/settings" className="font-medium text-foreground underline underline-offset-4 hover:no-underline">
    Settings
  </Link>
);

/** The problem, as the interviewer's opening message. Once the candidate has spoken it can fold away. */
function ProblemMessage({ problem, collapsible }: { problem: string; collapsible: boolean }) {
  // Folded by default once the candidate has spoken; the candidate's own choice wins.
  const [expandedByUser, setExpandedByUser] = useState<boolean | null>(null);
  const contentId = useId();
  const collapsed = collapsible && !(expandedByUser ?? false);
  return (
    <article aria-label="Interviewer" className="rounded-lg border bg-muted/30 px-3 pt-2 pb-2.5">
      <div className="flex items-center justify-between gap-2">
        <InterviewerLabel />
        {collapsible && (
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls={contentId}
            onClick={() => setExpandedByUser(collapsed)}
            className="-mr-1 flex items-center gap-0.5 rounded px-1 text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {collapsed ? "Show problem" : "Fold"}
            {collapsed ? <ChevronDownIcon className="size-3" aria-hidden /> : <ChevronUpIcon className="size-3" aria-hidden />}
          </button>
        )}
      </div>
      <div
        id={contentId}
        className={cn(collapsed && "max-h-[4.5rem] overflow-hidden [mask-image:linear-gradient(to_bottom,black_55%,transparent)]")}
      >
        <Markdown source={problem} className="text-[13px] leading-6" />
      </div>
    </article>
  );
}

/**
 * A failed turn, as `conversationErrorView` words it, with Retry; also the debrief's on the review page.
 * Without `onRetry` (a saved file that can't be read: asking again won't help) it only says what happened.
 */
export function TurnError({
  message,
  hint,
  onRetry,
  retrying = false,
}: {
  message: string;
  hint: string | null;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <div role="alert" className="flex gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-[13px] leading-5">
      <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0">
        <p className="font-medium text-foreground">{message}</p>
        {hint && <p className="text-muted-foreground">{hint}</p>}
        {onRetry && (
          <div className="mt-1.5 flex items-center gap-3">
            <Button variant="outline" size="xs" onClick={onRetry} disabled={retrying}>
              <RotateCwIcon aria-hidden />
              Retry
            </Button>
            <span className="text-[12px] text-muted-foreground">
              <SettingsLink />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Whether the thread's saved file can't be read: nothing more can be said in it. */
export const isUnreadableThread = (error: string | null) => error === CONVERSATION_UNREADABLE;

/** Clarifying question `index`, revealed before the interview existed, as the exchange it would be now. */
function revealedExchange(index: number, qa: QA): ChatMessage[] {
  const exchange = { at: "", kind: "clarification" as const, clarification: index };
  return [
    { id: `revealed-${index}-question`, role: "candidate", text: qa.question, ...exchange },
    { id: `revealed-${index}-answer`, role: "interviewer", text: qa.answer, ...exchange },
  ];
}

/** Two rows of chips; the rest show on request. */
const CHIPS_FOLDED_HEIGHT = 54;

/** The authored clarifying questions not asked yet: one click asks it and shows the answer at once. */
function ClarifyingChips({
  chips,
  disabled,
  onAsk,
}: {
  chips: { index: number; question: string }[];
  disabled: boolean;
  onAsk: (index: number) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const labelId = useId();

  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const measure = () => setOverflowing(row.scrollHeight > CHIPS_FOLDED_HEIGHT + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [chips.length]);

  if (chips.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span id={labelId} className="text-[11px] text-muted-foreground">
          Clarifying questions
        </span>
        {(overflowing || showAll) && (
          <button
            type="button"
            aria-expanded={showAll}
            onClick={() => setShowAll(!showAll)}
            className="rounded px-1 text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {showAll ? "Fewer" : `All ${chips.length}`}
          </button>
        )}
      </div>
      <div
        ref={rowRef}
        role="group"
        aria-labelledby={labelId}
        // All of them scroll within a fifth of the interview's height (at most 10rem), so the conversation
        // keeps most of it (the panel is a size container: see `InterviewPanel`).
        className={cn("flex flex-wrap gap-1.5 overflow-hidden", showAll ? "max-h-[min(10rem,20cqh)] overflow-y-auto" : "max-h-[54px]")}
      >
        {chips.map(({ index, question }) => (
          <Button
            key={index}
            variant="outline"
            size="xs"
            disabled={disabled}
            title={question}
            onClick={() => onAsk(index)}
            className="max-w-full justify-start font-normal"
          >
            <span className="truncate">{question}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * The interview: the problem as the interviewer's first message, the conversation, the authored
 * clarifying questions as chips, and a box to write to the interviewer. Without the interviewer
 * (`available` false) the box is off and says why; the chips still work, as their answers are written in
 * the question. A failed turn shows what it means (never the technical reason) with Retry. A thread whose
 * saved file can't be read says so, and nothing more can be asked or sent.
 *
 * `revealed` are the clarifying questions kept with the attempt as revealed: one revealed before the
 * interview existed (v1 kept only that) shows answered at the start of the conversation, with no chip.
 * Display only: nothing is added to the thread.
 */
export function InterviewPanel({
  problem,
  clarifications,
  conversation,
  available,
  onDraftChange,
  draftKey,
  onAtBottomChange,
  revealed,
  ref,
}: {
  problem: string;
  clarifications: QA[];
  conversation: Conversation;
  available: boolean;
  onDraftChange?: (hasText: boolean) => void;
  /** Where the composer keeps its draft in the tab (see `composerDraftKey`). */
  draftKey?: string;
  onAtBottomChange?: (atBottom: boolean) => void;
  /** The clarifying questions revealed with the attempt (v1's record of them). */
  revealed?: readonly number[];
  ref?: Ref<InterviewPanelHandle>;
}) {
  const { state, busy } = conversation;
  const listRef = useRef<MessageListHandle>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const headingId = useId();
  const [asking, setAsking] = useState<number | null>(null);
  const [retrying, setRetrying] = useState(false);

  useImperativeHandle(
    ref,
    () => ({
      showMessage: (id) => listRef.current?.scrollToMessage(id),
      focusComposer: () => composerRef.current?.focus(),
      isAtBottom: () => listRef.current?.isAtBottom() ?? true,
    }),
    [],
  );

  const { messages } = state;
  const asked = useMemo(
    () => new Set(messages.flatMap((m) => (m.kind === "clarification" && m.clarification !== undefined ? [m.clarification] : []))),
    [messages],
  );
  // Revealed before the interview existed: shown answered, ahead of the conversation.
  const earlier = useMemo(
    () => [...new Set(revealed ?? [])].filter((index) => !asked.has(index) && index >= 0 && index < clarifications.length),
    [revealed, asked, clarifications.length],
  );
  const shownMessages = useMemo(
    () => [...earlier.flatMap((index) => revealedExchange(index, clarifications[index])), ...messages],
    [earlier, clarifications, messages],
  );
  const chips = clarifications.flatMap((qa, index) =>
    asked.has(index) || earlier.includes(index) || index === asking ? [] : [{ index, question: qa.question }],
  );
  const candidateSpoke = state.messages.some((m) => m.role === "candidate");

  async function ask(index: number) {
    setAsking(index);
    try {
      await conversation.clarify(index);
    } finally {
      setAsking(null);
    }
  }

  async function retry() {
    setRetrying(true);
    try {
      await conversation.retry();
    } finally {
      setRetrying(false);
    }
  }

  const error = state.error && !state.pending ? conversationErrorView(state.error, failedTurn(state.messages)) : null;
  const unreadable = isUnreadableThread(state.error);

  return (
    // A size container: the expanded clarifying questions take at most a share of its height.
    <section aria-labelledby={headingId} className="flex h-full min-h-0 flex-col [container-type:size]">
      <h2 id={headingId} className="shrink-0 px-4 pt-3 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        Interview
      </h2>
      <MessageList
        ref={listRef}
        className="flex-1"
        messages={shownMessages}
        pending={state.pending}
        onAtBottomChange={onAtBottomChange}
        lead={<ProblemMessage problem={problem} collapsible={candidateSpoke} />}
        after={
          error && (
            <TurnError
              message={error.message}
              hint={error.hint}
              onRetry={unreadable ? undefined : () => void retry()}
              retrying={retrying || busy}
            />
          )
        }
      />
      <div className="flex shrink-0 flex-col gap-2 border-t px-3 pt-2 pb-3">
        <ClarifyingChips chips={chips} disabled={busy || unreadable} onAsk={(index) => void ask(index)} />
        <Composer
          ref={composerRef}
          onSend={conversation.send}
          disabled={!available || unreadable}
          disabledReason={
            // An unreadable thread says why above.
            !unreadable && (
              <>
                The interviewer is unavailable: check <SettingsLink />. The clarifying questions still work.
              </>
            )
          }
          busy={busy}
          onDraftChange={onDraftChange}
          draftKey={draftKey}
          actions={
            <Button
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              disabled={!available || busy || unreadable}
              onClick={() => void conversation.send(HOW_AM_I_DOING)}
            >
              <GaugeIcon aria-hidden />
              How am I doing?
            </Button>
          }
        />
      </div>
    </section>
  );
}
