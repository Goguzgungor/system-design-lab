"use client";

import {
  LoaderCircleIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { usePanelRef } from "react-resizable-panels";
import { toast } from "sonner";
import { useEvaluatorStatus } from "@/components/evaluator-status";
import { InterviewPanel, type InterviewPanelHandle } from "@/components/interview/interview-panel";
import { useConversation } from "@/components/interview/use-conversation";
import { useInterviewerNotices } from "@/components/interview/use-interviewer-notices";
import { DifficultyBadge } from "@/components/questions/difficulty-badge";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  createAttemptRequest,
  deleteAttemptRequest,
  finishAttemptRequest,
  patchAttemptRequest,
  saveSceneRequest,
} from "@/lib/api/attempts-client";
import { getSettingsRequest } from "@/lib/api/evaluation-client";
import { MAX_ELAPSED_SECONDS, type NoteSection, type StoredScene } from "@/lib/attempts/types";
import type { Difficulty } from "@/lib/content/constants";
import type { QA } from "@/lib/content/parse";
import { CHECK_IN_TICK_MS, shouldCheckIn } from "@/lib/interview/checkin-policy";
import type { ChatMessage, CheckInFrequency, ConversationState } from "@/lib/interview/types";
import { workSignature } from "@/lib/interview/work-signature";
import { attemptHref, questionHref, reviewHref } from "@/lib/routes";
import type { AttemptFields } from "@/lib/workspace/attempt-patch";
import { SaveRejectedError } from "@/lib/workspace/save-queue";
import { isTogglePaletteKey, isToggleSideKey } from "@/lib/workspace/shortcuts";
import { tabIds } from "@/lib/workspace/tab-ids";
import type { ServerSavedAt, UnsavedDraft } from "@/lib/workspace/unsaved-draft";
import { Canvas, type CanvasHandle } from "./canvas";
import { FinishDialog, SaveStatus, SceneConflictNotice } from "./header-controls";
import { NotesPanel } from "./notes-panel";
import { Palette, type PaletteComponent } from "./palette";
import { attemptJson, createSaveQueues, type SceneConflict, useSaveState, useSceneConflict } from "./save-queues";
import { Timer, useStopwatch } from "./timer";
import { usePaletteHidden } from "./use-palette-hidden";
import { useUnsavedDraft } from "./use-unsaved-draft";

export interface WorkspaceQuestion {
  slug: string;
  title: string;
  difficulty: Difficulty;
  timeLimitMinutes: number;
  problem: string;
  clarifyingQuestions: QA[];
}

export interface WorkspaceAttempt {
  id: string;
  elapsedSeconds: number;
  notes: Record<NoteSection, string>;
  revealedClarifications: number[];
  /**
   * When the server last stored the attempt and the drawing (and which tab saved the drawing): an unsaved
   * draft older than that is out of date, and drawing saves are based on that version.
   */
  savedAt: ServerSavedAt;
}

/** The timer's progress is saved at least this often while it runs. */
const ELAPSED_SAVE_INTERVAL_MS = 15_000;

/** The API stores at most a day; the timer itself may run on past that. */
const storableSeconds = (seconds: number) => Math.min(seconds, MAX_ELAPSED_SECONDS);

/**
 * Width of the interview and notes panel. With the 176 px palette and the 56 px sidebar rail, this keeps
 * the canvas at least 730 px wide in a 1280 px window: narrower, Excalidraw switches to its phone layout.
 */
const SIDE_PANEL_WIDTH = 300;
const SIDE_PANEL_MIN_WIDTH = 260;

/** Whether the interview and notes panel is hidden, kept so a reload shows the canvas where it was. */
const SIDE_COLLAPSED_KEY = "sdl:workspace-side-collapsed";

function readSideCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDE_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSideCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDE_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // Storage disabled: the panel just opens shown next time.
  }
}

/** A turn waits at most this long for the latest work to be saved; then it goes ahead with what is stored. */
const SAVE_BEFORE_TURN_MS = 4_000;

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

