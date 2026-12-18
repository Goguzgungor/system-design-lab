"use client";

import { LoaderCircleIcon, PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePanelRef } from "react-resizable-panels";
import { toast } from "sonner";
import { DifficultyBadge } from "@/components/questions/difficulty-badge";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { finishAttemptRequest } from "@/lib/api/attempts-client";
import { MAX_ELAPSED_SECONDS, type NoteSection, type StoredScene } from "@/lib/attempts/types";
import type { Difficulty } from "@/lib/content/constants";
import type { QA } from "@/lib/content/parse";
import { questionHref, reviewHref } from "@/lib/routes";
import type { AttemptFields } from "@/lib/workspace/attempt-patch";
import { SaveRejectedError } from "@/lib/workspace/save-queue";
import type { ServerSavedAt, UnsavedDraft } from "@/lib/workspace/unsaved-draft";
import { Canvas, type CanvasHandle } from "./canvas";
import { FinishDialog, SaveStatus } from "./header-controls";
import { NotesPanel } from "./notes-panel";
import { Palette, type PaletteComponent } from "./palette";
import { ProblemPanel } from "./problem-panel";
import { attemptJson, createSaveQueues, useSaveState } from "./save-queues";
import { Timer, useStopwatch } from "./timer";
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
  /** When the server last stored the attempt and the drawing: an unsaved draft older than that is out of date. */
  savedAt: ServerSavedAt;
}

/** The timer's progress is saved at least this often while it runs. */
const ELAPSED_SAVE_INTERVAL_MS = 15_000;

/** The API stores at most a day; the timer itself may run on past that. */
const storableSeconds = (seconds: number) => Math.min(seconds, MAX_ELAPSED_SECONDS);

/**
 * The practice workspace: problem and clarifying questions, notes, the Excalidraw canvas with the
 * component palette, a timer, and autosave. Nothing typed or drawn is lost on refresh or close: changes
 * save about a second after they happen, and whatever is unsaved when the page is unloaded or the tab is
 * hidden is also sent with `navigator.sendBeacon` / a keepalive request, and kept as a draft in the tab
 * (a reload can render before that request lands; the reloaded page applies the draft).
 *
 * With Cache Components, Next keeps a page you navigate away from mounted but hidden (React Activity):
 * effects clean up on hide and run again when you come back, so everything below is written to survive
 * hide/show cycles (see also `Canvas`).
 */
