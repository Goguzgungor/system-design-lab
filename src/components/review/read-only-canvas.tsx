"use client";

import "@excalidraw/excalidraw/index.css";
import type {
  AppState,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  ExcalidrawProps,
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
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { MIN_LABEL_PX, type Size } from "@/components/diagram/fit";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useResolvedTheme } from "@/hooks/use-theme";
import { withBadges } from "@/lib/canvas/badges";
import type { ExcalidrawModule } from "@/lib/canvas/load-excalidraw";
import { loadExcalidraw } from "@/lib/canvas/load-excalidraw";
import { useDprRepaint } from "@/lib/excalidraw/use-dpr-repaint";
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
  highlightStyles,
  inView,
  labelSize,
  openOn,
  placeCard,
  placeOf,
  pointBounds,
  restorePlace,
  revealView,
  sceneGraph,
  screenBox,
  union,
  type Connection,
  type ElementStyle,
  type Place,
  type SceneEdge,
  type SceneElement,
  type SceneGraph,
  type SceneNode,
} from "./scene-graph";
import { useCanvasView } from "./use-canvas-view";
import { useTracePointer } from "./use-trace-pointer";

/** Opacity of everything a highlighted shape is not connected to. */
const DIMMED_OPACITY = 15;
/** How long a highlight stays once the pointer leaves its shape: time to reach its card or an arrow. */
const HOVER_GRACE_MS = 450;
/** The connections card: its width, its gap to the shape, and its distance from the pane's edges. */
const CARD_WIDTH = 224;
const CARD_GAP = 8;
const CARD_INSET = 8;
/** The Components list's width (Tailwind w-56), above the view buttons at the pane's right. */
const LIST_WIDTH = 224;
/** The least width an open list may leave for a revealed shape to be centred in (else the whole pane). */
const MIN_ROOM = 160;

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

export type { Place };

type LoadedElements = NonNullable<ExcalidrawInitialDataState["elements"]>;

