"use client";

import { type RefObject, useCallback, useRef } from "react";
import type { PanelImperativeHandle } from "react-resizable-panels";
import type { ChatMessage } from "@/lib/interview/types";
import type { InterviewPanelHandle } from "./interview-panel";
import { useInterviewerNotices } from "./use-interviewer-notices";

export interface SidePanelNotices {
  /** The first interviewer message not seen yet, for a dot on the side panel's toggle. */
  unseen: string | null;
  /** For the side panel's `onResize`: shown again with a message waiting, it brings the message into view. */
  onSideResize: (collapsed: boolean) => void;
  /** For the `InterviewPanel`: scrolled to the end, in view, the waiting message counts as seen. */
  onAtBottomChange: (atBottom: boolean) => void;
}

/**
 * The interviewer's messages, for the interview panel in the workspace's collapsible side panel: one
 * that arrives out of view (the side panel collapsed, the conversation scrolled up, the tab in the
 * background) raises a toast and `unseen` until it is seen (see `useInterviewerNotices`). The toast's
 * "Open" shows the side panel, scrolls to the message and puts the focus in the composer.
 */
export function useSidePanelNotices({
  key,
  messages,
  enabled,
  sidePanelRef,
  interviewRef,
}: {
  /** Names the toast, one per attempt. */
  key: string;
  messages: readonly ChatMessage[];
  enabled: boolean;
  sidePanelRef: RefObject<PanelImperativeHandle | null>;
  /** The `InterviewPanel`'s. */
  interviewRef: RefObject<InterviewPanelHandle | null>;
}): SidePanelNotices {
  const collapsedRef = useRef(false);
  const inView = useCallback(
    () => !collapsedRef.current && document.visibilityState === "visible" && (interviewRef.current?.isAtBottom() ?? true),
    [interviewRef],
  );
  const open = useCallback(
    (id: string) => {
      const panel = sidePanelRef.current;
      if (panel?.isCollapsed()) panel.expand();
      // Once the panel has its size back.
      window.requestAnimationFrame(() => {
        interviewRef.current?.showMessage(id);
        interviewRef.current?.focusComposer();
      });
    },
    [sidePanelRef, interviewRef],
  );
  const { unseen, markSeen } = useInterviewerNotices({ key, messages, inView, onOpen: open, enabled });

  const onSideResize = (collapsed: boolean) => {
    const wasCollapsed = collapsedRef.current;
    collapsedRef.current = collapsed;
    if (wasCollapsed && !collapsed && unseen) {
      window.requestAnimationFrame(() => interviewRef.current?.showMessage(unseen));
      markSeen();
    }
  };
  const onAtBottomChange = (atBottom: boolean) => {
    if (atBottom && inView()) markSeen();
  };

  return { unseen, onSideResize, onAtBottomChange };
}
