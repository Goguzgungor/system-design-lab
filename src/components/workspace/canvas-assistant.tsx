"use client";

import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawProps, NormalizedZoomValue } from "@excalidraw/excalidraw/types";
import { CircleHelpIcon, EraserIcon, LayoutGridIcon, LoaderCircleIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { findGapsRequest } from "@/lib/api/gaps-client";
import type { Bounds } from "@/lib/canvas/geometry";
import { bindMarkerArrows, markerAnchors, placeMarkers, removeMarkers } from "@/lib/canvas/markers";
import { tidyScene } from "@/lib/canvas/tidy";
import { nextNoteIndex, noteView, tidyView, type View, type Viewport } from "@/lib/canvas/view";
import { gapsErrorMessage } from "@/lib/interview/gaps-view";
import type { CanvasHandle } from "./canvas";

/** Room Excalidraw's own UI takes at the top (toolbar) and bottom (zoom and undo) of the canvas. */
const UI_INSET = { top: 64, bottom: 56, left: 0, right: 0 };
/** How long the view takes to move to a result. */
const MOVE_MS = 280;
/** How long the Find gaps toast stays, so "Next note" can be reached. */
const NOTES_TOAST_MS = 15_000;
/**
 * How the buttons fit the corner Excalidraw's toolbar (550px, in the middle of the top edge) leaves them,
 * by canvas width (px): with their labels from LABELS_FROM (the widest bar, "Looking for gaps…", is 233px),
 * as a row of icons from ICONS_FROM (three are 116px), else as a column of icons down the right edge.
 */
const LABELS_FROM = 1120;
const ICONS_FROM = 880;
type BarLayout = "labels" | "icons" | "column";
const barLayout = (canvasWidth: number): BarLayout =>
  canvasWidth >= LABELS_FROM ? "labels" : canvasWidth >= ICONS_FROM ? "icons" : "column";

type Scene = readonly ExcalidrawElement[];

/** Whether the scene has a "?" note (its box carries the flag); cheap, it runs on every canvas change. */
const showsMarkers = (elements: readonly ExcalidrawElement[]) =>
  elements.some((e) => !e.isDeleted && e.customData?.sdlMarker === true);

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The canvas and the room Excalidraw's UI leaves on it, for view.ts. */
function viewportOf({ api }: CanvasHandle): Viewport {
  const { width, height } = api.getAppState();
  return { width, height, inset: UI_INSET };
}

/** The bounds of the scene's live elements with these ids, or null when there are none. */
function boundsOf({ api, lib }: CanvasHandle, ids: ReadonlySet<string>): Bounds | null {
  const shown = api.getSceneElements().filter((e) => ids.has(e.id));
  if (!shown.length) return null;
  const [minX, minY, maxX, maxY] = lib.getCommonBounds(shown);
  return { minX, minY, maxX, maxY };
}

/**
 * Moves the view to `to`, briefly animated (the point in the middle of the room and the zoom glide
 * together) unless motion is reduced. A view change: nothing to undo.
 */
function moveView(canvas: CanvasHandle, to: View): void {
  const { api, lib } = canvas;
  const set = ({ zoom, scrollX, scrollY }: View) =>
    api.updateScene({
      appState: { zoom: { value: zoom as NormalizedZoomValue }, scrollX, scrollY },
      captureUpdate: lib.CaptureUpdateAction.NEVER,
    });
  if (reducedMotion()) {
    set(to);
    return;
  }
  const { inset, width, height } = viewportOf(canvas);
  const middle = { x: (inset.left + width - inset.right) / 2, y: (inset.top + height - inset.bottom) / 2 };
  const now = api.getAppState();
  const from: View = { zoom: now.zoom.value, scrollX: now.scrollX, scrollY: now.scrollY };
  // The scene point in the middle of the room, before and after.
  const at = (v: View) => ({ x: middle.x / v.zoom - v.scrollX, y: middle.y / v.zoom - v.scrollY });
  const [a, b] = [at(from), at(to)];
  const start = performance.now();
  const step = (time: number) => {
    const t = Math.min(1, (time - start) / MOVE_MS);
    const eased = 1 - (1 - t) ** 3;
    const zoom = from.zoom + (to.zoom - from.zoom) * eased;
    const point = { x: a.x + (b.x - a.x) * eased, y: a.y + (b.y - a.y) * eased };
    set(t < 1 ? { zoom, scrollX: middle.x / zoom - point.x, scrollY: middle.y / zoom - point.y } : to);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** The "?" notes' boxes on the canvas, in drawing order (the order Find gaps placed them). */
const noteBoxes = (elements: readonly ExcalidrawElement[]) =>
  elements.filter((e) => !e.isDeleted && e.customData?.sdlMarker === true && e.type === "rectangle");

/**
 * Shows one "?" note at a readable zoom (see noteView), with the shape it is about when both fit. Returns
 * whether the note is still on the canvas.
 */
function showNote(canvas: CanvasHandle, noteId: string): boolean {
  const live = canvas.api.getSceneElements();
  const note = noteBoxes(live).find((e) => e.id === noteId);
  if (!note) return false;
  const anchorId = note.customData?.anchorId;
  const anchor = typeof anchorId === "string" ? boundsOf(canvas, new Set([anchorId])) : null;
  const box = { minX: note.x, minY: note.y, maxX: note.x + note.width, maxY: note.y + note.height };
  moveView(canvas, noteView(box, viewportOf(canvas), canvas.api.getAppState().zoom.value, anchor));
  return true;
}

/**
 * The canvas assistant: "Tidy up" and "Find gaps" in Excalidraw's top-right corner, and "Clear ? notes"
 * while the drawing has some. Returns the `renderTopRightUI` for the canvas, or undefined (nothing shown)
 * while the canvas is read-only or the attempt is finished.
 *
 * - Tidy up lays the diagram out (see tidyScene) as one undoable step and fits the view to the laid-out
 *   diagram and its notes (what it moved below them stays out of the way), never below 50%: a bigger
 *   diagram shows from its top-left corner (see tidyView).
 * - Find gaps saves, asks the interviewer what the design is missing, and replaces the "?" notes on the
 *   canvas with the new ones, as one undoable step (see markers.ts). The view then goes to the first note
 *   at a readable zoom (see noteView), and the toast's "Next note" steps through the rest. Its failures
 *   read in the candidate's terms (see gapsErrorMessage); the technical reason shows on the Settings page.
 */
export function useCanvasAssistant({
  canvas,
  slug,
  attemptId,
  saveNow,
  disabled,
}: {
  canvas: CanvasHandle | null;
  slug: string;
  attemptId: string;
  /** Saves whatever is unsaved; rejects when it can't. */
  saveNow: () => Promise<void>;
  /** Read-only canvas or finished attempt. */
  disabled: boolean;
}): ExcalidrawProps["renderTopRightUI"] {
  const [looking, setLooking] = useState(false);
  const subscribe = useCallback((onChange: () => void) => (canvas ? canvas.api.onChange(onChange) : () => {}), [canvas]);
  const markers = useSyncExternalStore(
    subscribe,
    () => (canvas ? showsMarkers(canvas.api.getSceneElements()) : false),
    () => false,
  );
  // Read when an answer arrives: an attempt finished (or a drawing gone read-only) meanwhile takes no notes.
  const disabledRef = useRef(disabled);
  useEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);

  const tidy = useCallback(() => {
    if (!canvas || disabledRef.current) return;
    const { api, lib } = canvas;
    const scene = api.getSceneElementsIncludingDeleted();
    const tidied = tidyScene(scene);
    if (!tidied) {
      toast.info("Nothing to tidy yet", { description: "Add components and connect them with arrows first." });
      return;
    }
    const next = tidied.elements as Scene;
    if (next.every((el, i) => el === scene[i])) {
      toast.info("Already tidy");
      return;
    }
    api.updateScene({ elements: next, captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY });
    const laidOut = boundsOf(canvas, new Set(tidied.focus));
    if (laidOut) moveView(canvas, tidyView(laidOut, viewportOf(canvas)));
    toast.success("Tidied up — Ctrl/⌘ Z to undo");
  }, [canvas]);

  const clear = useCallback(() => {
    if (!canvas || disabledRef.current) return;
    const { api, lib } = canvas;
    const scene = api.getSceneElementsIncludingDeleted();
    const next = removeMarkers(scene) as Scene;
    if (next !== scene) api.updateScene({ elements: next, captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY });
  }, [canvas]);

  const findGaps = useCallback(async () => {
    if (!canvas || disabledRef.current) return;
    setLooking(true);
    try {
      try {
        // The interviewer reads the stored drawing and notes.
        await saveNow();
      } catch {
        toast.error("Couldn't look for gaps", { description: "Your latest changes couldn't be saved. Try again in a moment." });
        return;
      }
      const { markers: found } = await findGapsRequest(slug, attemptId);
      if (disabledRef.current) return;
      const { api, lib } = canvas;
      const scene = api.getSceneElementsIncludingDeleted();
      const cleared = removeMarkers(scene);
      const skeletons = placeMarkers(found, cleared);
      const next = found.length
        ? bindMarkerArrows(lib.convertToExcalidrawElements(skeletons, { regenerateIds: false }), markerAnchors(skeletons), cleared)
        : cleared;
      // Old notes out and new ones in, as one step.
      if (next !== scene) api.updateScene({ elements: next as Scene, captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY });
      if (!found.length) {
        toast.info("No gaps spotted");
        return;
      }
      // The first note, at a zoom where it reads; "Next note" steps through the others, round and round.
      const added = noteBoxes(api.getSceneElements()).map((e) => e.id);
      let current = added[0];
      if (current) showNote(canvas, current);
      const stepNote = () => {
        const live = noteBoxes(canvas.api.getSceneElements()).map((e) => e.id);
        current = live[nextNoteIndex(live.indexOf(current), live.length)];
        return current !== undefined && showNote(canvas, current);
      };
      const toastId = toast.success(found.length === 1 ? "Added 1 ? note" : `Added ${found.length} ? notes`, {
        description: "Questions to think about. Move or delete them as you like.",
        duration: NOTES_TOAST_MS,
        action:
          added.length > 1
            ? {
                label: "Next note",
                onClick: (event) => {
                  // The toast stays for the next step; it goes once no note is left.
                  event.preventDefault();
                  if (!stepNote()) toast.dismiss(toastId);
                },
              }
            : undefined,
      });
    } catch (err) {
      toast.error("Couldn't look for gaps", { description: gapsErrorMessage(err) });
    } finally {
      setLooking(false);
    }
  }, [canvas, saveNow, slug, attemptId]);

  const render = useCallback<NonNullable<ExcalidrawProps["renderTopRightUI"]>>(
    (isMobile, appState) => (
      <CanvasAssistantBar
        layout={isMobile ? "icons" : barLayout(appState.width)}
        ready={canvas !== null}
        looking={looking}
        markers={markers}
        onTidy={tidy}
        onFindGaps={findGaps}
        onClear={clear}
      />
    ),
    [canvas, looking, markers, tidy, findGaps, clear],
  );
  return disabled ? undefined : render;
}

/** The assistant's buttons (see useCanvasAssistant). */
export function CanvasAssistantBar({
  layout = "labels",
  ready,
  looking,
  markers,
  onTidy,
  onFindGaps,
  onClear,
}: {
  /** Labelled buttons, or (the canvas is narrow) icons only, each still named and with its tooltip. */
  layout?: BarLayout;
  ready: boolean;
  /** Find gaps is running. */
  looking: boolean;
  /** The drawing has "?" notes. */
  markers: boolean;
  onTidy: () => void;
  onFindGaps: () => void;
  onClear: () => void;
}) {
  // Excalidraw takes its shortcuts (Ctrl/⌘ Z) only while focus is inside the canvas: when the focused
  // Clear button goes away, focus moves to Tidy up rather than falling out to the page.
  const tidyRef = useRef<HTMLButtonElement>(null);
  const clear = () => {
    onClear();
    tidyRef.current?.focus();
  };
  const compact = layout !== "labels";
  // Down the right edge, tooltips open to the left, clear of the buttons below.
  const side = layout === "column" ? "left" : "bottom";
  return (
    <div data-slot="canvas-assistant" className={layout === "column" ? "flex flex-col items-end gap-1" : "flex items-center gap-1"}>
      {/* Icon only, and hidden while new notes are on their way (they replace these): the corner is narrow. */}
      {markers && !looking && (
        <AssistantButton
          label="Clear ? notes"
          iconOnly
          hint="Clear ? notes: remove them from the canvas"
          side={side}
          disabled={!ready}
          onClick={clear}
        >
          <EraserIcon aria-hidden />
        </AssistantButton>
      )}
      <AssistantButton
        ref={tidyRef}
        label="Tidy up"
        iconOnly={compact}
        side={side}
        hint="Lay the diagram out left to right (Ctrl/⌘ Z undoes it)"
        disabled={!ready}
        onClick={onTidy}
      >
        <LayoutGridIcon aria-hidden />
      </AssistantButton>
      <AssistantButton
        label={looking ? "Looking for gaps…" : "Find gaps"}
        iconOnly={compact}
        side={side}
        hint="Ask the interviewer what your design is missing so far; each gap becomes a ? note"
        disabled={!ready || looking}
        busy={looking}
        onClick={onFindGaps}
      >
        {looking ? (
          <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
        ) : (
          <CircleHelpIcon aria-hidden />
        )}
      </AssistantButton>
    </div>
  );
}

function AssistantButton({
  ref,
  label,
  iconOnly = false,
  hint,
  disabled,
  busy = false,
  side = "bottom",
  onClick,
  children,
}: {
  ref?: React.Ref<HTMLButtonElement>;
  label: string;
  /** Shows only the icon; the label is still the button's name. */
  iconOnly?: boolean;
  hint: string;
  disabled: boolean;
  busy?: boolean;
  /** Where the tooltip shows. */
  side?: "bottom" | "left";
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            ref={ref}
            variant="outline"
            size={iconOnly ? "icon-lg" : "sm"}
            disabled={disabled}
            // Keeps focus (and with it Excalidraw's shortcuts) on Find gaps while it runs.
            focusableWhenDisabled={busy}
            aria-busy={busy || undefined}
            aria-label={iconOnly ? label : undefined}
            onClick={onClick}
            className={iconOnly ? "rounded-lg shadow-xs" : "h-9 rounded-lg px-3 shadow-xs"}
          />
        }
      >
        {children}
        {!iconOnly && label}
      </TooltipTrigger>
      <TooltipContent side={side}>{hint}</TooltipContent>
    </Tooltip>
  );
}