type ViewerProps = Pick<ExcalidrawProps, "theme" | "onChange"> & {
  source: SceneSource;
  /** Called each time a scene from `source` is loaded, with its elements, before Excalidraw shows it. */
  onLoaded: (elements: LoadedElements) => void;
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
          // unmounts the editor's scene and initialises it again from here when shown. Component
          // shapes get their badges here, in this view only (see withBadges).
          initialData={async () => {
            const data = await source(lib);
            const badged = withBadges(data.elements ?? []);
            const elements = badged.elements as LoadedElements;
            onLoaded(elements);
            return { ...data, elements, files: { ...data.files, ...(badged.files as BinaryFiles) } };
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

/**
 * Lays the highlight on the scene (see highlightStyles): a view-only restyle, recorded for nothing
 * (no undo), from the scene's own styles in `base`.
 */
function restyle(
  api: ExcalidrawImperativeAPI,
  lib: ExcalidrawModule,
  graph: SceneGraph,
  shown: string | null,
  base: ReadonlyMap<string, ElementStyle>,
) {
  const styles = highlightStyles(graph, shown, base, DIMMED_OPACITY);
  let changed = false;
  const elements = api.getSceneElementsIncludingDeleted().map((element) => {
    const style = styles.get(element.id);
    if (!style || (element.opacity === style.opacity && element.strokeWidth === style.strokeWidth)) return element;
    changed = true;
    return lib.newElementWith(element, style);
  });
  if (changed) api.updateScene({ elements, captureUpdate: lib.CaptureUpdateAction.NEVER });
}

/**
 * A read-only Excalidraw view of one scene, in one of two modes: "Legible view" (`legibleViewFor`:
 * labels at a readable size, at the drawing's start) or "Fit whole drawing" (the whole drawing
 * filling the pane). It opens in the current mode, and opens again in it whenever its scene, its size
 * or `viewKey` changes, except that a view the owner moved (panned or zoomed) keeps its middle and
 * zoom on a resize (see viewChange). A highlighted shape is the place it opens on again in the legible
 * view; a drawing built anew (the reference turned) opens on the highlighted shape, else on the shape
 * that was in the middle of a moved view. The pane hands its place (mode, highlight, middle) to
 * `onPlaceChange` when it goes, and takes `place` back when it comes again.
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
  place,
  onPlaceChange,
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
  /** Where the pane was when it last went (read when it mounts). */
  place?: Place | null;
  onPlaceChange?: (place: Place) => void;
  onResize?: (size: Size) => void;
}) {
  const theme = useResolvedTheme();
  const frameRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const { apiRef, libRef, appliedRef, seenRef, movedRef, onApi, current, applyView, stopAnimation, goTo, zoomBy } =
    useCanvasView();
  useDprRepaint(apiRef);
  const openedRef = useRef<OpenedView | null>(null);
  const [initialPlace] = useState(place ?? null);
  const modeRef = useRef<ViewMode>(place?.mode ?? "legible");
  const onResizeRef = useRef(onResize);
  const onPlaceChangeRef = useRef(onPlaceChange);
  useEffect(() => {
    onResizeRef.current = onResize;
    onPlaceChangeRef.current = onPlaceChange;
  });

  // A new object each time a scene is loaded into the editor (the scene a view was opened for), with
  // that scene's own element styles (what a highlight dims and restores).
  const sceneRef = useRef<object>({});
  const baseRef = useRef(new Map<string, ElementStyle>());
  const onLoaded = useCallback((elements: LoadedElements) => {
    sceneRef.current = {};
    baseRef.current = new Map(
      elements.map((e) => [e.id, { opacity: e.opacity ?? 100, strokeWidth: e.strokeWidth ?? 2 }] as const),
    );
  }, []);
  // The zoom at which the loaded scene's labels read at 11px.
  const legibleZoomRef = useRef(1);

  const [graph, setGraph] = useState<SceneGraph | null>(null);
  const [view, setView] = useState<(View & Size) | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  // The open list's rendered height, for the part of the pane it covers.
  const [listHeight, setListHeight] = useState(0);
  const known = (id: string | null) => (id && graph?.nodes.some((n) => n.id === id) ? id : null);
  const shown = known(hovered) ?? known(pinned);

  // What callbacks from the editor (and the pane going) read.
  const traceRef = useRef({ graph, pinned, listOpen });
  useEffect(() => {
    traceRef.current = { graph, pinned, listOpen };
  });

  const sizeMatches = useCallback((state: Pick<AppState, "width" | "height">) => {
    const frame = frameRef.current?.getBoundingClientRect();
    return !!frame && Math.abs(frame.width - state.width) < 1 && Math.abs(frame.height - state.height) < 1;
  }, []);

  /**
   * The view the current mode opens the scene in at `size`, on `anchor` if given (see openOn), or
   * null while there is none.
   */
  const openingView = useCallback(
    (elements: SceneElements, size: Size, anchor?: SceneNode | null): View | null => {
      const lib = libRef.current;
      const visible = elements.filter((element) => !element.isDeleted);
      if (!lib || visible.length === 0) return null;
      const [minX, minY, maxX, maxY] = lib.getCommonBounds(visible);
      const bounds = { minX, minY, maxX, maxY };
      const opening =
        modeRef.current === "fit"
          ? fitView(bounds, size)
          : legibleViewFor(size, bounds, visible as unknown as SceneElement[]);
      return opening && anchor ? openOn(opening, anchor.bounds, bounds, size) : opening;
    },
    [legibleViewFor, libRef],
  );

  /** Where the view is now (see Place), or null before a scene is open. */
  const currentPlace = useCallback((): Place | null => {
    const { graph: shownGraph, pinned: kept } = traceRef.current;
    const opened = openedRef.current;
    const seen = seenRef.current;
    if (!shownGraph || !opened || !seen) return null;
    return placeOf(shownGraph, {
      view: seen,
      size: { width: opened.width, height: opened.height },
      mode: modeRef.current,
      pinned: kept,
      moved: movedRef.current,
    });
  }, [seenRef, movedRef]);

  // The pane hands its place on when it goes (another pane focused, or the page left).
  useEffect(
    () => () => {
      const now = currentPlace();
      if (now) onPlaceChangeRef.current?.(now);
    },
    [currentPlace],
  );

  // Keyed on the loaded scene rather than a one-off flag: a remount (React's development double
  // mount, or Next showing a hidden page again) loads the scene again, and whichever scene lands
  // last gets opened. Panning, zooming, highlighting, theme changes and re-renders leave the view
  // alone. A new `viewKey` re-renders Excalidraw, which calls this again.
  const onChange = useCallback<NonNullable<ExcalidrawProps["onChange"]>>(
    (elements, appState) => {
      if (!apiRef.current || !sizeMatches(appState)) return;
      const size = { width: appState.width, height: appState.height };
      const now: View = { zoom: appState.zoom.value, scrollX: appState.scrollX, scrollY: appState.scrollY };
      setView((shownView) =>
        shownView && sameView(shownView, now) && shownView.width === size.width && shownView.height === size.height
          ? shownView
          : { ...now, ...size },
      );
      const opened = openedRef.current;
      const next = { scene: sceneRef.current, ...size, key: viewKey };
      const change = viewChange(opened, next, movedRef.current);
      if (!change) {
        if (appliedRef.current && !sameView(now, appliedRef.current)) movedRef.current = true;
        seenRef.current = now;
        return;
      }
      // The shape to open on again, if any: the highlighted one, or (in a drawing built anew) the
      // one in the middle of a moved view.
      let anchor: SceneNode | null = null;
      if (!opened || opened.scene !== next.scene) {
        // A freshly loaded scene: its graph and its labels' legible zoom, and the place it takes
        // over from the drawing it replaces (or from the pane as it last went).
        const visible = elements.filter((element) => !element.isDeleted) as unknown as SceneElement[];
        legibleZoomRef.current = MIN_LABEL_PX / labelSize(visible);
        const fresh = sceneGraph(visible);
        const was = opened ? currentPlace() : initialPlace;
        const found = was ? restorePlace(fresh, was) : { pinned: null, anchor: null };
        anchor = found.anchor;
        setPinned(found.pinned);
        setHovered(null);
        setGraph(fresh);
      } else if (change === "open") {
        const kept = traceRef.current.pinned;
        anchor = (kept && traceRef.current.graph?.nodes.find((n) => n.id === kept)) || null;
      }
      const opening =
        change === "keep" && opened && seenRef.current
          ? keepCenter(seenRef.current, opened, size)
          : openingView(elements, size, anchor);
      if (!opening) return;
      // Opened on a shape away from the mode's own view: as if the owner had moved there.
      if (change === "open") movedRef.current = !!anchor && !sameView(opening, openingView(elements, size) ?? opening);
      openedRef.current = next;
      stopAnimation();
      applyView(opening);
    },
    [apiRef, appliedRef, seenRef, movedRef, sizeMatches, viewKey, currentPlace, initialPlace, openingView, applyView, stopAnimation],
  );

  // The highlight follows the shown node, and is laid on every newly loaded scene.
  useEffect(() => {
    const api = apiRef.current;
    const lib = libRef.current;
    if (api && lib && graph) restyle(api, lib, graph, shown, baseRef.current);
  }, [apiRef, libRef, graph, shown]);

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
    [apiRef, openingView, goTo],
  );

  /** Pans to show an area (a shape, or an arrow with both its ends), with labels legible. */
  const reveal = useCallback(
    (area: Bounds, fallback?: Bounds) => {
      const now = current();
      if (!now) return;
      const { view: from, size } = now;
      // An open list covers the pane's right side: centre in what it leaves.
      const free = size.width - LIST_WIDTH - 2 * CARD_INSET;
      const room =
        traceRef.current.listOpen && free >= MIN_ROOM ? { minX: 0, minY: 0, maxX: free, maxY: size.height } : undefined;
      let target = revealView(area, from, size, legibleZoomRef.current, room);
      if (fallback && !inView(area, target, size)) target = revealView(fallback, from, size, legibleZoomRef.current, room);
      goTo(target, true);
    },
    [current, goTo],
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

  // A highlight stays a moment after the pointer leaves its shape.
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
  useEffect(() => cancelLeave, [cancelLeave]);

  useTracePointer(frameRef, apiRef, { graph, pinned, shown }, {
    hover: setHovered,
    leave,
    stay: cancelLeave,
    clickNode: (node) => {
      const keep = pinned === node.id ? null : node.id;
      setPinned(keep);
      const now = current();
      if (keep && now && !inView(node.bounds, now.view, now.size)) reveal(node.bounds);
    },
    follow,
    clear: () => {
      cancelLeave();
      setPinned(null);
      setHovered(null);
    },
    press: stopAnimation,
  });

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

  // Esc closes the list (focus back on its toggle), then lets go of a kept highlight, before the
  // full view's own Esc closes it.
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    if (listOpen) {
      setListOpen(false);
      toggleRef.current?.focus();
    } else if (pinned) setPinned(null);
    else return;
    event.preventDefault();
  }

  const shownNode = shown && graph ? graph.nodes.find((n) => n.id === shown) : undefined;
  // Stable between renders, so the card's measuring does not run on every pan frame.
  const shownConnections = useMemo(() => (shownNode && graph ? connections(graph, shownNode.id) : []), [graph, shownNode]);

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
      {/* The highlighted shape, told politely to screen readers. */}
      <p className="sr-only" aria-live="polite">
        {shownNode ? `${shownNode.label || "Unlabelled shape"}: ${countLabel(shownConnections.length)}` : ""}
      </p>
      {/* In tab order: the view buttons, the Components toggle, its list, then the card. */}
      <div className="absolute right-2 bottom-2 z-30 flex items-center gap-0.5 rounded-lg border bg-background/90 p-0.5 shadow-xs backdrop-blur-sm">
        <ViewButton label="Zoom out" icon={MinusIcon} onClick={() => zoomBy(-1)} />
        <ViewButton label="Zoom in" icon={PlusIcon} onClick={() => zoomBy(1)} />
        <ViewButton label="Legible view" icon={ScanTextIcon} onClick={() => showMode("legible")} />
        <ViewButton label="Fit whole drawing" icon={ScanIcon} onClick={() => showMode("fit")} />
        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />
        <Button
          ref={toggleRef}
          variant="ghost"
          size="xs"
          aria-expanded={listOpen}
          aria-controls={listOpen ? listId : undefined}
          disabled={!graph?.nodes.length}
          className="text-muted-foreground aria-expanded:bg-muted aria-expanded:text-foreground"
          onClick={() => setListOpen((open) => !open)}
        >
          <ListIcon aria-hidden />
          Components
        </Button>
      </div>
      {listOpen && graph && (
        <ComponentList
          id={listId}
          name={name}
          nodes={graph.nodes}
          pinned={pinned}
          onHeight={setListHeight}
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
          list={shownConnections}
          view={view}
          blocked={
            listOpen
              ? [
                  {
                    minX: view.width - LIST_WIDTH - 2 * CARD_INSET,
                    minY: view.height - VIEW_BUTTONS_ROOM - listHeight - CARD_INSET,
                    maxX: view.width,
                    maxY: view.height,
                  },
                ]
              : []
          }
          onEnter={cancelLeave}
          onLeave={leave}
          onFollow={(c) => follow(c.edge, c.other)}
        />
      )}
    </div>
  );
}

