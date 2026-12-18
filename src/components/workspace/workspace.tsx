"use client";

import { PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react";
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
import type { NoteSection, StoredScene } from "@/lib/attempts/types";
import type { Difficulty } from "@/lib/content/constants";
import type { QA } from "@/lib/content/parse";
import { questionHref, reviewHref } from "@/lib/routes";
import { Canvas, type CanvasHandle } from "./canvas";
import { FinishDialog, SaveStatus } from "./header-controls";
import { NotesPanel } from "./notes-panel";
import { Palette, type PaletteComponent } from "./palette";
import { ProblemPanel } from "./problem-panel";
import { type AttemptState, attemptJson, createSaveQueues, useSaveState } from "./save-queues";
import { Timer, useStopwatch } from "./timer";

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
}

/** The timer's progress is saved at least this often while it runs. */
const ELAPSED_SAVE_INTERVAL_MS = 15_000;

/**
 * The practice workspace: problem and clarifying questions, notes, the Excalidraw canvas with the
 * component palette, a timer, and autosave. Nothing typed or drawn is lost on refresh or close: changes
 * save about a second after they happen, and whatever is unsaved when the tab is hidden or closed is
 * sent with `navigator.sendBeacon` / a keepalive request.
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
  const sidePanelRef = usePanelRef();

  const [queues] = useState(() => createSaveQueues(slug, attemptId));
  const saveState = useSaveState(queues);
  // Once finished (here or in another tab) nothing more is saved.
  const closedRef = useRef(false);

  // The latest notes and clarifications, for saves that happen outside rendering.
  const fieldsRef = useRef({ notes: attempt.notes, revealedClarifications: attempt.revealedClarifications });
  const [initialJson] = useState(() => attemptJson(attempt));
  const lastPushedRef = useRef<string | null>(null);

  const pushAttempt = useCallback(() => {
    if (closedRef.current) return;
    const state: AttemptState = { ...fieldsRef.current, elapsedSeconds: stopwatch.elapsedSeconds() };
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

  useEffect(
    () =>
      queues.onFinishedElsewhere(() => {
        if (closedRef.current) return;
        closedRef.current = true;
        toast.info("This attempt was finished in another tab", { description: "Opening its review." });
        router.replace(reviewHref(slug, attemptId));
      }),
    [queues, router, slug, attemptId],
  );

  // Hiding or closing the tab hands unsaved changes to the browser; leaving the workspace inside the
  // app saves them normally (the page lives on).
  useEffect(() => {
    const flushOnHide = () => {
      if (closedRef.current) return;
      pushAttempt();
      queues.scene.flushWithBeacon();
      queues.attempt.flushWithBeacon();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushOnHide();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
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
  }, [pushAttempt, queues]);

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
      await finishAttemptRequest(slug, attemptId, stopwatch.elapsedSeconds());
      closedRef.current = true;
      router.push(reviewHref(slug, attemptId));
      return true;
    } catch (err) {
      if (!wasPaused) stopwatch.resume("user");
      toast.error("Couldn't finish the attempt", { description: (err as Error).message });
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
    <div data-app-sidebar="rail" className="flex h-svh min-w-0 flex-col overflow-hidden">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-2">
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
          <SaveStatus state={saveState} confirmed={confirmed} />
          <div aria-hidden className="h-4 w-px bg-border" />
          <Timer stopwatch={stopwatch} timeLimitMinutes={question.timeLimitMinutes} />
          <FinishDialog onFinish={finish} />
        </div>
      </header>

      <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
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
              <Canvas scene={scene} onSceneChange={onSceneChange} onReady={setCanvas} />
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
    <div data-app-sidebar="rail" aria-busy aria-label="Loading workspace" className="flex h-svh flex-col">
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
