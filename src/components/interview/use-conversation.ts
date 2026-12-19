"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api/attempts-client";
import { getConversationRequest, isConversationBusy, postConversationRequest } from "@/lib/api/conversation-client";
import type { ConversationPost } from "@/lib/api/schemas";
import { isUnreadable } from "@/lib/interview/error-copy";
import { CANDIDATE_MESSAGE_MAX, CONVERSATION_UNREADABLE, type ConversationState, type Thread } from "@/lib/interview/types";
import { requestErrorMessage } from "@/lib/interview/view";

/** How often the thread is read while an interviewer turn is running. */
export const POLL_MS = 700;

/** The toast for a turn refused because another one is still running (another tab, a double send). */
export const STILL_ANSWERING = "The interviewer is still answering";

export interface ConversationOptions {
  /**
   * Runs before each interviewer turn is asked for (a message, a retry, a check-in), so the server reads
   * the latest work: the workspace saves the notes and the drawing. A failure doesn't stop the turn.
   */
  beforeTurn?: () => Promise<void>;
  /**
   * The server took an interviewer turn and it is running (a message, a retry, a check-in). Not called
   * for a request it refused, nor for a check-in it skipped (the candidate's message was unanswered).
   */
  onTurnStart?: (turn: "reply" | "checkin") => void;
  /** An interviewer turn ended: `ok` when it was stored (or passed silently), false when it failed. */
  onTurnEnd?: (turn: "reply" | "checkin", ok: boolean) => void;
}

export interface Conversation {
  state: ConversationState;
  /** Says `text`; resolves false when it wasn't taken (the text should go back to the composer). */
  send(text: string): Promise<boolean>;
  /** Asks authored clarifying question `index`; its answer is added at once. */
  clarify(index: number): Promise<void>;
  /**
   * Asks the interviewer to take a look; silent unless it has something to say. Resolves true when the
   * server took it, false when it didn't start (a turn running, the candidate's message unanswered, a
   * failure).
   */
  checkIn(): Promise<boolean>;
  /** Asks again for the reply (or check-in) that failed. */
  retry(): Promise<void>;
  /** The candidate's own request is on its way, or the interviewer is replying: nothing more can be said. */
  busy: boolean;
}

const isConflict = (err: unknown, code: string) => err instanceof ApiError && err.status === 409 && err.code === code;

function useTabVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const sync = () => setVisible(document.visibilityState !== "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return visible;
}

/**
 * One conversation thread of an attempt, kept in step with the server: what the candidate does is posted,
 * and the thread is read every 700 ms while an interviewer turn runs (also one already running when the
 * page loaded, after a reload say). Reading pauses while the tab is hidden, and while Next keeps the page
 * mounted but hidden (React Activity cleans up effects on hide); showing it again catches up at once.
 *
 * A pending check-in is silent: it doesn't make the thread busy, and anything the candidate does takes
 * over from it (the server drops it). A message sent while a reply is still running (from another tab)
 * is refused with 409: the toast says the interviewer is still answering, and the thread is read again.
 *
 * A thread whose saved file the server can't read takes no more messages, and asking again won't help:
 * once a read or a post finds that, its `error` is `CONVERSATION_UNREADABLE` and nothing is read, posted
 * or checked in again (until the page is loaded again).
 */
