"use client";

import "@excalidraw/excalidraw/index.css";
import type {
  AppState,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  ExcalidrawProps,
  NormalizedZoomValue,
} from "@excalidraw/excalidraw/types";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ListIcon,
  MinusIcon,
  MoveUpRightIcon,
  PlusIcon,
  ScanIcon,
  ScanTextIcon,
  type LucideIcon,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { MIN_LABEL_PX, type Size } from "@/components/diagram/fit";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useResolvedTheme } from "@/hooks/use-theme";
import { loadExcalidraw, type ExcalidrawModule } from "@/lib/canvas/load-excalidraw";
import { viewportCenter } from "@/lib/workspace/scene";
import {
  fitView,
  keepCenter,
  sameView,
  type Bounds,
  type OpenedView,
  type View,
  type ViewMode,
  VIEW_BUTTONS_ROOM,
  viewChange,
} from "./compare-view";
import {
  connections,
  edgeNear,
  farEnd,
  inView,
  labelSize,
  nodeAt,
  placeCard,
  revealView,
  sameNode,
  sceneGraph,
  type Point,
  type SceneEdge,
  type SceneElement,
  type SceneGraph,
  type SceneNode,
} from "./scene-graph";

const ZOOM_STEP = 1.25;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;

/** Opacity of everything a highlighted shape is not connected to. */
const DIMMED_OPACITY = 15;
/** A pointer this close to an arrow (screen px) is on it. */
const EDGE_HIT_PX = 8;
/** How long a highlight stays once the pointer leaves its shape: time to reach its card or an arrow. */
const HOVER_GRACE_MS = 450;
/** A press that moves less than this (screen px) and is this short (ms) is a click, not a pan. */
const CLICK_SLOP_PX = 5;
const CLICK_MAX_MS = 700;
/** Pans to a shape take this long (none with reduced motion). */
const PAN_MS = 240;
/** The connections card: its width, its gap to the shape, and its distance from the pane's edges. */
const CARD_WIDTH = 224;
const CARD_GAP = 8;
const CARD_INSET = 8;

/** Nothing in a read-only view should change or export the scene; the theme follows the app. */
const UI_OPTIONS: ExcalidrawProps["UIOptions"] = {
  canvasActions: {
    changeViewBackgroundColor: false,
    clearCanvas: false,
    export: false,
    loadScene: false,
    saveAsImage: false,
    saveToActiveFile: false,
    toggleTheme: false,
  },
};

/** Builds a view's scene once Excalidraw has loaded (its element helpers need the module). */
export type SceneSource = (lib: ExcalidrawModule) => Promise<ExcalidrawInitialDataState>;

/**
 * A pane's legible view for a viewport and its drawing (bounds and visible elements), or null while
 * it cannot open yet.
 */
export type LegibleViewFor = (viewport: Size, bounds: Bounds, elements: readonly SceneElement[]) => View | null;

type ViewerProps = Pick<ExcalidrawProps, "theme" | "onChange"> & {
  source: SceneSource;
  /** Called each time a scene from `source` is loaded, before Excalidraw shows it. */
  onLoaded: () => void;
  onApi: (api: ExcalidrawImperativeAPI, lib: ExcalidrawModule) => void;
};

const Viewer = dynamic(
  async () => {
    const lib = await loadExcalidraw();
    const { Excalidraw } = lib;

    function Viewer({ source, onLoaded, onApi, ...props }: ViewerProps) {
      return (
        <Excalidraw
          {...props}
          // A function, so every (re)mount builds a fresh scene: a route hidden by Next's Activity
          // unmounts the editor's scene and initialises it again from here when shown.
          initialData={async () => {
            const data = await source(lib);
            onLoaded();
            return data;
          }}
          excalidrawAPI={(api) => onApi(api, lib)}
          viewModeEnabled
          zenModeEnabled
          UIOptions={UI_OPTIONS}
        />
      );
    }
    return Viewer;
  },
  { ssr: false, loading: () => <CanvasMessage>Loading diagram…</CanvasMessage> },
);

export function CanvasMessage({ children }: { children: ReactNode }) {
  return <div className="grid h-full place-items-center text-[13px] text-muted-foreground">{children}</div>;
}

type SceneElements = Parameters<ExcalidrawModule["getCommonBounds"]>[0];

