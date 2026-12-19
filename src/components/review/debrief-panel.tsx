"use client";

import { LoaderCircleIcon, MessagesSquareIcon, RotateCwIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Composer } from "@/components/interview/composer";
import { SettingsLink, TurnError, isUnreadableThread } from "@/components/interview/interview-panel";
import { MessageList } from "@/components/interview/message-list";
import { useConversation } from "@/components/interview/use-conversation";
import { composerDraftKey } from "@/lib/interview/composer-draft";
import type { ChatMessage, ConversationState } from "@/lib/interview/types";
import { conversationErrorView, failedTurn } from "@/lib/interview/view";
import { cn } from "@/lib/utils";
import { useEvaluationRun, type EvaluationRun } from "./evaluation-panel";
import { HeldButton } from "./held-button";
import { MESSAGE_COLUMN } from "./interview-transcript";

/**
 * Whether the discussion has an interviewer reply that the current evaluation has not read: one after its
 * run started (every run reads the whole debrief). Without a current evaluation (a new run failed), any.
 */
function hasUnreadReply(messages: readonly ChatMessage[], currentSince: string | null): boolean {
  const since = currentSince ? Date.parse(currentSince) : Number.NEGATIVE_INFINITY;
  return messages.some((m) => m.role === "interviewer" && !(Date.parse(m.at) <= since));
}

/**
 * "Discuss with the interviewer", under the evaluation once there is one: the candidate challenges a gap or
 * a score, and the interviewer answers with the design, the interview and the evaluation in front of it.
 * Its replies never change the scores; "Re-evaluate with this discussion" starts a new run through the
 * evaluation panel it is rendered in (see `useEvaluationRun`), which then shows and follows that run.
 * Nothing outside an evaluation panel, or before there is an evaluation.
 */
export function DebriefPanel({ slug, attemptId, initial }: { slug: string; attemptId: string; initial: ConversationState }) {
  const run = useEvaluationRun();
  if (!run?.evaluated) return null;
  return <Debrief slug={slug} attemptId={attemptId} initial={initial} run={run} />;
}

function Debrief({
  slug,
  attemptId,
  initial,
  run,
}: {
  slug: string;
  attemptId: string;
  initial: ConversationState;
  run: EvaluationRun;
}) {
  const conversation = useConversation(slug, attemptId, "debrief", initial);
  const { state, busy } = conversation;
  // The evaluation panel holds new runs while a reply is coming (they read the whole discussion).
  const { setReplying } = run;
  useEffect(() => {
    setReplying(busy);
    return () => setReplying(false);
  }, [busy, setReplying]);
  const headingId = useId();
  const [retrying, setRetrying] = useState(false);

  async function retry() {
    setRetrying(true);
    try {
      await conversation.retry();
    } finally {
      setRetrying(false);
    }
  }

  // A new run reads the debrief as it stands, so the discussion waits for it.
  const reevaluating = run.phase === "running";
  const error = state.error && !state.pending ? conversationErrorView(state.error, failedTurn(state.messages)) : null;
  const unreadable = isUnreadableThread(state.error);
  const shown = state.messages.length > 0 || state.pending !== null || error !== null;
  const replied = state.messages.some((m) => m.role === "interviewer");
  const unread = hasUnreadReply(state.messages, run.currentSince);

  return (
    <section aria-labelledby={headingId} className="mt-6 rounded-xl border">
      <div className="border-b px-5 py-2.5">
        <h2 id={headingId} className="flex items-center gap-2 text-sm font-medium">
          <MessagesSquareIcon className="size-4 text-muted-foreground" aria-hidden />
          Discuss with the interviewer
        </h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          Think the evaluation missed something? Challenge a gap or a score, and say why.
        </p>
      </div>
      {shown && (
        <MessageList
          className="max-h-[28rem]"
          contentClassName={MESSAGE_COLUMN}
          messages={state.messages}
          pending={state.pending}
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
      )}
      <div className={cn("px-4 pt-3 pb-4", shown && "border-t")}>
        <div className={cn(MESSAGE_COLUMN, "flex flex-col gap-2.5")}>
          <Composer
            onSend={conversation.send}
            disabled={reevaluating || run.unavailable || unreadable}
            disabledReason={
              // An unreadable thread says why above.
              unreadable ? null : reevaluating ? (
                "The interviewer is evaluating your attempt again; the discussion continues when it's done."
              ) : (
                <>
                  The interviewer is unavailable: check <SettingsLink />.
                </>
              )
            }
            busy={busy}
            draftKey={composerDraftKey(slug, attemptId, "debrief")}
            placeholder="Which gap or score do you disagree with, and why?"
          />
          {replied && !reevaluating && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p className="max-w-prose text-[12px] text-muted-foreground">
                {unread
                  ? "Replies here don't change the scores. A new evaluation reads this discussion; ideas first raised here don't count as covered."
                  : "The evaluation above includes this discussion."}
              </p>
              {unread && (
                <HeldButton
                  variant="outline"
                  size="sm"
                  onClick={run.reevaluate}
                  disabled={run.starting || run.unavailable}
                  heldFor={run.heldFor}
                >
                  {run.starting ? <LoaderCircleIcon className="animate-spin" /> : <RotateCwIcon />}
                  Re-evaluate with this discussion
                </HeldButton>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