export function useConversation(
  slug: string,
  attemptId: string,
  thread: Thread,
  initial: ConversationState,
  options: ConversationOptions = {},
): Conversation {
  const [state, setState] = useState(initial);
  const [inFlight, setInFlight] = useState(false);
  const stateRef = useRef(state);
  const inFlightRef = useRef(false);
  // Bumped whenever a post starts or ends: a read started before then may predate it and is dropped.
  const generationRef = useRef(0);
  // The latest post: only its answer is applied (a check-in's answer never overrides a message's).
  const lastPostRef = useRef(0);
  // Posts on their way: reads wait for their answers (which are newer).
  const postingRef = useRef(0);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  const tabVisible = useTabVisible();

  const apply = useCallback((next: ConversationState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  /** The saved file can't be read: the thread shows what it has, and says so. */
  const markUnreadable = useCallback(() => {
    apply({ messages: stateRef.current.messages, pending: null, error: CONVERSATION_UNREADABLE });
  }, [apply]);
  const unreadable = () => stateRef.current.error === CONVERSATION_UNREADABLE;

  /** Reads the thread; resolves false when the answer was dropped as out of date. */
  const read = useCallback(
    async (signal?: AbortSignal): Promise<boolean> => {
      const generation = generationRef.current;
      let next: ConversationState;
      try {
        next = await getConversationRequest(slug, attemptId, thread, signal);
      } catch (err) {
        if (isUnreadable(err) && !signal?.aborted) markUnreadable();
        throw err;
      }
      // A candidate action or a post under way has a newer answer coming (and shows its message already).
      if (signal?.aborted || generation !== generationRef.current || inFlightRef.current || postingRef.current) return false;
      apply(next);
      return true;
    },
    [slug, attemptId, thread, apply, markUnreadable],
  );

  const refetch = useCallback(() => {
    read().catch(() => {
      // Server unreachable: the next read (or the next action) finds out.
    });
  }, [read]);

  /** Posts `body`; resolves with the state applied, or throws. */
  const post = useCallback(
    async (body: ConversationPost): Promise<ConversationState> => {
      const id = ++lastPostRef.current;
      generationRef.current++;
      postingRef.current++;
      try {
        const next = await postConversationRequest(slug, attemptId, body);
        if (id === lastPostRef.current) apply(next);
        return next;
      } finally {
        postingRef.current--;
        generationRef.current++;
      }
    },
    [slug, attemptId, apply],
  );

  const startCandidateAction = () => {
    inFlightRef.current = true;
    setInFlight(true);
  };
  const endCandidateAction = () => {
    inFlightRef.current = false;
    setInFlight(false);
  };
  const beforeTurn = async () => {
    await optionsRef.current.beforeTurn?.().catch(() => {});
  };
  const replyRunning = () => stateRef.current.pending?.kind === "reply";
  /** Posts a turn; resolves with the kind of turn the server's answer shows running (see `onTurnStart`). */
  const postTurn = async (body: ConversationPost): Promise<"reply" | "checkin" | null> => {
    const started = (await post(body)).pending?.kind ?? null;
    if (started) optionsRef.current.onTurnStart?.(started);
    return started;
  };

  /**
   * A turn the server refused (or never got): a busy thread is said so and read again; anything else is
   * toasted in the candidate's terms, never with the technical reason.
   */
  const refused = (err: unknown, what: string) => {
    if (isConversationBusy(err)) {
      toast(STILL_ANSWERING);
      refetch();
    } else {
      toast.error(what, { description: requestErrorMessage(err) });
      if (isUnreadable(err)) markUnreadable();
      else if (err instanceof ApiError && err.status === 409) refetch();
    }
  };

  const send = async (text: string): Promise<boolean> => {
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > CANDIDATE_MESSAGE_MAX || inFlightRef.current || unreadable()) return false;
    if (replyRunning()) {
      toast(STILL_ANSWERING);
      return false;
    }
    startCandidateAction();
    const before = stateRef.current;
    // Shown at once; the server's answer replaces it.
    apply({
      messages: [...before.messages, { id: `sending-${Date.now()}`, role: "candidate", text: trimmed, at: new Date().toISOString() }],
      pending: { kind: "reply", partial: "" },
      error: null,
    });
    try {
      await beforeTurn();
      await postTurn({ thread, action: "say", text: trimmed });
      return true;
    } catch (err) {
      if (stateRef.current.messages.at(-1)?.id.startsWith("sending-")) apply(before);
      refused(err, "Couldn't send your message");
      return false;
    } finally {
      endCandidateAction();
    }
  };

  const clarify = async (index: number): Promise<void> => {
    if (inFlightRef.current || unreadable()) return;
    if (replyRunning()) {
      toast(STILL_ANSWERING);
      return;
    }
    startCandidateAction();
    try {
      await post({ thread: "interview", action: "clarify", index });
    } catch (err) {
      refused(err, "Couldn't ask that question");
    } finally {
      endCandidateAction();
    }
  };

  const retry = async (): Promise<void> => {
    if (inFlightRef.current || unreadable()) return;
    startCandidateAction();
    try {
      await beforeTurn();
      await postTurn({ thread, action: "retry" });
    } catch (err) {
      // Answered meanwhile (another tab retried): just catch up.
      if (isConflict(err, "nothing-to-retry")) refetch();
      else refused(err, "Couldn't retry");
    } finally {
      endCandidateAction();
    }
  };

  const checkIn = async (): Promise<boolean> => {
    if (inFlightRef.current || stateRef.current.pending || unreadable()) return false;
    try {
      await beforeTurn();
      if (inFlightRef.current || stateRef.current.pending) return false;
      return (await postTurn({ thread: "interview", action: "checkin" })) === "checkin";
    } catch (err) {
      // Silent, like the check-in itself: a busy thread means a turn is running anyway.
      if (isConversationBusy(err)) refetch();
      else optionsRef.current.onTurnEnd?.("checkin", false);
      if (isUnreadable(err)) markUnreadable();
      return false;
    }
  };

  // A turn that ends, here or seen ending after a reload or in another tab, is reported once. A message
  // shown before the server took it (then refused) was no turn.
  const previousRef = useRef(state);
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = state;
    const shownEarly = previous.messages.at(-1)?.id.startsWith("sending-");
    const ended = previous.pending && !state.pending && !shownEarly ? previous.pending.kind : null;
    if (ended) optionsRef.current.onTurnEnd?.(ended, state.error === null);
  }, [state]);

  // Read every 700 ms while a turn runs and the tab is in view. Each answer is a new state, which runs
  // this again for the next read; a dropped answer reads again, a failed read a little later.
  const pending = state.pending !== null;
  useEffect(() => {
    if (!pending || !tabVisible) return;
    const controller = new AbortController();
    let timer: number | undefined;
    const schedule = (delay: number) => {
      timer = window.setTimeout(() => {
        read(controller.signal).then(
          (applied) => {
            if (!applied && !controller.signal.aborted) schedule(POLL_MS);
          },
          (err: unknown) => {
            // An unreadable file stays unreadable: no more reads (see `markUnreadable`).
            if (!controller.signal.aborted && !isUnreadable(err)) schedule(Math.min(delay * 2, 10_000));
          },
        );
      }, delay);
    };
    schedule(POLL_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [pending, tabVisible, state, read]);

  // Catch up when the page is shown again (not on the first showing: `initial` is fresh) and when the
  // tab comes back into view.
  const shownBeforeRef = useRef(false);
  useEffect(() => {
    if (shownBeforeRef.current) refetch();
    shownBeforeRef.current = true;
  }, [refetch]);
  const wasVisibleRef = useRef(tabVisible);
  useEffect(() => {
    if (tabVisible && !wasVisibleRef.current) refetch();
    wasVisibleRef.current = tabVisible;
  }, [tabVisible, refetch]);

  return { state, send, clarify, checkIn, retry, busy: inFlight || state.pending?.kind === "reply" };
}
