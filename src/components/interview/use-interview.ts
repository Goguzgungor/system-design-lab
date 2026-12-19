"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getSettingsRequest } from "@/lib/api/evaluation-client";
import { CHECK_IN_TICK_MS, shouldCheckIn } from "@/lib/interview/checkin-policy";
import type { ChatMessage, CheckInFrequency, ConversationState } from "@/lib/interview/types";
import { type Conversation, useConversation } from "./use-conversation";

/** A turn waits at most this long for the latest work to be saved; then it goes ahead with what is stored. */
export const SAVE_BEFORE_TURN_MS = 4_000;

/** When the interviewer last said something, in ms; null when it hasn't yet. */
function lastInterviewerAt(messages: readonly ChatMessage[]): number | null {
  let last: number | null = null;
  for (const m of messages) {
    const at = m.role === "interviewer" ? Date.parse(m.at) : NaN;
    if (!Number.isNaN(at) && (last === null || at > last)) last = at;
  }
  return last;
}

/** The authored clarifying questions asked in the conversation. */
const clarificationsAsked = (messages: readonly ChatMessage[]) => [
  ...new Set(messages.flatMap((m) => (m.kind === "clarification" && m.clarification !== undefined ? [m.clarification] : []))),
];

export interface InterviewOptions {
  slug: string;
  attemptId: string;
  /** The interview thread as the page loaded it (a reply may be running). */
  initial: ConversationState;
  /** The check-in setting as the page loaded it. */
  checkIns: CheckInFrequency;
  /** The interviewer's status was checked and it can answer: check-ins wait until then. */
  interviewerReady: boolean;
  /** The work as the interviewer would read it now (see `workSignature`), to tell whether it changed. */
  work: () => string;
  /** Saves the latest work. */
  save: () => Promise<void>;
  /** The attempt is finished (here or in another tab): nothing more is saved, no more check-ins. */
  closed: () => boolean;
  /** The drawing was changed in another tab: no check-ins on a drawing this tab can't save. */
  conflicted: () => boolean;
  /** The candidate paused the timer. */
  paused: () => boolean;
  /** The clarifying questions revealed so far, kept with the attempt. */
  revealed: () => readonly number[];
  /** Keeps `next` (all of them) as the clarifying questions revealed. */
  reveal: (next: number[]) => void;
}

export interface Interview {
  conversation: Conversation;
  /** Whether the composer holds a draft: no check-in interrupts one. */
  onDraftChange: (hasText: boolean) => void;
  /** Whether the composer holds a message not sent yet (finishing would leave it unsaid). */
  hasDraft: () => boolean;
}

/**
 * The interview thread of an attempt in the workspace (see `useConversation`). Each turn first saves the
 * work, so the interviewer reads the latest notes and drawing. A clarifying question asked in the
 * conversation (here or in another tab) counts as revealed, as in v1.
 *
 * Check-ins: every 30 s, the policy decides whether the interviewer takes a look (see `shouldCheckIn`).
 * Not on a finished attempt or a drawing changed in another tab; not while the page is hidden (the timer
 * is an effect, cleaned up on hide). Only when the work changed since the interviewer last read it (a
 * reply reads it too), or, before that, since the attempt was opened here. A check-in counts once the
 * server took it: one it refused or skipped is asked for again at the next tick.
 *
 * The check-in setting may change on the Settings page while Next keeps the page hidden: it is read again
 * each time the page is shown (not the first time: the page just loaded it).
 */
export function useInterview(options: InterviewOptions): Interview {
  const { slug, attemptId, initial, checkIns } = options;
  // The latest options, for callbacks and timers that outlive a render.
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });

  // This tab's last check-in the server took (whether or not the interviewer spoke), the work as the
  // interviewer last read it (any turn the server took reads it), and check-ins failed in a row.
  const memoryRef = useRef({ lastAt: null as number | null, lastSignature: null as string | null, failed: 0 });
  // The work the turn being asked for reads, recorded once the server takes it.
  const readingRef = useRef<string | null>(null);
  const conversation = useConversation(slug, attemptId, "interview", initial, {
    beforeTurn: async () => {
      const { closed, work, save } = optionsRef.current;
      if (closed()) {
        readingRef.current = null;
        return;
      }
      readingRef.current = work();
      await Promise.race([save(), new Promise((resolve) => window.setTimeout(resolve, SAVE_BEFORE_TURN_MS))]);
    },
    onTurnStart: () => {
      if (readingRef.current !== null) memoryRef.current.lastSignature = readingRef.current;
    },
    onTurnEnd: (turn, ok) => {
      const memory = memoryRef.current;
      if (ok) memory.failed = 0;
      else if (turn === "checkin") memory.failed += 1;
    },
  });
  const conversationRef = useRef(conversation);
  useLayoutEffect(() => {
    conversationRef.current = conversation;
  });
  const messages = conversation.state.messages;

  const [frequency, setFrequency] = useState(checkIns);
  const [checkInsProp, setCheckInsProp] = useState(checkIns);
  if (checkIns !== checkInsProp) {
    setCheckInsProp(checkIns);
    setFrequency(checkIns);
  }
  const settingsShownRef = useRef(false);
  useEffect(() => {
    if (!settingsShownRef.current) {
      settingsShownRef.current = true;
      return;
    }
    const controller = new AbortController();
    getSettingsRequest(controller.signal).then(
      (settings) => {
        if (!controller.signal.aborted) setFrequency(settings.checkIns);
      },
      () => {
        // Server unreachable: keep the frequency known so far.
      },
    );
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const { closed, revealed, reveal } = optionsRef.current;
    if (closed()) return;
    const current = revealed();
    const added = clarificationsAsked(messages).filter((index) => !current.includes(index));
    if (added.length) reveal([...current, ...added]);
  }, [messages]);

  const composingRef = useRef(false);
  const onDraftChange = useCallback((hasText: boolean) => {
    composingRef.current = hasText;
  }, []);
  const hasDraft = useCallback(() => composingRef.current, []);

  const openedAtRef = useRef<number | null>(null);
  // A check-in asked for, until the server answers.
  const askingRef = useRef(false);
  useEffect(() => {
    if (openedAtRef.current === null) {
      openedAtRef.current = Date.now();
      memoryRef.current.lastSignature = optionsRef.current.work();
    }
    if (frequency === "off") return;
    const openedAt = openedAtRef.current;
    const timer = window.setInterval(() => {
      const { closed, conflicted, paused, work, interviewerReady } = optionsRef.current;
      if (closed() || conflicted()) return;
      const current = conversationRef.current;
      const memory = memoryRef.current;
      const now = Date.now();
      const go = shouldCheckIn({
        now,
        frequency,
        openedAt,
        lastInterviewerAt: lastInterviewerAt(current.state.messages),
        lastCheckInAt: memory.lastAt,
        signature: work(),
        lastCheckInSignature: memory.lastSignature,
        pending: askingRef.current || current.state.pending !== null || current.busy,
        paused: paused(),
        visible: document.visibilityState === "visible",
        composing: composingRef.current,
        available: interviewerReady,
        failedCheckIns: memory.failed,
      });
      if (!go) return;
      askingRef.current = true;
      void current.checkIn().then((started) => {
        askingRef.current = false;
        if (started) memory.lastAt = now;
      });
    }, CHECK_IN_TICK_MS);
    return () => window.clearInterval(timer);
  }, [frequency]);

  return { conversation, onDraftChange, hasDraft };
}
