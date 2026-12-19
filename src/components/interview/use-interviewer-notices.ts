"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { ChatMessage } from "@/lib/interview/types";
import { messagePreview } from "@/lib/interview/view";

/** How long the notification stays: long enough to read the opening of the message. */
const NOTICE_DURATION_MS = 10_000;

/** Interviewer messages worth telling about: not the authored answers to the candidate's own chips. */
const noticeable = (m: ChatMessage) => m.role === "interviewer" && m.kind !== "clarification";

/**
 * Tells the candidate about interviewer messages they can't see: the panel is hidden, the conversation
 * is scrolled up, or the tab is in the background. A toast shows the opening of the message with an
 * "Open" action (which marks it seen), and `unseen` (the first message not seen yet) stays set until `markSeen`, for a dot on
 * the panel's toggle. Messages already there when the page loaded are not news; one toast is reused, so
 * several messages never pile up. A message that arrives while the tab is hidden is told about when the
 * tab is back, if it is still out of view then.
 */
export function useInterviewerNotices({
  key,
  messages,
  inView,
  onOpen,
  enabled = true,
}: {
  /** Names the toast, one per attempt. */
  key: string;
  messages: readonly ChatMessage[];
  /** Whether the newest message is in view right now. */
  inView: () => boolean;
  /** "Open": show message `id`. */
  onOpen: (id: string) => void;
  enabled?: boolean;
}): { unseen: string | null; markSeen: () => void } {
  const [unseen, setUnseen] = useState<string | null>(null);
  const unseenRef = useRef<string | null>(null);
  const knownRef = useRef<Set<string> | null>(null);
  const latestRef = useRef({ inView, onOpen, enabled });
  useLayoutEffect(() => {
    latestRef.current = { inView, onOpen, enabled };
  });
  const toastId = `interviewer-message:${key}`;

  const markSeen = useCallback(() => {
    if (unseenRef.current === null) return;
    unseenRef.current = null;
    setUnseen(null);
    toast.dismiss(toastId);
  }, [toastId]);

  const notify = useCallback(
    (message: ChatMessage) => {
      toast(`Interviewer: ${messagePreview(message.text)}`, {
        id: toastId,
        duration: NOTICE_DURATION_MS,
        action: {
          label: "Open",
          onClick: () => {
            // Sonner gives the focus back to where it was (the canvas, say) once it leaves the toast:
            // let that happen now, so the focus `onOpen` moves to the composer stays there.
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            latestRef.current.onOpen(unseenRef.current ?? message.id);
            markSeen();
          },
        },
      });
    },
    [toastId, markSeen],
  );

  // The page is left (Next keeps it hidden): its notification would lead nowhere.
  useLayoutEffect(() => () => void toast.dismiss(toastId), [toastId]);

  // The newest message that arrived while the tab was hidden, to tell about when it is back.
  const heldRef = useRef<ChatMessage | null>(null);
  useEffect(() => {
    const known = knownRef.current;
    if (!known) {
      knownRef.current = new Set(messages.map((m) => m.id));
      return;
    }
    const fresh = messages.filter((m) => !known.has(m.id) && !m.id.startsWith("sending-"));
    for (const m of fresh) known.add(m.id);
    const news = fresh.filter(noticeable);
    if (!news.length || !latestRef.current.enabled) return;
    if (latestRef.current.inView()) return;
    if (unseenRef.current === null) {
      unseenRef.current = news[0].id;
      setUnseen(news[0].id);
    }
    const newest = news[news.length - 1];
    if (document.visibilityState === "hidden") heldRef.current = newest;
    else notify(newest);
  }, [messages, notify]);

  // Back to the tab: what arrived meanwhile is either in view now, or told about.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible" || unseenRef.current === null) return;
      const held = heldRef.current;
      heldRef.current = null;
      if (latestRef.current.inView()) markSeen();
      else if (held) notify(held);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [markSeen, notify]);

  return { unseen, markSeen };
}
