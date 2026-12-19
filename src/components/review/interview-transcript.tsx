"use client";

import { useId } from "react";
import { CandidateMessage, InterviewerMessage } from "@/components/interview/message-list";
import { useConversation } from "@/components/interview/use-conversation";
import type { ChatMessage, ConversationState } from "@/lib/interview/types";
import { cn } from "@/lib/utils";

/**
 * The column a conversation reads in on the review page: a comfortable measure (about 78 characters a
 * line of the messages' 13px text), centred in the full-width card, the candidate's messages on its right.
 */
export const MESSAGE_COLUMN = "mx-auto w-full max-w-lg";

type TranscriptItem =
  | { kind: "message"; message: ChatMessage }
  /** An authored clarifying question the candidate picked, with its authored answer (either may be missing). */
  | { kind: "clarification"; id: string; question?: string; answer?: string };

/** The thread as shown: each authored question and its answer (added together) as one item. */
function transcriptItems(messages: readonly ChatMessage[]): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.kind !== "clarification") {
      items.push({ kind: "message", message: m });
      continue;
    }
    const next = messages[i + 1];
    const answered =
      m.role === "candidate" && next?.kind === "clarification" && next.role === "interviewer" && next.clarification === m.clarification;
    if (answered) {
      items.push({ kind: "clarification", id: m.id, question: m.text, answer: next.text });
      i++;
    } else {
      items.push({ kind: "clarification", id: m.id, ...(m.role === "candidate" ? { question: m.text } : { answer: m.text }) });
    }
  }
  return items;
}

function Clarification({ question, answer }: { question?: string; answer?: string }) {
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2 text-[12px] leading-5">
      <p className="text-[11px] text-muted-foreground">Clarifying question</p>
      {question && <p className="font-medium text-foreground [overflow-wrap:anywhere]">{question}</p>}
      {answer && <p className="text-muted-foreground [overflow-wrap:anywhere]">{answer}</p>}
    </div>
  );
}

/**
 * What was said in the interview, read-only, next to the grading: the conversation as it went (the
 * problem statement aside), with each authored clarifying question and its answer kept compact.
 * Nothing when nothing was said.
 */
export function InterviewTranscript({ messages, replying = false }: { messages: readonly ChatMessage[]; replying?: boolean }) {
  const headingId = useId();
  if (messages.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div>
        <h2 id={headingId} className="text-sm font-medium">
          Interview
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          What you and the interviewer said during the attempt. The evaluation reads it too.
        </p>
      </div>
      <div className="max-h-[36rem] overflow-y-auto overscroll-contain rounded-xl border [scrollbar-width:thin]">
        <div role="log" aria-label="Interview transcript" className={cn(MESSAGE_COLUMN, "flex flex-col gap-4 px-5 py-4")}>
          {transcriptItems(messages).map((item) =>
            item.kind === "clarification" ? (
              <article key={item.id} aria-label="Clarifying question">
                <Clarification question={item.question} answer={item.answer} />
              </article>
            ) : (
              <article key={item.message.id} aria-label={item.message.role === "interviewer" ? "Interviewer" : "You"}>
                {item.message.role === "interviewer" ? (
                  <InterviewerMessage text={item.message.text} checkIn={item.message.kind === "checkin"} />
                ) : (
                  <CandidateMessage text={item.message.text} />
                )}
              </article>
            ),
          )}
          {replying && (
            <p aria-live="polite" className="text-[12px] text-muted-foreground">
              The interviewer is still replying to your last message…
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * The transcript of `initial` (the interview as the server read it), following a reply still running when
 * the attempt was finished (it is stored after Finish): the thread is read until that reply is in, then
 * no more (see `useConversation`; nothing is ever posted from here).
 */
export function LiveInterviewTranscript({ slug, attemptId, initial }: { slug: string; attemptId: string; initial: ConversationState }) {
  const { state } = useConversation(slug, attemptId, "interview", initial);
  return <InterviewTranscript messages={state.messages} replying={state.pending?.kind === "reply"} />;
}