/**
 * The practice workspace: the interview (the problem, the conversation with the interviewer and the
 * clarifying questions), notes, the Excalidraw canvas with the component palette, a timer, and autosave.
 * Nothing typed or drawn is lost on refresh or close: changes save about a second after they happen, and whatever is unsaved when the page is unloaded or the tab is
 * hidden is also sent with `navigator.sendBeacon` / a keepalive request, and kept as a draft in the tab
 * (a reload can render before that request lands; the reloaded page applies the draft).
 *
 * A tab left open on the attempt doesn't put its old drawing over a newer one saved from another tab:
 * the server refuses its drawing saves, and on becoming visible it asks whether the drawing changed.
 * Either way it says "Changed in another tab — reload to continue", stops saving the drawing and shows
 * it read-only (notes still save; they are saved per section). If this tab's drawing has edits of its
 * own (drawn while the server was unreachable, say), they are never dropped silently: they can be copied
 * to a new attempt, and reloading or leaving asks first.
 *
 * The interviewer checks in now and then while the attempt is open (see `shouldCheckIn`), and a message
 * that arrives out of view raises a toast and a dot on the panel's toggle.
 *
 * With Cache Components, Next keeps a page you navigate away from mounted but hidden (React Activity):
 * effects clean up on hide and run again when you come back, so everything below is written to survive
 * hide/show cycles (see also `Canvas`). The conversation stops reading and the check-ins stop while
 * hidden, and catch up when shown.
 */