/** Union of areas, in scene coordinates. */
function union(areas: Bounds[]): Bounds {
  return {
    minX: Math.min(...areas.map((b) => b.minX)),
    minY: Math.min(...areas.map((b) => b.minY)),
    maxX: Math.max(...areas.map((b) => b.maxX)),
    maxY: Math.max(...areas.map((b) => b.maxY)),
  };
}

const pointBounds = (points: Point[]): Bounds =>
  union(points.map((p) => ({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y })));

/**
 * Dims everything but the highlighted node, its arrows and its neighbours (or restores every
 * element's own style with none), and thickens its arrows. A view-only restyle: the scene's own
 * styles are kept in `base` and nothing is recorded for undo.
 */
function restyle(
  api: ExcalidrawImperativeAPI,
  lib: ExcalidrawModule,
  graph: SceneGraph,
  shown: string | null,
  base: Map<string, { opacity: number; strokeWidth: number }>,
) {
  const kept = new Set<string>();
  const arrows = new Set<string>();
  if (shown) {
    graph.nodes.find((n) => n.id === shown)?.elementIds.forEach((id) => kept.add(id));
    for (const { edge, other } of connections(graph, shown)) {
      edge.elementIds.forEach((id) => kept.add(id));
      other.elementIds.forEach((id) => kept.add(id));
      arrows.add(edge.id);
    }
  }
  let changed = false;
  const elements = api.getSceneElementsIncludingDeleted().map((element) => {
    const own = base.get(element.id) ?? { opacity: element.opacity, strokeWidth: element.strokeWidth };
    const opacity = shown && !kept.has(element.id) ? Math.min(own.opacity, DIMMED_OPACITY) : own.opacity;
    const strokeWidth = arrows.has(element.id) ? own.strokeWidth + 1 : own.strokeWidth;
    if (element.opacity === opacity && element.strokeWidth === strokeWidth) return element;
    changed = true;
    return lib.newElementWith(element, { opacity, strokeWidth });
  });
  if (changed) api.updateScene({ elements, captureUpdate: lib.CaptureUpdateAction.NEVER });
}

/** Where a shape shows in the pane, in screen px from its top-left corner. */
function screenBox(bounds: Bounds, view: View): Bounds {
  return {
    minX: (bounds.minX + view.scrollX) * view.zoom,
    minY: (bounds.minY + view.scrollY) * view.zoom,
    maxX: (bounds.maxX + view.scrollX) * view.zoom,
    maxY: (bounds.maxY + view.scrollY) * view.zoom,
  };
}

/**
 * A read-only Excalidraw view of one scene, in one of two modes: "Legible view" (`legibleViewFor`:
 * labels at a readable size, at the drawing's start) or "Fit whole drawing" (the whole drawing
 * filling the pane). It opens in the current mode, and opens again in it whenever its scene, its size
 * or `viewKey` changes, except that a view the owner moved (panned or zoomed) keeps its middle and
 * zoom on a resize (see viewChange).
 *
 * Its drawing can be traced: hovering (or picking from "Components") a shape highlights it, its
 * arrows and its neighbours and dims the rest; a card beside it lists its connections, and picking
 * one, or clicking a highlighted arrow, pans to the shape at the other end. Clicking a shape keeps
 * its highlight (Esc or a click on empty canvas lets it go). While `wheelScrollsPage` is set, a plain
 * vertical wheel scrolls the page instead of panning the drawing (drag pans; pinch or Ctrl/Cmd +
 * wheel zooms).
 */
