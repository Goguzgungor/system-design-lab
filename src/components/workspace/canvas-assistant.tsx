"use client";

import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawProps } from "@excalidraw/excalidraw/types";
import { CircleHelpIcon, EraserIcon, LayoutGridIcon, LoaderCircleIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { findGapsRequest } from "@/lib/api/gaps-client";
import { graphElements } from "@/lib/canvas/extract";
import { bindMarkerArrows, markerAnchors, placeMarkers, removeMarkers } from "@/lib/canvas/markers";
import { tidyScene } from "@/lib/canvas/tidy";
import { gapsErrorMessage } from "@/lib/interview/gaps-view";
import type { CanvasHandle } from "./canvas";

/** Room Excalidraw's own UI takes at the top (toolbar) and bottom (zoom and undo) of the canvas. */
const UI_INSET = { top: 64, bottom: 56, left: 0, right: 0 };
/** Share of the room the drawing fills when the view is fitted to it. */
const FIT_SHARE = 0.9;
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

/** Excalidraw's own zoom limits. */
const MIN_ZOOM = 0.1;

/**
 * Fits the view to the elements with these ids, zoomed out only as far as they need and never in past
 * `maxZoom` (100% at most).
 */
function fitView({ api, lib }: CanvasHandle, ids: ReadonlySet<string>, maxZoom = 1): void {
  const shown = api.getSceneElements().filter((e) => ids.has(e.id));
  if (!shown.length) return;
  // Excalidraw rounds a fitted zoom down to a 10% step (30% where 38% fits): the zoom is worked out here
  // and given to it as both its least and its most.
  const [x1, y1, x2, y2] = lib.getCommonBounds(shown);
  const { width, height } = api.getAppState();
  const room = { width: width - UI_INSET.left - UI_INSET.right, height: height - UI_INSET.top - UI_INSET.bottom };
  const fits = Math.min(room.width / Math.max(1, x2 - x1), room.height / Math.max(1, y2 - y1)) * FIT_SHARE;
  const zoom = Math.max(MIN_ZOOM, Math.min(1, maxZoom, fits));
  api.scrollToContent(shown, {
    fitToViewport: true,
    viewportZoomFactor: FIT_SHARE,
    minZoom: zoom,
    maxZoom: zoom,
    canvasOffsets: UI_INSET,
    animate: !reducedMotion(),
  });
}

/** Whether every one of `elements` shows in the current view (below the toolbar, above the footer). */
function inView({ api }: CanvasHandle, elements: readonly ExcalidrawElement[]): boolean {
  const { scrollX, scrollY, zoom, width, height } = api.getAppState();
  const left = -scrollX;
  const top = -scrollY + UI_INSET.top / zoom.value;
  const right = -scrollX + width / zoom.value;
  const bottom = -scrollY + (height - UI_INSET.bottom) / zoom.value;
  return elements.every((e) => e.x >= left && e.y >= top && e.x + e.width <= right && e.y + e.height <= bottom);
}

/**
 * The canvas assistant: "Tidy up" and "Find gaps" in Excalidraw's top-right corner, and "Clear ? notes"
 * while the drawing has some. Returns the `renderTopRightUI` for the canvas, or undefined (nothing shown)
 * while the canvas is read-only or the attempt is finished.
 *
 * - Tidy up lays the diagram out (see tidyScene) as one undoable step and fits the view to the laid-out
 *   diagram and its notes (what it moved below them stays out of the way).
 * - Find gaps saves, asks the interviewer what the design is missing, and replaces the "?" notes on the
 *   canvas with the new ones, as one undoable step (see markers.ts). Its failures read in the candidate's
 *   terms (see gapsErrorMessage); the technical reason shows on the Settings page.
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
    fitView(canvas, new Set(tidied.focus));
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
      const shown = api.getSceneElements();
      const added = shown.filter((e) => e.customData?.sdlMarker === true && e.type === "rectangle");
      // Out of sight, the notes would go unnoticed: zoom out as far as needed (never in) to show them with
      // the diagram they are about.
      if (!inView(canvas, added)) {
        const { nodes, edges } = graphElements(shown);
        const ids = new Set([...nodes.map((n) => n.elementId), ...edges.map((e) => e.arrowId), ...added.map((e) => e.id)]);
        fitView(canvas, ids, api.getAppState().zoom.value);
      }
      toast.success(found.length === 1 ? "Added 1 ? note" : `Added ${found.length} ? notes`, {
        description: "Questions to think about. Move or delete them as you like.",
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