export function Workspace({
  question,
  attempt,
  scene,
  components,
  conversation: initialConversation,
  checkIns,
}: {
  question: WorkspaceQuestion;
  attempt: WorkspaceAttempt;
  scene: StoredScene | null;
  components: PaletteComponent[];
  /** The interview thread as the page loaded it (a reply may be running). */
  conversation: ConversationState;
  checkIns: CheckInFrequency;
}) {
  const { slug } = question;
  const attemptId = attempt.id;
  const router = useRouter();
  const stopwatch = useStopwatch(attempt.elapsedSeconds);
  const [canvas, setCanvas] = useState<CanvasHandle | null>(null);
  const [notes, setNotes] = useState(attempt.notes);
  const [sideCollapsed, setSideCollapsed] = useState(false);
  const [paletteHidden, setPaletteHidden] = usePaletteHidden();
  const [confirmed, setConfirmed] = useState(false);
  // Finished here or in another tab: nothing more is saved, and the page only leads to the review.
  const [finished, setFinished] = useState(false);
  const sidePanelRef = usePanelRef();

  // What this tab hadn't saved when the page last went away (only what the server has nothing newer of):
  // shown at once (adjusting state while rendering), saved again by the effect further down.
  const [draft, draftStore] = useUnsavedDraft(slug, attemptId, attempt.savedAt);

  const [queues] = useState(() =>
    createSaveQueues(
      slug,
      attemptId,
      {
        notes: attempt.notes,
        revealedClarifications: attempt.revealedClarifications,
        elapsedSeconds: attempt.elapsedSeconds,
      },
      {
        scene,
        sceneSavedAt: attempt.savedAt.sceneSavedAt,
        // Once everything is stored, a draft written when the tab was hidden is out of date. This also
        // runs for a save that completes after the page was hidden or unmounted.
        onSettled: () => draftStore.clear(),
      },
    ),
  );
  const sceneConflict = useSceneConflict(queues);
  const conflicted = sceneConflict !== "none";
  // A conflicted drawing isn't sent: the status is the notes' alone (panning it doesn't flash "Saving…").
  const save = useSaveState(queues, !conflicted);
  // Mirrors `finished` for handlers and cleanups, which must stop saving at once.
  const closedRef = useRef(false);
  // Panel ids end up in the DOM, where a second workspace kept hidden by Next must not repeat them.
  const panelIds = useId();

  // This tab's id must stay its own while the tab is open (see `tabIds`).
  useEffect(() => {
    tabIds().hold(queues.sceneOrigin().tabId);
  }, [queues]);

  const [shownDraft, setShownDraft] = useState<UnsavedDraft | null>(null);
  if (draft && draft !== shownDraft) {
    setShownDraft(draft);
    const patch = draft.attempt;
    if (patch?.notes) setNotes((current) => ({ ...current, ...patch.notes }));
  }

  // The latest notes and clarifications, for saves that happen outside rendering.
  const fieldsRef = useRef({ notes: attempt.notes, revealedClarifications: attempt.revealedClarifications });
  const [initialJson] = useState(() => attemptJson(attempt));
  const lastPushedRef = useRef<string | null>(null);

  const pushAttempt = useCallback(() => {
    if (closedRef.current) return;
    const state: AttemptFields = {
      ...fieldsRef.current,
      elapsedSeconds: storableSeconds(stopwatch.elapsedSeconds()),
    };
    const json = attemptJson(state);
    if (json === (lastPushedRef.current ?? initialJson)) return;
    lastPushedRef.current = json;
    queues.attempt.push(state);
  }, [queues, stopwatch, initialJson]);

  const saveNow = useCallback(async () => {
    pushAttempt();
    await Promise.all([queues.scene.flush(), queues.attempt.flush()]);
  }, [pushAttempt, queues]);

  /** Keeps what is unsaved as this tab's draft, with what its drawing is based on. */
  const saveDraft = useCallback(() => {
    const unsaved = queues.unsaved();
    draftStore.save(unsaved && { ...unsaved, ...queues.sceneOrigin() });
  }, [queues, draftStore]);

  // The drawing as last reported (or as the page or the draft opened it), for "has the work changed?".
  const elementsRef = useRef<readonly unknown[]>(scene?.elements ?? []);
  const onSceneChange = useCallback(
    (next: StoredScene) => {
      elementsRef.current = next.elements;
      if (!closedRef.current) queues.scene.push(next);
    },
    [queues],
  );

  function changeNote(section: NoteSection, text: string) {
    const next = { ...fieldsRef.current.notes, [section]: text };
    fieldsRef.current = { ...fieldsRef.current, notes: next };
    setNotes(next);
    pushAttempt();
  }

  /** The clarifying questions asked so far, kept with the attempt as in v1 (only ever added to). */
  const changeRevealed = useCallback(
    (next: number[]) => {
      fieldsRef.current = { ...fieldsRef.current, revealedClarifications: next };
      pushAttempt();
    },
    [pushAttempt],
  );

  // Timer: saved when it starts or stops, and every 15 s while it runs.
  useEffect(() => {
    const unsubscribe = stopwatch.subscribe(pushAttempt);
    const interval = window.setInterval(() => {
      if (!stopwatch.running) return;
      pushAttempt();
      queues.attempt.flush().catch(() => {
        // Shown by the save status; the queue retries.
      });
    }, ELAPSED_SAVE_INTERVAL_MS);
    return () => {
      unsubscribe();
      window.clearInterval(interval);
    };
  }, [stopwatch, pushAttempt, queues]);

  // Saves what the draft restored, once (effects also run again each time the page is shown).
  const savedDraftRef = useRef<UnsavedDraft | null>(null);
  useEffect(() => {
    if (!draft || savedDraftRef.current === draft || closedRef.current) return;
    savedDraftRef.current = draft;
    const patch = draft.attempt;
    if (patch) {
      if (patch.elapsedSeconds !== undefined) stopwatch.raiseTo(patch.elapsedSeconds);
      fieldsRef.current = {
        notes: { ...fieldsRef.current.notes, ...patch.notes },
        revealedClarifications: patch.revealedClarifications ?? fieldsRef.current.revealedClarifications,
      };
      pushAttempt();
    }
    if (draft.scene) {
      queues.scene.push(draft.scene);
      elementsRef.current = draft.scene.elements;
      // Saves as the tab that wrote the draft, the page before a reload (the drawing its beacon may have
      // stored since is its own, not another tab's), unless that tab is still open: a duplicated browser
      // tab copies the drafts of the original. Asking takes a moment; the drawing is saved a second
      // after it was pushed.
      const writer = draft.tabId;
      if (writer) {
        tabIds()
          .isFree(writer)
          .then((free) => {
            if (free && queues.continueAs(writer)) tabIds().hold(writer);
          });
      }
    }
    // The queues hold it now; if the page goes away before it is saved, a new draft is written.
    draftStore.clear();
  }, [draft, draftStore, stopwatch, pushAttempt, queues]);

  // Leaving the page or hiding the tab hands unsaved changes to the browser as well (the normal save
  // still confirms them if the page lives on), and keeps them as this tab's draft. beforeunload comes
  // first on a reload, before the browser asks the server for the new page; pagehide only fires once
  // that page arrives. beforeunload also asks before leaving while a save is failing, when the browser
  // refused a change too big to hand over, or when a drawing changed in another tab would discard this
  // tab's edits.
  //
  // The listeners don't come and go with the effect: after in-app navigation Next keeps this page hidden
  // (Activity), or unmounts it, with its queues possibly still retrying, and reloading or closing the tab
  // from another page must still write the draft and ask. So they stay while the workspace is hidden
  // until nothing more can be saved (stored, or refused for good: that no longer asks, as there is no
  // workspace on screen to fix it in), and come back when it is shown. `close` removes them for good.
  const shownRef = useRef(false);
  const detachUnloadRef = useRef<(() => void) | null>(null);
  const stopWatchingRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (closedRef.current) return;
    shownRef.current = true;
    stopWatchingRef.current?.();
    stopWatchingRef.current = null;
    if (!detachUnloadRef.current) {
      const handOver = (): boolean => {
        if (closedRef.current) return true;
        pushAttempt();
        // The small notes patch first: both kinds of request share the browser's 64 KiB allowance.
        const attemptSent = queues.attempt.flushWithBeacon();
        const sceneSent = queues.scene.flushWithBeacon();
        saveDraft();
        return attemptSent && sceneSent;
      };
      const onPageHide = () => {
        handOver();
      };
      const onVisibilityChange = () => {
        if (document.visibilityState === "hidden") handOver();
      };
      const onBeforeUnload = (event: BeforeUnloadEvent) => {
        const handedOver = handOver();
        if (closedRef.current) return;
        const ask = shownRef.current
          ? !handedOver ||
            queues.scene.state === "error" ||
            queues.attempt.state === "error" ||
            queues.sceneConflict === "unsaved-changes"
          : queues.sceneConflict === "unsaved-changes" ||
            (queues.stillSaving &&
              (!handedOver || Boolean(queues.scene.error?.retrying || queues.attempt.error?.retrying)));
        if (ask) event.preventDefault();
      };
      window.addEventListener("pagehide", onPageHide);
      document.addEventListener("visibilitychange", onVisibilityChange);
      window.addEventListener("beforeunload", onBeforeUnload);
      detachUnloadRef.current = () => {
        window.removeEventListener("pagehide", onPageHide);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("beforeunload", onBeforeUnload);
      };
    }

    // Leaving the workspace inside the app (the page is kept, hidden, or unmounted) saves normally; while
    // the server is unreachable, say that leaving the tab now would lose what isn't saved.
    return () => {
      shownRef.current = false;
      if (closedRef.current) return;
      const retrying = Boolean(queues.scene.error?.retrying || queues.attempt.error?.retrying);
      pushAttempt();
      Promise.all([queues.scene.flush(), queues.attempt.flush()]).catch(() => {});
      if (retrying) toast.warning("Not saved yet — keep this tab open until the server is back.");
      if (queues.sceneConflict === "unsaved-changes") {
        toast.warning("Your drawing changes weren't saved", {
          description: "The drawing was changed in another tab. Go back to the attempt to copy yours to a new one.",
        });
      }
      const detachOnceSettled = () => {
        // Edits in a drawing changed in another tab (also found after leaving) still ask before closing.
        if (shownRef.current || queues.stillSaving || queues.sceneConflict === "unsaved-changes") return;
        detachUnloadRef.current?.();
        detachUnloadRef.current = null;
        stopWatchingRef.current?.();
        stopWatchingRef.current = null;
      };
      const offScene = queues.scene.subscribe(detachOnceSettled);
      const offAttempt = queues.attempt.subscribe(detachOnceSettled);
      stopWatchingRef.current = () => {
        offScene();
        offAttempt();
      };
      detachOnceSettled();
    };
  }, [pushAttempt, queues, saveDraft]);

  const close = useCallback(() => {
    closedRef.current = true;
    stopwatch.pause("user");
    draftStore.clear();
    detachUnloadRef.current?.();
    detachUnloadRef.current = null;
    stopWatchingRef.current?.();
    stopWatchingRef.current = null;
    setFinished(true);
  }, [stopwatch, draftStore]);

  useEffect(
    () =>
      queues.onFinishedElsewhere(() => {
        if (closedRef.current) return;
        close();
        toast.info("This attempt was finished in another tab", { description: "Opening its review." });
      }),
    [queues, close],
  );

  // Says so when another tab's drawing wins, and again if this tab's turns out to hold edits; once each,
  // not each time the page is shown. Told by the queues for as long as they live, not by an effect:
  // effects don't run while Next keeps the page hidden, and the conflict may be found then (by a save
  // still being sent or retried when the user went elsewhere in the app).
  const toastedConflictRef = useRef<SceneConflict>("none");
  const conflictToastsRef = useRef(false);
  useEffect(() => {
    if (conflictToastsRef.current) return;
    conflictToastsRef.current = true;
    const title = question.title;
    queues.onSceneConflict(() => {
      const conflict = queues.sceneConflict;
      const told = toastedConflictRef.current;
      if (closedRef.current || conflict === "none" || conflict === told) return;
      // Nothing lost: the banner says it, once the page is shown again.
      if (conflict === "unchanged" && (told !== "none" || !shownRef.current)) return;
      toastedConflictRef.current = conflict;
      toast.warning("The drawing was changed in another tab", {
        description:
          conflict === "unchanged"
            ? "Changes to it here are no longer saved. Reload to continue with the latest version."
            : shownRef.current
              ? "Your changes to it here aren't saved. Copy them to a new attempt, or reload to continue with the latest version."
              : `Your last changes to the drawing in “${title}” aren't saved. Go back to that attempt to copy them to a new one.`,
      });
    });
  }, [queues, question.title]);

  /** Copies this tab's conflicted drawing, with the notes, to a new attempt, and opens it. */
  const copyToNewAttempt = useCallback(async (): Promise<boolean> => {
    // An edit made while the refused save was on its way still waits in the queue: it belongs in the copy.
    await queues.scene.flush().catch(() => {});
    const drawing = queues.conflictDrawing();
    if (!drawing) return false;
    let copyId: string | null = null;
    try {
      const copy = await createAttemptRequest(slug);
      copyId = copy.id;
      await saveSceneRequest(slug, copy.id, drawing, { baseSceneSavedAt: null, tabId: queues.sceneOrigin().tabId });
      await patchAttemptRequest(slug, copy.id, {
        notes: fieldsRef.current.notes,
        revealedClarifications: fieldsRef.current.revealedClarifications,
        elapsedSeconds: storableSeconds(stopwatch.elapsedSeconds()),
      });
      queues.discardConflict();
      toast.success("Your version is now a new attempt", {
        description: "The attempt you came from keeps the drawing from the other tab.",
      });
      router.push(attemptHref(slug, copy.id));
      return true;
    } catch (err) {
      // No half-made attempt left behind for each try (best effort); this tab's drawing stays as it is.
      if (copyId) deleteAttemptRequest(slug, copyId).catch(() => {});
      toast.error("Couldn't copy your version", { description: (err as Error).message });
      return false;
    }
  }, [queues, slug, stopwatch, router]);

  const reloadDiscarding = useCallback(() => {
    queues.discardConflict();
    window.location.reload();
  }, [queues]);

  // Coming back to this tab, or to this page by Back or a link: has the attempt changed meanwhile (a
  // newer drawing from another tab, finished elsewhere)? Not on the first showing: it was just loaded.
  const shownBeforeRef = useRef(false);
  useEffect(() => {
    if (closedRef.current) return;
    const check = () => {
      if (closedRef.current) return;
      queues.checkForChanges().catch(() => {
        // Server unreachable: the next save finds out.
      });
    };
    if (shownBeforeRef.current) check();
    shownBeforeRef.current = true;
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [queues]);

  // A finished attempt only leads to its review. This also runs when Back (or a link) brings this page
  // back from Activity without asking the server, which would otherwise have redirected.
  useEffect(() => {
    if (finished) router.replace(reviewHref(slug, attemptId));
  }, [finished, router, slug, attemptId]);

  // A save the server rejected won't be retried: say why, once per reason until a save succeeds. Not
  // again each time the page is shown, nor for the same refusal of a later save (leaving the page
  // saves too); the status keeps saying "Not saved" meanwhile.
  const toastedRef = useRef<string | null>(null);
  useEffect(() => {
    const error = save.error;
    if (!error) toastedRef.current = null;
    if (!error || error.retrying || toastedRef.current === error.message) return;
    toastedRef.current = error.message;
    toast.error("Couldn't save your last change", { description: error.message });
  }, [save.error]);

  const toggleSidePanel = useCallback(() => {
    const panel = sidePanelRef.current;
    if (!panel) return;
    if (panel.isCollapsed()) panel.expand();
    else panel.collapse();
  }, [sidePanelRef]);

  // The panel opens as it was left (the server renders it shown); its changes are remembered from then on.
  const sideRestoredRef = useRef(false);
  useLayoutEffect(() => {
    if (sideRestoredRef.current) return;
    sideRestoredRef.current = true;
    if (readSideCollapsed()) sidePanelRef.current?.collapse();
  }, [sidePanelRef]);

  // The interview. Each turn first saves the work, so the interviewer reads the latest notes and drawing.
  const evaluator = useEvaluatorStatus();
  const interviewerReady = evaluator.check.state === "checked" && evaluator.check.status.available;
  // This tab's last check-in (asked for, whether or not the interviewer spoke), the work as the
  // interviewer last read it (any turn reads it), and check-ins failed in a row.
  const checkInsRef = useRef({ lastAt: null as number | null, lastSignature: null as string | null, failed: 0 });
  const workNow = useCallback(() => workSignature(fieldsRef.current.notes, elementsRef.current), []);
  const conversation = useConversation(slug, attemptId, "interview", initialConversation, {
    beforeTurn: async () => {
      if (closedRef.current) return;
      checkInsRef.current.lastSignature = workNow();
      await Promise.race([saveNow(), new Promise((resolve) => window.setTimeout(resolve, SAVE_BEFORE_TURN_MS))]);
    },
    onTurnEnd: (turn, ok) => {
      const memory = checkInsRef.current;
      if (ok) memory.failed = 0;
      else if (turn === "checkin") memory.failed += 1;
    },
  });
  const messages = conversation.state.messages;

  // The check-in setting may change on the Settings page while Next keeps this page hidden: it is read
  // again each time the page is shown (not the first time: the page just loaded it).
  const [checkInFrequency, setCheckInFrequency] = useState(checkIns);
  const [checkInsProp, setCheckInsProp] = useState(checkIns);
  if (checkIns !== checkInsProp) {
    setCheckInsProp(checkIns);
    setCheckInFrequency(checkIns);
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
        if (!controller.signal.aborted) setCheckInFrequency(settings.checkIns);
      },
      () => {
        // Server unreachable: keep the frequency known so far.
      },
    );
    return () => controller.abort();
  }, []);

  // A clarifying question asked in the conversation (here or in another tab) counts as revealed, as in v1.
  useEffect(() => {
    if (closedRef.current) return;
    const current = fieldsRef.current.revealedClarifications;
    const added = clarificationsAsked(messages).filter((index) => !current.includes(index));
    if (added.length) changeRevealed([...current, ...added]);
  }, [messages, changeRevealed]);

  // Check-ins: every 30 s, the policy decides whether the interviewer takes a look. Not on a finished
  // attempt or a drawing changed in another tab; not while the page is hidden (the effect is cleaned up).
  // Only when the work changed since the interviewer last read it (a reply reads it too), or, before
  // that, since the attempt was opened here.
  const composingRef = useRef(false);
  const latestRef = useRef({ conversation, interviewerReady });
  useLayoutEffect(() => {
    latestRef.current = { conversation, interviewerReady };
  });
  const openedAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (openedAtRef.current === null) {
      openedAtRef.current = Date.now();
      checkInsRef.current.lastSignature = workNow();
    }
    const frequency = checkInFrequency;
    if (frequency === "off") return;
    const openedAt = openedAtRef.current;
    const timer = window.setInterval(() => {
      if (closedRef.current || queues.sceneConflict !== "none") return;
      const { conversation: current, interviewerReady: available } = latestRef.current;
      const memory = checkInsRef.current;
      const now = Date.now();
      const signature = workNow();
      const go = shouldCheckIn({
        now,
        frequency,
        openedAt,
        lastInterviewerAt: lastInterviewerAt(current.state.messages),
        lastCheckInAt: memory.lastAt,
        signature,
        lastCheckInSignature: memory.lastSignature,
        pending: current.state.pending !== null || current.busy,
        paused: stopwatch.isPausedBy("user"),
        visible: document.visibilityState === "visible",
        composing: composingRef.current,
        available,
        failedCheckIns: memory.failed,
      });
      if (!go) return;
      memory.lastAt = now;
      memory.lastSignature = signature;
      void current.checkIn();
    }, CHECK_IN_TICK_MS);
    return () => window.clearInterval(timer);
  }, [checkInFrequency, queues, stopwatch, workNow]);

  // An interviewer message out of view (panel hidden, conversation scrolled up, tab in the background)
  // raises a toast and a dot on the panel's toggle until it is seen.
  const interviewRef = useRef<InterviewPanelHandle>(null);
  const sideCollapsedRef = useRef(false);
  const interviewInView = useCallback(
    () =>
      !sideCollapsedRef.current &&
      document.visibilityState === "visible" &&
      (interviewRef.current?.isAtBottom() ?? true),
    [],
  );
  const showInterviewMessage = useCallback(
    (id: string) => {
      const panel = sidePanelRef.current;
      if (panel?.isCollapsed()) panel.expand();
      // Once the panel has its size back.
      window.requestAnimationFrame(() => {
        interviewRef.current?.showMessage(id);
        interviewRef.current?.focusComposer();
      });
    },
    [sidePanelRef],
  );
  const notices = useInterviewerNotices({
    key: attemptId,
    messages,
    inView: interviewInView,
    onOpen: showInterviewMessage,
    enabled: !finished,
  });

  // Hiding the palette while its search (or a component) has focus would drop the focus to the page:
  // it moves to the strip that brings the palette back, and from there to the search when it does.
  // Focus elsewhere (the canvas, the notes, the header button) stays where it is.
  const paletteRef = useRef<HTMLElement>(null);
  const paletteSearchRef = useRef<HTMLInputElement>(null);
  const paletteStripRef = useRef<HTMLButtonElement>(null);
  const paletteFocusRef = useRef<"strip" | "search" | null>(null);
  const togglePalette = useCallback(() => {
    const active = document.activeElement;
    const from = paletteHidden ? paletteStripRef.current : paletteRef.current;
    paletteFocusRef.current = active && from?.contains(active) ? (paletteHidden ? "search" : "strip") : null;
    setPaletteHidden(!paletteHidden);
  }, [paletteHidden, setPaletteHidden]);
  useLayoutEffect(() => {
    const target = paletteFocusRef.current;
    paletteFocusRef.current = null;
    if (target === "strip") paletteStripRef.current?.focus();
    else if (target === "search") paletteSearchRef.current?.focus();
  }, [paletteHidden]);

  // Ctrl/Cmd+S saves now, wherever the focus is (also inside Excalidraw, which would save a file);
  // Ctrl/Cmd+\ hides or shows the problem and notes, Ctrl/Cmd+Shift+\ the palette.
  useEffect(() => {
    let timeout: number | undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      const toggle = isToggleSideKey(event) ? toggleSidePanel : isTogglePaletteKey(event) ? togglePalette : null;
      if (toggle) {
        event.preventDefault();
        event.stopPropagation();
        toggle();
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      event.stopPropagation();
      if (queues.sceneConflict !== "none") {
        toast.warning("The drawing was changed in another tab", { description: "Reload to continue." });
        return;
      }
      saveNow().then(
        () => {
          setConfirmed(true);
          window.clearTimeout(timeout);
          timeout = window.setTimeout(() => setConfirmed(false), 1500);
        },
        (err: unknown) => toast.error("Couldn't save", { description: (err as Error).message }),
      );
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.clearTimeout(timeout);
    };
  }, [saveNow, toggleSidePanel, togglePalette, queues]);

  /** Nothing drawn and no notes written (such an attempt doesn't make the question solved). */
  function isEmpty(): boolean {
    const noNotes = Object.values(fieldsRef.current.notes).every((text) => !text.trim());
    const drawn = canvas ? canvas.api.getSceneElements().length : ((shownDraft?.scene ?? scene)?.elements.length ?? 0);
    return noNotes && drawn === 0;
  }

  async function finish(): Promise<boolean> {
    if (queues.sceneConflict !== "none") {
      toast.error("Reload before finishing", { description: "The drawing was changed in another tab." });
      return false;
    }
    const wasPaused = stopwatch.isPausedBy("user");
    stopwatch.pause("user");
    try {
      await saveNow();
      await finishAttemptRequest(slug, attemptId, storableSeconds(stopwatch.elapsedSeconds()));
      // Replaces this history entry with the review (see the effect above), so Back skips the
      // finished workspace.
      close();
      return true;
    } catch (err) {
      if (!wasPaused) stopwatch.resume("user");
      if (err instanceof SaveRejectedError) {
        // Finishing now would leave that change out of the attempt for good.
        toast.error("Couldn't finish: your last change wasn't saved", {
          description: `${err.message.replace(/\.$/, "")}. Change it so it can be saved, then finish again.`,
        });
      } else {
        toast.error("Couldn't finish the attempt", { description: (err as Error).message });
      }
      return false;
    }
  }

  const sideToggleLabel = sideCollapsed ? "Show interview and notes" : "Hide interview and notes";
  const paletteToggleLabel = paletteHidden ? "Show components" : "Hide components";

  return (
    <div className="relative flex h-svh min-w-0 flex-col overflow-hidden">
      {finished && (
        <div
          role="status"
          className="absolute inset-0 z-50 grid place-items-center bg-background/80 text-sm text-muted-foreground backdrop-blur-[2px]"
        >
          <p className="flex items-center gap-2">
            <LoaderCircleIcon aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
            This attempt is finished. Opening the review…
          </p>
        </div>
      )}
      <header inert={finished} className="flex h-12 shrink-0 items-center gap-2 border-b px-2">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={notices.unseen ? `${sideToggleLabel} (new message from the interviewer)` : sideToggleLabel}
                aria-keyshortcuts="Control+\ Meta+\"
                aria-expanded={!sideCollapsed}
                onClick={toggleSidePanel}
                className="relative"
              />
            }
          >
            {sideCollapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
            {notices.unseen && (
              <span
                aria-hidden
                className="absolute top-1 right-1 size-2 rounded-full bg-sky-500 ring-2 ring-background dark:bg-sky-400"
              />
            )}
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {sideToggleLabel} (Ctrl/⌘ \){notices.unseen && " · new message from the interviewer"}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={paletteToggleLabel}
                aria-keyshortcuts="Control+Shift+\ Meta+Shift+\"
                aria-expanded={!paletteHidden}
                onClick={togglePalette}
              />
            }
          >
            {paletteHidden ? <PanelRightOpenIcon /> : <PanelRightCloseIcon />}
          </TooltipTrigger>
          <TooltipContent side="bottom">{paletteToggleLabel} (Ctrl/⌘ Shift \)</TooltipContent>
        </Tooltip>
        <div className="ml-1 flex min-w-0 items-center gap-3">
          <h1 className="truncate text-sm font-semibold tracking-tight">
            <Link href={questionHref(slug)} className="underline-offset-4 hover:underline">
              {question.title}
            </Link>
          </h1>
          <DifficultyBadge difficulty={question.difficulty} className="shrink-0" />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {conflicted && (
            <SceneConflictNotice
              hasChanges={sceneConflict === "unsaved-changes"}
              onCopy={copyToNewAttempt}
              onReload={reloadDiscarding}
            />
          )}
          {/* While conflicted the notes still save: their status shows unless it is just "Saved". */}
          {(!conflicted || save.state !== "idle") && (
            <SaveStatus state={save.state} error={save.error} confirmed={confirmed} />
          )}
          <div aria-hidden className="h-4 w-px bg-border" />
          <Timer stopwatch={stopwatch} timeLimitMinutes={question.timeLimitMinutes} />
          <FinishDialog onFinish={finish} isEmpty={isEmpty} />
        </div>
      </header>

      <ResizablePanelGroup inert={finished} orientation="horizontal" className="min-h-0 flex-1">
        <ResizablePanel
          id={`${panelIds}side`}
          panelRef={sidePanelRef}
          defaultSize={SIDE_PANEL_WIDTH}
          minSize={SIDE_PANEL_MIN_WIDTH}
          maxSize="50%"
          collapsible
          collapsedSize={0}
          onResize={(size) => {
            const collapsed = size.inPixels === 0;
            const wasCollapsed = sideCollapsedRef.current;
            sideCollapsedRef.current = collapsed;
            setSideCollapsed(collapsed);
            if (sideRestoredRef.current) writeSideCollapsed(collapsed);
            // Shown again with a message waiting: bring it into view.
            if (wasCollapsed && !collapsed && notices.unseen) {
              const id = notices.unseen;
              window.requestAnimationFrame(() => interviewRef.current?.showMessage(id));
              notices.markSeen();
            }
          }}
        >
          <ResizablePanelGroup orientation="vertical">
            {/* The conversation is the main thing to do here, so it gets most of the height. */}
            <ResizablePanel id={`${panelIds}interview`} defaultSize="62%" minSize={180}>
              <InterviewPanel
                ref={interviewRef}
                problem={question.problem}
                clarifications={question.clarifyingQuestions}
                conversation={conversation}
                available={!evaluator.unavailable}
                onDraftChange={(hasText) => {
                  composingRef.current = hasText;
                }}
                onAtBottomChange={(atBottom) => {
                  if (atBottom && interviewInView()) notices.markSeen();
                }}
              />
            </ResizablePanel>
            <ResizableHandle />
            <ResizablePanel id={`${panelIds}notes`} minSize={160}>
              <NotesPanel notes={notes} onChange={changeNote} />
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel id={`${panelIds}canvas`} minSize="40%">
          <div className="flex h-full">
            <div className="relative min-w-0 flex-1">
              <Canvas
                scene={shownDraft?.scene ?? scene}
                readOnly={conflicted}
                onSceneChange={onSceneChange}
                onReady={setCanvas}
              />
            </div>
            {/* Read-only drawing: nothing to add to. Kept while hidden, with its search. */}
            <Palette
              ref={paletteRef}
              searchRef={paletteSearchRef}
              components={components}
              canvas={conflicted ? null : canvas}
              hidden={paletteHidden}
            />
            {paletteHidden && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      ref={paletteStripRef}
                      type="button"
                      aria-label="Show components"
                      aria-keyshortcuts="Control+Shift+\ Meta+Shift+\"
                      onClick={togglePalette}
                      className="flex w-8 shrink-0 flex-col items-center gap-2 border-l bg-background pt-3 text-[11px] font-medium tracking-wide text-muted-foreground uppercase outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
                    />
                  }
                >
                  <PanelRightOpenIcon aria-hidden className="size-4" />
                  <span aria-hidden className="[writing-mode:vertical-rl]">
                    Components
                  </span>
                </TooltipTrigger>
                <TooltipContent side="left">Show components (Ctrl/⌘ Shift \)</TooltipContent>
              </Tooltip>
            )}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

/** Same frame as the workspace while it loads, so nothing jumps. */
export function WorkspaceSkeleton() {
  return (
    <div aria-busy aria-label="Loading workspace" className="flex h-svh flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b px-3">
        <Skeleton className="h-4 w-56" />
        <Skeleton className="ml-auto h-6 w-64" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex w-[300px] shrink-0 flex-col gap-3 border-r p-4">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
        <div className="min-w-0 flex-1" />
        <div className="w-44 shrink-0 border-l" />
      </div>
    </div>
  );
}