export function ReadOnlyCanvas({
  source,
  sourceKey,
  legibleViewFor,
  viewKey,
  wheelScrollsPage,
  name,
  onResize,
}: {
  /** Null while the scene cannot be built yet. */
  source: SceneSource | null;
  /** A new key replaces the view with a fresh one built from `source`. */
  sourceKey: string;
  legibleViewFor: LegibleViewFor;
  /**
   * Changes when `legibleViewFor` would open the view differently. A string, not the function
   * itself: a new but equivalent rule (a refresh brings fresh, equal server data) must leave the
   * view alone.
   */
  viewKey: string;
  wheelScrollsPage: boolean;
  /** What the pane shows, for labels ("the reference"). */
  name: string;
  onResize?: (size: Size) => void;
}) {
  const theme = useResolvedTheme();
  const frameRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const libRef = useRef<ExcalidrawModule | null>(null);
  const openedRef = useRef<OpenedView | null>(null);
  const onResizeRef = useRef(onResize);
  useEffect(() => {
    onResizeRef.current = onResize;
  }, [onResize]);

  // A new object each time a scene is loaded into the editor: the scene a view was opened for.
  const sceneRef = useRef<object>({});
  const onLoaded = useCallback(() => {
    sceneRef.current = {};
  }, []);

  // The view last set here, the view last seen at the opened size, and whether the owner has moved it
  // (panned or zoomed) since it was opened: a moved view keeps its middle and zoom on a resize.
  const modeRef = useRef<ViewMode>("legible");
  const appliedRef = useRef<View | null>(null);
  const seenRef = useRef<View | null>(null);
  const movedRef = useRef(false);
  const animationRef = useRef<number | null>(null);
  // The loaded scene's own element styles, and the zoom at which its labels read at 11px.
  const baseRef = useRef(new Map<string, { opacity: number; strokeWidth: number }>());
  const legibleZoomRef = useRef(1);

  const [graph, setGraph] = useState<SceneGraph | null>(null);
  const [view, setView] = useState<(View & Size) | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const known = (id: string | null) => (id && graph?.nodes.some((n) => n.id === id) ? id : null);
  const shown = known(hovered) ?? known(pinned);

  // What the pointer handlers (attached once) read.
  const traceRef = useRef({ graph, hovered, pinned, shown });
  useEffect(() => {
    traceRef.current = { graph, hovered, pinned, shown };
  });

  const sizeMatches = useCallback((state: Pick<AppState, "width" | "height">) => {
    const frame = frameRef.current?.getBoundingClientRect();
    return !!frame && Math.abs(frame.width - state.width) < 1 && Math.abs(frame.height - state.height) < 1;
  }, []);

  const applyView = useCallback((api: ExcalidrawImperativeAPI, next: View) => {
    appliedRef.current = next;
    seenRef.current = next;
    api.updateScene({
      appState: { zoom: { value: next.zoom as NormalizedZoomValue }, scrollX: next.scrollX, scrollY: next.scrollY },
    });
  }, []);

  const stopAnimation = useCallback(() => {
    if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    animationRef.current = null;
  }, []);

  /**
   * Moves the view to `target` (briefly animated, keeping the zoom's anchor steady), then records
   * whether the owner has `moved` it: a pan to a shape has, a mode's view has not.
   */
  const goTo = useCallback(
    (target: View, moved: boolean) => {
      const api = apiRef.current;
      if (!api) return;
      stopAnimation();
      const state = api.getAppState();
      const size = { width: state.width, height: state.height };
      const from: View = { zoom: state.zoom.value, scrollX: state.scrollX, scrollY: state.scrollY };
      const finish = () => {
        applyView(api, target);
        movedRef.current = moved;
      };
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return finish();
      // Interpolates the zoom and the scene point in the middle of the pane.
      const middle = (v: View) => ({ x: size.width / 2 / v.zoom - v.scrollX, y: size.height / 2 / v.zoom - v.scrollY });
      const [a, b] = [middle(from), middle(target)];
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / PAN_MS);
        if (t >= 1) {
          animationRef.current = null;
          return finish();
        }
        const e = 1 - (1 - t) ** 3;
        const zoom = from.zoom + (target.zoom - from.zoom) * e;
        const x = a.x + (b.x - a.x) * e;
        const y = a.y + (b.y - a.y) * e;
        applyView(api, { zoom, scrollX: size.width / 2 / zoom - x, scrollY: size.height / 2 / zoom - y });
        animationRef.current = requestAnimationFrame(step);
      };
      animationRef.current = requestAnimationFrame(step);
    },
    [applyView, stopAnimation],
  );
  useEffect(() => stopAnimation, [stopAnimation]);

  /** The view the current mode opens the scene in at `size`, or null while there is none. */
  const openingView = useCallback(
    (elements: SceneElements, size: Size): View | null => {
      const lib = libRef.current;
      const visible = elements.filter((element) => !element.isDeleted);
      if (!lib || visible.length === 0) return null;
      const [minX, minY, maxX, maxY] = lib.getCommonBounds(visible);
      const bounds = { minX, minY, maxX, maxY };
      return modeRef.current === "fit"
        ? fitView(bounds, size)
        : legibleViewFor(size, bounds, visible as unknown as SceneElement[]);
    },
    [legibleViewFor],
  );

  // Keyed on the loaded scene rather than a one-off flag: a remount (React's development double
  // mount, or Next showing a hidden page again) loads the scene again, and whichever scene lands
  // last gets opened. Panning, zooming, highlighting, theme changes and re-renders leave the view
  // alone. A new `viewKey` re-renders Excalidraw, which calls this again.
  const onChange = useCallback<NonNullable<ExcalidrawProps["onChange"]>>(
    (elements, appState) => {
      const api = apiRef.current;
      if (!api || !sizeMatches(appState)) return;
      const size = { width: appState.width, height: appState.height };
      const current: View = { zoom: appState.zoom.value, scrollX: appState.scrollX, scrollY: appState.scrollY };
      setView((shownView) =>
        shownView && sameView(shownView, current) && shownView.width === size.width && shownView.height === size.height
          ? shownView
          : { ...current, ...size },
      );
      const opened = openedRef.current;
      const next = { scene: sceneRef.current, ...size, key: viewKey };
      const change = viewChange(opened, next, movedRef.current);
      if (!change) {
        if (appliedRef.current && !sameView(current, appliedRef.current)) movedRef.current = true;
        seenRef.current = current;
        return;
      }
      const opening =
        change === "keep" && opened && seenRef.current
          ? keepCenter(seenRef.current, opened, size)
          : openingView(elements, size);
      if (!opening) return;
      if (!opened || opened.scene !== next.scene) {
        // A freshly loaded scene: its own styles, its graph and its labels' legible zoom.
        const visible = elements.filter((element) => !element.isDeleted) as unknown as SceneElement[];
        baseRef.current = new Map(elements.map((e) => [e.id, { opacity: e.opacity, strokeWidth: e.strokeWidth }]));
        legibleZoomRef.current = MIN_LABEL_PX / labelSize(visible);
        const fresh = sceneGraph(visible);
        // A kept highlight stays on its shape in the scene built anew (Focus may turn the reference).
        const { graph: before, pinned: kept } = traceRef.current;
        if (before && kept) setPinned(sameNode(before, kept, fresh));
        setHovered(null);
        setGraph(fresh);
      }
      if (change === "open") movedRef.current = false;
      openedRef.current = next;
      stopAnimation();
      applyView(api, opening);
    },
    [sizeMatches, viewKey, openingView, applyView, stopAnimation],
  );

  const onApi = useCallback((api: ExcalidrawImperativeAPI, lib: ExcalidrawModule) => {
    apiRef.current = api;
    libRef.current = lib;
  }, []);

  // The highlight follows the shown node, and is laid on every newly loaded scene.
  useEffect(() => {
    const api = apiRef.current;
    const lib = libRef.current;
    if (api && lib && graph) restyle(api, lib, graph, shown, baseRef.current);
  }, [graph, shown]);

  /** Opens the view in `mode` again: "Legible view" or "Fit whole drawing". */
  const showMode = useCallback(
    (mode: ViewMode) => {
      const api = apiRef.current;
      if (!api) return;
      modeRef.current = mode;
      const state = api.getAppState();
      const opening = openingView(api.getSceneElements(), { width: state.width, height: state.height });
      if (opening) goTo(opening, false);
    },
    [openingView, goTo],
  );

  /** Pans to show an area (a shape, or an arrow with both its ends), with labels legible. */
  const reveal = useCallback(
    (area: Bounds, fallback?: Bounds) => {
      const api = apiRef.current;
      if (!api) return;
      const state = api.getAppState();
      const size = { width: state.width, height: state.height };
      const current: View = { zoom: state.zoom.value, scrollX: state.scrollX, scrollY: state.scrollY };
      let target = revealView(area, current, size, legibleZoomRef.current);
      if (fallback && !inView(area, target, size)) target = revealView(fallback, current, size, legibleZoomRef.current);
      goTo(target, true);
    },
    [goTo],
  );

  /** Follows an edge to `target`: shows the whole arrow if it fits legibly, else the shape at its end. */
  const follow = useCallback(
    (edge: SceneEdge, target: SceneNode) => {
      const nodes = traceRef.current.graph?.nodes ?? [];
      const ends = nodes.filter((n) => n.id === edge.from || n.id === edge.to).map((n) => n.bounds);
      reveal(union([...ends, pointBounds(edge.points)]), target.bounds);
      setPinned(target.id);
      setHovered(null);
    },
    [reveal],
  );

  // Hovering, clicking and following, from pointer events on the canvas.
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelLeave = useCallback(() => {
    if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = null;
  }, []);
  const leave = useCallback(() => {
    if (leaveTimerRef.current) return;
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      setHovered(null);
    }, HOVER_GRACE_MS);
  }, []);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let press: { x: number; y: number; time: number } | null = null;
    const toScene = (event: PointerEvent): { point: Point; zoom: number } | null => {
      const api = apiRef.current;
      if (!api) return null;
      const rect = frame.getBoundingClientRect();
      const { zoom, scrollX, scrollY } = api.getAppState();
      return {
        point: { x: (event.clientX - rect.left) / zoom.value - scrollX, y: (event.clientY - rect.top) / zoom.value - scrollY },
        zoom: zoom.value,
      };
    };
    // The shown node's arrow under the pointer, if any.
    const arrowAt = (point: Point, zoom: number) => {
      const { graph: g, shown: s } = traceRef.current;
      if (!g || !s) return null;
      return edgeNear(
        connections(g, s).map((c) => c.edge),
        point,
        EDGE_HIT_PX / zoom,
      );
    };
    const setPointing = (pointing: boolean) => {
      if (pointing) frame.dataset.pointing = "";
      else delete frame.dataset.pointing;
    };

    const onMove = (event: PointerEvent) => {
      const g = traceRef.current.graph;
      // Not while panning, nor over anything but the drawing.
      if (!g || event.buttons !== 0 || !(event.target instanceof HTMLCanvasElement)) return;
      const at = toScene(event);
      if (!at) return;
      const node = nodeAt(g, at.point);
      if (node) {
        cancelLeave();
        setHovered(node.id);
        setPointing(true);
        return;
      }
      const onArrow = !!arrowAt(at.point, at.zoom);
      setPointing(onArrow);
      if (onArrow) cancelLeave();
      else leave();
    };
    const onLeave = () => {
      setPointing(false);
      leave();
    };
    const onDown = (event: PointerEvent) => {
      stopAnimation();
      press = event.button === 0 && event.target instanceof HTMLCanvasElement
        ? { x: event.clientX, y: event.clientY, time: performance.now() }
        : null;
    };
    const onUp = (event: PointerEvent) => {
      const start = press;
      press = null;
      const g = traceRef.current.graph;
      if (!start || !g) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP_PX) return;
      if (performance.now() - start.time > CLICK_MAX_MS) return;
      const at = toScene(event);
      if (!at) return;
      const node = nodeAt(g, at.point);
      if (node) {
        const keep = traceRef.current.pinned === node.id ? null : node.id;
        setPinned(keep);
        const state = apiRef.current?.getAppState();
        const current = state && { zoom: state.zoom.value, scrollX: state.scrollX, scrollY: state.scrollY };
        if (keep && current && !inView(node.bounds, current, { width: state.width, height: state.height })) {
          reveal(node.bounds);
        }
        return;
      }
      const arrow = arrowAt(at.point, at.zoom);
      if (arrow) return follow(arrow, farEnd(g, arrow, at.point));
      cancelLeave();
      setPinned(null);
      setHovered(null);
    };
    const onWheel = () => stopAnimation();

    frame.addEventListener("pointermove", onMove);
    frame.addEventListener("pointerleave", onLeave);
    frame.addEventListener("pointerdown", onDown, { capture: true });
    frame.addEventListener("pointerup", onUp, { capture: true });
    frame.addEventListener("wheel", onWheel, { capture: true, passive: true });
    return () => {
      frame.removeEventListener("pointermove", onMove);
      frame.removeEventListener("pointerleave", onLeave);
      frame.removeEventListener("pointerdown", onDown, { capture: true });
      frame.removeEventListener("pointerup", onUp, { capture: true });
      frame.removeEventListener("wheel", onWheel, { capture: true });
      cancelLeave();
    };
  }, [cancelLeave, leave, follow, reveal, stopAnimation]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      onResizeRef.current?.({ width, height });
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !wheelScrollsPage) return;
    const onWheel = (event: WheelEvent) => {
      const zoomOrSideways =
        event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
      // Kept from Excalidraw (which would pan and cancel the page scroll); the page scrolls instead.
      if (!zoomOrSideways) event.stopPropagation();
    };
    frame.addEventListener("wheel", onWheel, { capture: true });
    return () => frame.removeEventListener("wheel", onWheel, { capture: true });
  }, [wheelScrollsPage]);

  function zoomBy(factor: number) {
    const api = apiRef.current;
    if (!api) return;
    const state = api.getAppState();
    const center = viewportCenter(state);
    const value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, state.zoom.value * factor));
    // Zooms around the middle of the view.
    api.updateScene({
      appState: {
        zoom: { value: value as NormalizedZoomValue },
        scrollX: state.width / 2 / value - center.x,
        scrollY: state.height / 2 / value - center.y,
      },
    });
  }

  // Esc lets go of a kept highlight, or closes the list (before the full view's own Esc closes it).
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    if (listOpen) {
      setListOpen(false);
      // Focus stays in the pane (on the list's toggle), so a next Esc reaches it too.
      toolbarRef.current?.querySelector<HTMLElement>("[data-list-toggle]")?.focus();
    } else if (pinned) setPinned(null);
    else return;
    event.preventDefault();
  }

  const shownNode = shown && graph ? graph.nodes.find((n) => n.id === shown) : undefined;

  return (
    <div className="relative h-full" onKeyDown={onKeyDown}>
      {/*
        `isolate` keeps Excalidraw's z-indexes below the app's popovers and dialogs. Its own menus
        (desktop layer and the bottom bar it uses in narrow panes) are hidden: the controls below
        replace them. These are Excalidraw-internal class names (checked against 0.18; see the
        dependency note in docs/design.md), and `!` is needed because Excalidraw's stylesheet is not
        in a cascade layer, so it beats Tailwind's utilities (and its inline canvas cursor).
      */}
      <div
        ref={frameRef}
        className="absolute inset-0 isolate data-pointing:[&_canvas]:cursor-pointer! [&_.App-bottom-bar]:hidden! [&_.layer-ui\_\_wrapper]:hidden!"
      >
        {source ? (
          <Viewer
            key={sourceKey}
            source={source}
            onLoaded={onLoaded}
            onApi={onApi}
            onChange={onChange}
            theme={theme}
          />
        ) : (
          <CanvasMessage>Loading diagram…</CanvasMessage>
        )}
      </div>
      <div
        ref={toolbarRef}
        className="absolute right-2 bottom-2 z-10 flex items-center gap-0.5 rounded-lg border bg-background/90 p-0.5 shadow-xs backdrop-blur-sm"
      >
        <ViewButton
          label="Components"
          icon={ListIcon}
          listToggle
          pressed={listOpen}
          disabled={!graph?.nodes.length}
          onClick={() => setListOpen((open) => !open)}
        />
        <ViewButton label="Zoom out" icon={MinusIcon} onClick={() => zoomBy(1 / ZOOM_STEP)} />
        <ViewButton label="Zoom in" icon={PlusIcon} onClick={() => zoomBy(ZOOM_STEP)} />
        <ViewButton label="Legible view" icon={ScanTextIcon} onClick={() => showMode("legible")} />
        <ViewButton label="Fit whole drawing" icon={ScanIcon} onClick={() => showMode("fit")} />
      </div>
      {listOpen && graph && (
        <ComponentList
          name={name}
          nodes={graph.nodes}
          pinned={pinned}
          onHover={(id) => {
            cancelLeave();
            setHovered(id);
          }}
          onPick={(node) => {
            setPinned(node.id);
            reveal(node.bounds);
          }}
        />
      )}
      {shownNode && graph && view && (
        <ConnectionsCard
          node={shownNode}
          list={connections(graph, shownNode.id)}
          view={view}
          onEnter={cancelLeave}
          onLeave={leave}
          onFollow={(c) => follow(c.edge, c.other)}
        />
      )}
    </div>
  );
}