export function Workspace({
  question,
  attempt,
  scene,
  components,
}: {
  question: WorkspaceQuestion;
  attempt: WorkspaceAttempt;
  scene: StoredScene | null;
  components: PaletteComponent[];
}) {
  const { slug } = question;
  const attemptId = attempt.id;
  const router = useRouter();
  const stopwatch = useStopwatch(attempt.elapsedSeconds);
  const [canvas, setCanvas] = useState<CanvasHandle | null>(null);
  const [notes, setNotes] = useState(attempt.notes);
  const [revealed, setRevealed] = useState(attempt.revealedClarifications);
  const [sideCollapsed, setSideCollapsed] = useState(false);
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
      // Once everything is stored, a draft written when the tab was hidden is out of date. This also
      // runs for a save that completes after the page was hidden or unmounted.
      { onSettled: () => draftStore.clear() },
    ),
  );
  const save = useSaveState(queues);
  // Mirrors `finished` for handlers and cleanups, which must stop saving at once.
  const closedRef = useRef(false);

  const [shownDraft, setShownDraft] = useState<UnsavedDraft | null>(null);
  if (draft && draft !== shownDraft) {
    setShownDraft(draft);
    const patch = draft.attempt;
    if (patch?.notes) setNotes((current) => ({ ...current, ...patch.notes }));
    if (patch?.revealedClarifications) setRevealed(patch.revealedClarifications);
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

  const onSceneChange = useCallback(
    (next: StoredScene) => {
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

  function changeRevealed(next: number[]) {
    fieldsRef.current = { ...fieldsRef.current, revealedClarifications: next };
    setRevealed(next);
    pushAttempt();
  }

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
    if (draft.scene) queues.scene.push(draft.scene);
    // The queues hold it now; if the page goes away before it is saved, a new draft is written.
    draftStore.clear();
  }, [draft, draftStore, stopwatch, pushAttempt, queues]);

  const close = useCallback(() => {
    closedRef.current = true;
    stopwatch.pause("user");
    draftStore.clear();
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

  // Unloading the page or hiding the tab hands unsaved changes to the browser as well (the normal save
  // still confirms them if the page lives on), and keeps them as this tab's draft. beforeunload comes
  // first on a reload, before the browser asks the server for the new page; pagehide only fires once
  // that page arrives. Leaving the workspace inside the app saves normally (the page is kept, hidden).
  useEffect(() => {
    const flushOnHide = () => {
      if (closedRef.current) return;
      pushAttempt();
      // The small notes patch first: both kinds of request share the browser's 64 KiB allowance.
      queues.attempt.flushWithBeacon();
      queues.scene.flushWithBeacon();
      draftStore.save(queues.unsaved());
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushOnHide();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      flushOnHide();
      if (queues.scene.state === "error" || queues.attempt.state === "error") event.preventDefault();
    };
    window.addEventListener("pagehide", flushOnHide);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("pagehide", flushOnHide);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (!closedRef.current) {
        pushAttempt();
        Promise.all([queues.scene.flush(), queues.attempt.flush()]).catch(() => {});
      }
    };
  }, [pushAttempt, queues, draftStore]);

  // Ctrl/Cmd+S saves now, wherever the focus is (also inside Excalidraw, which would save a file).
  useEffect(() => {
    let timeout: number | undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      event.stopPropagation();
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
  }, [saveNow]);

  async function finish(): Promise<boolean> {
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

  function toggleSidePanel() {
    const panel = sidePanelRef.current;
    if (!panel) return;
    if (panel.isCollapsed()) panel.expand();
    else panel.collapse();
  }

  const sideToggleLabel = sideCollapsed ? "Show problem and notes" : "Hide problem and notes";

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
                aria-label={sideToggleLabel}
                aria-expanded={!sideCollapsed}
                onClick={toggleSidePanel}
              />
            }
          >
            {sideCollapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
          </TooltipTrigger>
          <TooltipContent side="bottom">{sideToggleLabel}</TooltipContent>
        </Tooltip>
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-sm font-semibold tracking-tight">
            <Link href={questionHref(slug)} className="underline-offset-4 hover:underline">
              {question.title}
            </Link>
          </h1>
          <DifficultyBadge difficulty={question.difficulty} className="shrink-0" />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <SaveStatus state={save.state} error={save.error} confirmed={confirmed} />
          <div aria-hidden className="h-4 w-px bg-border" />
          <Timer stopwatch={stopwatch} timeLimitMinutes={question.timeLimitMinutes} />
          <FinishDialog onFinish={finish} />
        </div>
      </header>

      <ResizablePanelGroup inert={finished} orientation="horizontal" className="min-h-0 flex-1">
        <ResizablePanel
          id="side"
          panelRef={sidePanelRef}
          defaultSize={360}
          minSize={280}
          maxSize="50%"
          collapsible
          collapsedSize={0}
          onResize={(size) => setSideCollapsed(size.inPixels === 0)}
        >
          <ResizablePanelGroup orientation="vertical">
            <ResizablePanel id="problem" defaultSize="45%" minSize={96}>
              <ProblemPanel
                problem={question.problem}
                clarifications={question.clarifyingQuestions}
                revealed={revealed}
                onRevealedChange={changeRevealed}
              />
            </ResizablePanel>
            <ResizableHandle />
            <ResizablePanel id="notes" minSize={160}>
              <NotesPanel notes={notes} onChange={changeNote} />
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel id="canvas" minSize="40%">
          <div className="flex h-full">
            <div className="relative min-w-0 flex-1">
              <Canvas scene={shownDraft?.scene ?? scene} onSceneChange={onSceneChange} onReady={setCanvas} />
            </div>
            <Palette components={components} canvas={canvas} />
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
        <div className="flex w-[360px] shrink-0 flex-col gap-3 border-r p-4">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
        <div className="min-w-0 flex-1" />
        <div className="w-52 shrink-0 border-l" />
      </div>
    </div>
  );
}
