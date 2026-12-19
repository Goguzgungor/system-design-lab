"use client";

import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { ModelText } from "@/components/review/model-text";
import type { ChatMessage, ConversationState } from "@/lib/interview/types";
import { cn } from "@/lib/utils";

/** Within this many pixels of the end, the list counts as scrolled to the newest message. */
const AT_BOTTOM_SLACK = 32;

export interface MessageListHandle {
  /** Scrolls message `id` into view (the newest end when it isn't in the list). */
  scrollToMessage(id: string): void;
  scrollToBottom(): void;
  /** Whether the newest message is in view (the list is scrolled to its end). */
  isAtBottom(): boolean;
}

/** "Interviewer", above each of its messages; a check-in says that it was. */
export function InterviewerLabel({ checkIn = false }: { checkIn?: boolean }) {
  return (
    <p className="mb-0.5 text-[11px] font-medium text-muted-foreground">
      Interviewer
      {checkIn && <span className="font-normal"> · checking in</span>}
    </p>
  );
}

/** An interviewer message: labelled, on the left, as Markdown. */
export function InterviewerMessage({ text, checkIn, className }: { text: string; checkIn?: boolean; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <InterviewerLabel checkIn={checkIn} />
      <ModelText text={text} className="[overflow-wrap:anywhere]" />
    </div>
  );
}

/** The candidate's message: on the right, in a muted bubble, as typed. */
export function CandidateMessage({ text, sending }: { text: string; sending?: boolean }) {
  return (
    <div className="flex justify-end">
      <p
        className={cn(
          "max-w-[85%] rounded-lg bg-muted px-3 py-1.5 text-[13px] leading-5 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]",
          sending && "opacity-70",
        )}
      >
        <span className="sr-only">You: </span>
        {text}
      </p>
    </div>
  );
}

function TypingIndicator() {
  return (
    <p role="status" className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
      <span aria-hidden className="flex gap-0.5">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="size-1 animate-pulse rounded-full bg-current motion-reduce:animate-none"
            style={{ animationDelay: `${i * 150}ms` }}
          />
        ))}
      </span>
      Interviewer is typing…
    </p>
  );
}

/**
 * A conversation thread, oldest first, scrolled to the newest message as it arrives, unless the reader
 * scrolled up to read earlier ones. A reply being written shows as "Interviewer is typing…" and then
 * its text so far; a check-in in progress shows nothing. `lead` comes before the messages (the problem,
 * say) and `after` after them (why the last turn failed). `className` styles the scrolling viewport,
 * `contentClassName` the column of messages inside it (a reading measure in a wide panel, say).
 */
export function MessageList({
  messages,
  pending,
  lead,
  after,
  onAtBottomChange,
  className,
  contentClassName,
  ref,
}: {
  messages: readonly ChatMessage[];
  pending: ConversationState["pending"];
  lead?: ReactNode;
  after?: ReactNode;
  onAtBottomChange?: (atBottom: boolean) => void;
  className?: string;
  contentClassName?: string;
  ref?: Ref<MessageListHandle>;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const onAtBottomChangeRef = useRef(onAtBottomChange);
  useLayoutEffect(() => {
    onAtBottomChangeRef.current = onAtBottomChange;
  });

  const measure = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    // A collapsed panel (no width or height) has no real scroll position: it keeps what it last knew.
    if (el.clientWidth === 0 || el.clientHeight === 0) {
      if (el.scrollHeight > 0) return;
    }
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM_SLACK;
    if (atBottom === atBottomRef.current) return;
    atBottomRef.current = atBottom;
    onAtBottomChangeRef.current?.(atBottom);
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    measure();
  }, [measure]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToMessage(id) {
        const el = viewportRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
        if (el) el.scrollIntoView({ block: "nearest" });
        else scrollToBottom();
        measure();
      },
      scrollToBottom,
      isAtBottom: () => atBottomRef.current,
    }),
    [scrollToBottom, measure],
  );

  // Follow the newest message while the reader is at the end; one of the candidate's own always comes
  // into view. The first showing starts at the end.
  const last = messages.at(-1);
  const partial = pending?.kind === "reply" ? pending.partial : null;
  const typing = pending?.kind === "reply";
  const hasAfter = Boolean(after);
  const lastIdRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const ownNew = last && last.id !== lastIdRef.current && last.role === "candidate";
    lastIdRef.current = last?.id ?? null;
    if (atBottomRef.current || ownNew) scrollToBottom();
  }, [last, partial, typing, hasAfter, scrollToBottom]);

  // Resized (the panels dragged, hidden and shown again): still at the newest message if it was there.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current && el.clientWidth > 0) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={viewportRef}
      onScroll={measure}
      className={cn("min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]", className)}
    >
      <div className={cn("flex flex-col gap-4 px-4 pt-3 pb-4", contentClassName)}>
        {lead}
        {/* The finished messages are a live log; the reply being written is not read out until it is done. */}
        <div role="log" aria-label="Conversation" className="flex flex-col gap-4 empty:hidden">
          {messages.map((m) => (
            <article key={m.id} data-message-id={m.id} aria-label={m.role === "interviewer" ? "Interviewer" : "You"}>
              {m.role === "interviewer" ? (
                <InterviewerMessage text={m.text} checkIn={m.kind === "checkin"} />
              ) : (
                <CandidateMessage text={m.text} sending={m.id.startsWith("sending-")} />
              )}
            </article>
          ))}
        </div>
        {pending?.kind === "reply" &&
          (pending.partial ? (
            <div aria-busy>
              <InterviewerMessage text={pending.partial} />
            </div>
          ) : (
            <TypingIndicator />
          ))}
        {after}
      </div>
    </div>
  );
}