function ViewButton({
  label,
  icon: Icon,
  onClick,
  pressed,
  disabled,
  listToggle,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  /** Marks the Components list's toggle (focus returns to it when the list closes). */
  listToggle?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            aria-pressed={pressed}
            data-list-toggle={listToggle || undefined}
            disabled={disabled}
            className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
            onClick={onClick}
          />
        }
      >
        <Icon />
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Every shape of the drawing by name: pointing at one (or focusing it) highlights it in the drawing,
 * picking it pans there and keeps its highlight.
 */
function ComponentList({
  name,
  nodes,
  pinned,
  onHover,
  onPick,
}: {
  name: string;
  nodes: SceneNode[];
  pinned: string | null;
  onHover: (id: string | null) => void;
  onPick: (node: SceneNode) => void;
}) {
  return (
    <div
      role="group"
      aria-label={`Components in ${name}`}
      className="absolute top-2 left-2 z-20 flex max-h-[calc(100%-3.5rem)] w-52 flex-col overflow-hidden rounded-lg border bg-background/95 shadow-md backdrop-blur-sm"
    >
      <p className="shrink-0 border-b px-2.5 py-1.5 text-xs font-medium">
        Components <span className="font-normal text-muted-foreground">{nodes.length}</span>
      </p>
      <ul className="min-h-0 overflow-y-auto p-1" onPointerLeave={() => onHover(null)}>
        {nodes.map((node) => (
          <li key={node.id}>
            <button
              type="button"
              aria-pressed={pinned === node.id}
              className="w-full rounded-md px-2 py-1 text-left text-xs leading-snug outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:font-medium"
              onPointerEnter={() => onHover(node.id)}
              onFocus={() => onHover(node.id)}
              onBlur={() => onHover(null)}
              onClick={() => onPick(node)}
            >
              {node.label || "Unlabelled shape"}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Beside a highlighted shape: its name and its connections, each pickable to pan to the shape at the
 * other end (marked when that is out of view).
 */
function ConnectionsCard({
  node,
  list,
  view,
  onEnter,
  onLeave,
  onFollow,
}: {
  node: SceneNode;
  list: ReturnType<typeof connections>;
  view: View & Size;
  onEnter: () => void;
  onLeave: () => void;
  onFollow: (connection: ReturnType<typeof connections>[number]) => void;
}) {
  const box = screenBox(node.bounds, view);
  // Out of view: no card (the highlight still shows where it is).
  if (box.maxX < 0 || box.maxY < 0 || box.minX > view.width || box.minY > view.height) return null;
  // Rough height, to keep the card inside the pane: a title and about two lines per connection.
  const height = 30 + Math.max(1, list.length) * 36;
  // Inside the pane, its bottom clear of the view buttons; off the shapes it lists, where it can be.
  const floor = view.height - VIEW_BUTTONS_ROOM;
  const { left, top } = placeCard(
    box,
    { width: CARD_WIDTH, height },
    { minX: CARD_INSET, minY: CARD_INSET, maxX: view.width - CARD_INSET, maxY: floor },
    list.map((c) => screenBox(c.other.bounds, view)),
    CARD_GAP,
  );

  return (
    <div
      role="group"
      aria-label={`Connections of ${node.label || "this shape"}`}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      style={{ left, top, width: CARD_WIDTH, maxHeight: floor - CARD_INSET }}
      className="absolute z-20 flex flex-col overflow-hidden rounded-lg border bg-background/95 text-xs shadow-md backdrop-blur-sm"
    >
      <p className="shrink-0 border-b px-2.5 py-1.5 font-medium leading-snug">{node.label || "Unlabelled shape"}</p>
      {list.length === 0 ? (
        <p className="px-2.5 py-1.5 text-muted-foreground">No arrows</p>
      ) : (
        <ul className="min-h-0 overflow-y-auto p-1">
          {list.map((c) => {
            const away = !inView(c.other.bounds, view, view);
            const Icon = c.outgoing ? ArrowRightIcon : ArrowLeftIcon;
            return (
              <li key={c.edge.id}>
                <button
                  type="button"
                  title={away ? "Out of view: go there" : "Go there"}
                  className="flex w-full items-start gap-1.5 rounded-md px-1.5 py-1 text-left leading-snug outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
                  onClick={() => onFollow(c)}
                >
                  <Icon className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="sr-only">{c.outgoing ? "To" : "From"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block">{c.other.label || "Unlabelled shape"}</span>
                    {c.edge.label && <span className="block text-muted-foreground">{c.edge.label}</span>}
                  </span>
                  {away && (
                    <>
                      <MoveUpRightIcon className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="sr-only">(out of view)</span>
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