const countLabel = (count: number) => (count === 1 ? "1 connection" : `${count} connections`);

function ViewButton({ label, icon: Icon, onClick }: { label: string; icon: LucideIcon; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="icon-xs" aria-label={label} className="text-muted-foreground" onClick={onClick} />
        }
      >
        <Icon />
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Every shape of the drawing by name, above the view buttons: pointing at one (or focusing it)
 * highlights it in the drawing, picking it pans there and keeps its highlight. One tab stop: the
 * arrow keys (and Home, End) move between the shapes.
 */
function ComponentList({
  id,
  name,
  nodes,
  pinned,
  onHeight,
  onHover,
  onPick,
}: {
  id: string;
  name: string;
  nodes: SceneNode[];
  pinned: string | null;
  /** Its rendered height, as it changes; 0 once it goes. */
  onHeight: (height: number) => void;
  onHover: (id: string | null) => void;
  onPick: (node: SceneNode) => void;
}) {
  const [active, setActive] = useState(() => Math.max(0, nodes.findIndex((n) => n.id === pinned)));
  const listRef = useRef<HTMLUListElement>(null);
  const current = Math.min(active, nodes.length - 1);
  const boxRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    onHeight(box.offsetHeight);
    const observer = new ResizeObserver(() => onHeight(box.offsetHeight));
    observer.observe(box);
    return () => {
      observer.disconnect();
      onHeight(0);
    };
  }, [onHeight]);

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    const moves: Record<string, number> = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: nodes.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(nodes.length - 1, moves[event.key]));
    setActive(next);
    listRef.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  }

  return (
    <div
      ref={boxRef}
      id={id}
      role="group"
      aria-label={`Components in ${name}`}
      style={{ bottom: VIEW_BUTTONS_ROOM, width: LIST_WIDTH, maxHeight: `calc(100% - ${VIEW_BUTTONS_ROOM + CARD_INSET}px)` }}
      className="absolute right-2 z-30 flex flex-col overflow-hidden rounded-lg border bg-background/95 shadow-md backdrop-blur-sm"
    >
      <p className="shrink-0 border-b px-2.5 py-1.5 text-xs font-medium">
        Components <span className="font-normal text-muted-foreground">{nodes.length}</span>
      </p>
      <ul ref={listRef} className="min-h-0 overflow-y-auto p-1" onPointerLeave={() => onHover(null)} onKeyDown={onKeyDown}>
        {nodes.map((node, index) => (
          <li key={node.id}>
            <button
              type="button"
              tabIndex={index === current ? 0 : -1}
              aria-pressed={pinned === node.id}
              className="w-full rounded-md px-2 py-1 text-left text-xs leading-snug outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:font-medium"
              onPointerEnter={() => onHover(node.id)}
              onFocus={() => {
                setActive(index);
                onHover(node.id);
              }}
              // Tabbing on to the shape's card keeps its highlight (and so the card).
              onBlur={(event) => {
                const to = event.relatedTarget;
                if (!(to instanceof Element && to.closest("[data-connections-card]"))) onHover(null);
              }}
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
 * other end (marked when that is out of view). Placed by its rendered height, off the shapes it
 * lists, clear of the view buttons and of any `blocked` area (an open list).
 */
function ConnectionsCard({
  node,
  list,
  view,
  blocked,
  onEnter,
  onLeave,
  onFollow,
}: {
  node: SceneNode;
  list: Connection[];
  view: View & Size;
  blocked: Bounds[];
  onEnter: () => void;
  onLeave: () => void;
  onFollow: (connection: Connection) => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  // After following a connection from the card, focus goes on to the next shape's card.
  const refocusRef = useRef(false);
  const box = screenBox(node.bounds, view);
  // Out of view: no card (the highlight still shows where it is).
  const away = box.maxX < 0 || box.maxY < 0 || box.minX > view.width || box.minY > view.height;
  const floor = view.height - VIEW_BUTTONS_ROOM;

  // Its whole height as rendered (cut shorter, its list scrolls: what is hidden counts), measured
  // again before it is painted whenever what it shows changes; until then, a guess (a title and
  // about two lines per connection).
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const card = cardRef.current;
    const scrolled = card?.querySelector("ul");
    const whole = card?.offsetHeight ? card.offsetHeight + (scrolled ? scrolled.scrollHeight - scrolled.clientHeight : 0) : null;
    if (whole !== height) setHeight(whole);
  }, [height, node, list, floor, away]);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!refocusRef.current || away || !card) return;
    refocusRef.current = false;
    if (!card.contains(document.activeElement)) card.querySelector("button")?.focus();
  }, [node, away]);
  const placed = placeCard(
    box,
    { width: CARD_WIDTH, height: Math.min(height ?? 30 + Math.max(1, list.length) * 44, floor - CARD_INSET) },
    { minX: CARD_INSET, minY: CARD_INSET, maxX: view.width - CARD_INSET, maxY: floor },
    { avoid: list.map((c) => screenBox(c.other.bounds, view)), blocked, gap: CARD_GAP },
  );

  return (
    <div
      ref={cardRef}
      data-connections-card
      role="group"
      aria-label={`Connections of ${node.label || "this shape"}`}
      hidden={away}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      onFocus={onEnter}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onLeave();
      }}
      style={{ left: placed.left, top: placed.top, width: CARD_WIDTH, maxHeight: placed.height ?? floor - CARD_INSET }}
      className="absolute z-20 flex flex-col overflow-hidden rounded-lg border bg-background/95 text-xs shadow-md backdrop-blur-sm"
    >
      <p className="shrink-0 border-b px-2.5 py-1.5 font-medium leading-snug">{node.label || "Unlabelled shape"}</p>
      {list.length === 0 ? (
        <p className="px-2.5 py-1.5 text-muted-foreground">No arrows</p>
      ) : (
        <ul className="min-h-0 overflow-y-auto p-1">
          {list.map((c) => {
            const offScreen = !inView(c.other.bounds, view, view);
            const Icon = c.outgoing ? ArrowRightIcon : ArrowLeftIcon;
            return (
              <li key={c.edge.id}>
                <button
                  type="button"
                  title={offScreen ? "Out of view: go there" : "Go there"}
                  className="flex w-full items-start gap-1.5 rounded-md px-1.5 py-1 text-left leading-snug outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
                  onClick={() => {
                    refocusRef.current = true;
                    onFollow(c);
                  }}
                >
                  <Icon className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="sr-only">{c.outgoing ? "To" : "From"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block">{c.other.label || "Unlabelled shape"}</span>
                    {c.edge.label && <span className="block text-muted-foreground">{c.edge.label}</span>}
                  </span>
                  {offScreen && (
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
