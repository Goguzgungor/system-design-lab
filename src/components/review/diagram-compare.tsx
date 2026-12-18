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
  Columns2Icon,
  ExpandIcon,
  Maximize2Icon,
  Minimize2Icon,
  MinusIcon,
  PenLineIcon,
  PlusIcon,
  Rows2Icon,
  ScanIcon,
  ScanTextIcon,
  ShrinkIcon,
  type LucideIcon,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { directionForBox, drawingSizes, type Size } from "@/components/diagram/fit";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useResolvedTheme } from "@/hooks/use-theme";
import type { StoredScene } from "@/lib/attempts/types";
import { referenceSkeletons, type Direction } from "@/lib/canvas/layout";
import { loadExcalidraw, type ExcalidrawModule } from "@/lib/canvas/load-excalidraw";
import type { Graph } from "@/lib/content/schema";
import { hasDrawnElements } from "@/lib/review/empty-attempt";
import { cn } from "@/lib/utils";
import { initialSceneData, viewportCenter } from "@/lib/workspace/scene";
import {
  designView,
  FIT_COVERAGE,
  FIT_MAX_ZOOM,
  initialLayout,
  keepCenter,
  referenceGeometry,
  referenceView,
  sameView,
  STRIP_SIZE,
  type Bounds,
  type Focus,
  type Layout,
  type OpenedView,
  type View,
  viewChange,
} from "./compare-view";

const LAYOUTS: { value: Layout; label: string; icon: LucideIcon }[] = [
  { value: "side-by-side", label: "Side by side", icon: Columns2Icon },
  { value: "stacked", label: "Stacked", icon: Rows2Icon },
];

/** The layout last picked with the toggle, used on every later visit. */
const LAYOUT_STORAGE_KEY = "review-diagram-layout";
/** The pane last focused (or none), used on every later visit. */
const FOCUS_STORAGE_KEY = "review-diagram-focus";
/** Space between the panes (Tailwind gap-3). */
const PANE_GAP = 12;
/** Panes use most of the window's height (room for the section's header above them). */
const PANE_HEIGHT = "h-[max(22rem,calc(100dvh_-_9rem))]";

const ZOOM_STEP = 1.25;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;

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

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode): the choice still applies to this page.
  }
}

function readStoredLayout(): Layout | null {
  const stored = readStored(LAYOUT_STORAGE_KEY);
  return stored === "side-by-side" || stored === "stacked" ? stored : null;
}

function readStoredFocus(): Focus {
  const stored = readStored(FOCUS_STORAGE_KEY);
  return stored === "design" || stored === "reference" ? stored : null;
}

/**
 * Makes everything outside `element` inert (unfocusable and hidden from assistive tech), as a modal
 * dialog does, without moving `element` (and the editors in it) into a portal. Returns the undo.
 */
function inertOutside(element: HTMLElement): () => void {
  const changed: HTMLElement[] = [];
  for (let node = element; node.parentElement && node !== document.body; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert) {
        sibling.inert = true;
        changed.push(sibling);
      }
    }
  }
  return () => changed.forEach((sibling) => (sibling.inert = false));
}

/** Builds a view's scene once Excalidraw has loaded (its element helpers need the module). */
type SceneSource = (lib: ExcalidrawModule) => Promise<ExcalidrawInitialDataState>;

type ViewerProps = Pick<ExcalidrawProps, "theme" | "onChange"> & {
  source: SceneSource;
  onApi: (api: ExcalidrawImperativeAPI, lib: ExcalidrawModule) => void;
};

const Viewer = dynamic(
  async () => {
    const lib = await loadExcalidraw();
    const { Excalidraw } = lib;

    function Viewer({ source, onApi, ...props }: ViewerProps) {
      return (
        <Excalidraw
          {...props}
          // A function, so every (re)mount builds a fresh scene: a route hidden by Next's Activity
          // unmounts the editor's scene and initialises it again from here when shown.
          initialData={() => source(lib)}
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

function CanvasMessage({ children }: { children: ReactNode }) {
  return <div className="grid h-full place-items-center text-[13px] text-muted-foreground">{children}</div>;
}

/** How a pane opens: its view for a viewport and the drawing's bounds, or null while it cannot yet. */
type ViewFor = (viewport: Size, bounds: Bounds) => View | null;

type SceneElements = Parameters<ExcalidrawModule["getCommonBounds"]>[0];

/**
 * A read-only Excalidraw view of one scene. It opens as `viewFor` says (legible, at the drawing's
 * start; "Legible view" goes back there, "Fit whole drawing" gives the overview), and opens again
 * whenever its scene, its size or `viewKey` changes, except that a view the owner moved keeps its
 * middle and zoom on a resize (see viewChange). While `wheelScrollsPage` is set, a plain vertical
 * wheel scrolls the page instead of panning the drawing (drag pans; pinch or Ctrl/Cmd + wheel zooms).
 */
function ReadOnlyCanvas({
  source,
  sourceKey,
  viewFor,
  viewKey,
  wheelScrollsPage,
  onResize,
}: {
  /** Null while the scene cannot be built yet. */
  source: SceneSource | null;
  /** A new key replaces the view with a fresh one built from `source`. */
  sourceKey: string;
  viewFor: ViewFor;
  /**
   * Changes when `viewFor` would open the view differently. A string, not `viewFor` itself: a new
   * but equivalent rule (a refresh brings fresh, equal server data) must leave the view alone.
   */
  viewKey: string;
  wheelScrollsPage: boolean;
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

  const sizeMatches = useCallback((state: Pick<AppState, "width" | "height">) => {
    const frame = frameRef.current?.getBoundingClientRect();
    return !!frame && Math.abs(frame.width - state.width) < 1 && Math.abs(frame.height - state.height) < 1;
  }, []);

  // The view last set here, the view last seen at the opened size, and whether the owner has moved it
  // (panned, zoomed or fitted) since it was opened: a moved view keeps its middle and zoom on a resize.
  const appliedRef = useRef<View | null>(null);
  const seenRef = useRef<View | null>(null);
  const movedRef = useRef(false);

  const applyView = useCallback((api: ExcalidrawImperativeAPI, view: View) => {
    appliedRef.current = view;
    seenRef.current = view;
    api.updateScene({
      appState: { zoom: { value: view.zoom as NormalizedZoomValue }, scrollX: view.scrollX, scrollY: view.scrollY },
    });
  }, []);

  /** The opening view for the scene at `size`, or null while there is none. */
  const openingView = useCallback(
    (elements: SceneElements, size: Size): View | null => {
      const lib = libRef.current;
      const visible = elements.filter((element) => !element.isDeleted);
      if (!lib || visible.length === 0) return null;
      const [minX, minY, maxX, maxY] = lib.getCommonBounds(visible);
      return viewFor(size, { minX, minY, maxX, maxY });
    },
    [viewFor],
  );

  // Keyed on the scene itself rather than a one-off flag: a remount (React's development double
  // mount, or Next showing a hidden page again) runs initialData again, and whichever scene lands
  // last gets opened. Excalidraw keeps the elements array while only the view changes, so panning,
  // zooming, theme changes and re-renders leave the view alone. A new `viewKey` re-renders
  // Excalidraw, which calls this again.
  const onChange = useCallback<NonNullable<ExcalidrawProps["onChange"]>>(
    (elements, appState) => {
      const api = apiRef.current;
      const opened = openedRef.current;
      if (!api || !sizeMatches(appState)) return;
      const size = { width: appState.width, height: appState.height };
      const current: View = { zoom: appState.zoom.value, scrollX: appState.scrollX, scrollY: appState.scrollY };
      const next = { elements, ...size, key: viewKey };
      const change = viewChange(opened, next, movedRef.current);
      if (!change) {
        if (appliedRef.current && !sameView(current, appliedRef.current)) movedRef.current = true;
        seenRef.current = current;
        return;
      }
      const view =
        change === "keep" && opened && seenRef.current
          ? keepCenter(seenRef.current, opened, size)
          : openingView(elements, size);
      if (!view) return;
      if (change === "open") movedRef.current = false;
      openedRef.current = next;
      applyView(api, view);
    },
    [sizeMatches, viewKey, openingView, applyView],
  );

  const onApi = useCallback((api: ExcalidrawImperativeAPI, lib: ExcalidrawModule) => {
    apiRef.current = api;
    libRef.current = lib;
  }, []);

  /** Back to the opening view (labels at a readable size), after panning, zooming or fitting. */
  const legibleView = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const state = api.getAppState();
    const view = openingView(api.getSceneElements(), { width: state.width, height: state.height });
    if (!view) return;
    movedRef.current = false;
    applyView(api, view);
  }, [openingView, applyView]);

  /** The whole drawing in view, however small that makes it. */
  const fitWhole = useCallback(() => {
    const api = apiRef.current;
    if (!api || api.getSceneElements().length === 0) return;
    api.scrollToContent(undefined, {
      fitToViewport: true,
      viewportZoomFactor: FIT_COVERAGE,
      maxZoom: FIT_MAX_ZOOM,
      animate: true,
    });
  }, []);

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

  return (
    <div className="relative h-full">
      {/*
        `isolate` keeps Excalidraw's z-indexes below the app's popovers and dialogs. Its own menus
        (desktop layer and the bottom bar it uses in narrow panes) are hidden: the controls below
        replace them. These are Excalidraw-internal class names (checked against 0.18; see the
        dependency note in docs/design.md), and `!` is needed because Excalidraw's stylesheet is not
        in a cascade layer, so it beats Tailwind's utilities.
      */}
      <div
        ref={frameRef}
        className="absolute inset-0 isolate [&_.App-bottom-bar]:hidden! [&_.layer-ui\_\_wrapper]:hidden!"
      >
        {source ? (
          <Viewer key={sourceKey} source={source} onApi={onApi} onChange={onChange} theme={theme} />
        ) : (
          <CanvasMessage>Loading diagram…</CanvasMessage>
        )}
      </div>
      <div className="absolute right-2 bottom-2 z-10 flex items-center gap-0.5 rounded-lg border bg-background/90 p-0.5 shadow-xs backdrop-blur-sm">
        <ViewButton label="Zoom out" icon={MinusIcon} onClick={() => zoomBy(1 / ZOOM_STEP)} />
        <ViewButton label="Zoom in" icon={PlusIcon} onClick={() => zoomBy(ZOOM_STEP)} />
        <ViewButton label="Legible view" icon={ScanTextIcon} onClick={legibleView} />
        <ViewButton label="Fit whole drawing" icon={ScanIcon} onClick={fitWhole} />
      </div>
    </div>
  );
}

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
 * The reference graph, drawn in `direction` (chosen by the parent from this pane's size) and opened
 * at the start of its flow.
 */
function ReferenceCanvas({
  graph,
  direction,
  viewFor,
  wheelScrollsPage,
  onResize,
}: {
  graph: Graph;
  /** Null until the pane is measured. */
  direction: Direction | null;
  viewFor: ViewFor;
  wheelScrollsPage: boolean;
  onResize: (size: Size) => void;
}) {
  const source = useMemo<SceneSource | null>(() => {
    if (!direction) return null;
    return async ({ convertToExcalidrawElements }) => {
      // Labels are measured while the elements are built; with the font loaded they match the drawing.
      await document.fonts.load("16px Excalifont");
      return {
        elements: convertToExcalidrawElements(referenceSkeletons(graph, { direction })),
        appState: { viewBackgroundColor: "#ffffff" },
      };
    };
  }, [graph, direction]);

  return (
    <ReadOnlyCanvas
      source={source}
      sourceKey={direction ?? ""}
      viewFor={viewFor}
      viewKey={direction ?? ""}
      wheelScrollsPage={wheelScrollsPage}
      onResize={onResize}
    />
  );
}

function Pane({
  title,
  caption,
  focused,
  onFocusChange,
  className,
  children,
}: {
  title: string;
  caption?: string;
  focused: boolean;
  /** Null while the layout is not known yet. */
  onFocusChange: ((focused: boolean) => void) | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <figure className={cn("flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-card", className)}>
      <figcaption className="flex h-9 shrink-0 items-center gap-2 border-b pr-1.5 pl-3 text-[13px]">
        <span className="shrink-0 font-medium">{title}</span>
        {caption && <span className="min-w-0 truncate text-xs text-muted-foreground">{caption}</span>}
        {onFocusChange && (
          <Button
            variant="ghost"
            size="xs"
            aria-pressed={focused}
            title={focused ? "Show both drawings" : `Give ${title.toLowerCase()} the whole width`}
            className="ml-auto shrink-0 text-muted-foreground"
            onClick={() => onFocusChange(!focused)}
          >
            {focused ? <ShrinkIcon /> : <ExpandIcon />}
            {focused ? "Show both" : "Focus"}
          </Button>
        )}
      </figcaption>
      <div data-pane-body className="min-h-0 flex-1">
        {children}
      </div>
    </figure>
  );
}

/**
 * A pane collapsed while the other is focused: a slim strip with its name (upright beside a pane,
 * across above or below one) that shows both drawings again.
 */
function PaneStrip({ title, vertical, onShow }: { title: string; vertical: boolean; onShow: () => void }) {
  return (
    <button
      type="button"
      onClick={onShow}
      aria-label={`Show ${title.toLowerCase()} again`}
      title="Show both drawings"
      style={vertical ? { width: STRIP_SIZE } : { height: STRIP_SIZE }}
      className={cn(
        "flex min-h-0 min-w-0 items-center justify-center gap-2 overflow-hidden rounded-xl border bg-card text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
        vertical ? "h-full flex-col py-3" : "w-full px-3",
      )}
    >
      <ExpandIcon className="size-3.5 shrink-0" aria-hidden />
      <span className={cn("whitespace-nowrap", vertical && "[writing-mode:vertical-rl]")}>{title}</span>
    </button>
  );
}

function EmptyDesign() {
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="flex max-w-xs flex-col items-center gap-2 text-center">
        <PenLineIcon className="size-5 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">Nothing was drawn in this attempt</p>
        <p className="text-[13px] text-muted-foreground">
          Compare your notes with the reference instead, or start an attempt from this one with
          &ldquo;Edit as new attempt&rdquo; to sketch the design.
        </p>
      </div>
    </div>
  );
}

/**
 * The attempt's drawing next to the reference architecture, both read-only and opened at a legible
 * size. Side by side or stacked (the owner's last choice; at first side by side wherever the
 * reference reads well there, see initialLayout); either pane can be focused, taking the whole
 * section while the other collapses to a strip (also remembered); and expandable to the whole
 * window, where a focused pane fills it.
 */
export function DiagramCompare({ scene, graph }: { scene: StoredScene | null; graph: Graph }) {
  const headingId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // Null until the section is measured: the editors mount once the layout is known.
  const [layout, setLayout] = useState<Layout | null>(null);
  const [focus, setFocus] = useState<Focus>(null);
  const [expanded, setExpanded] = useState(false);
  // The reference's direction for its pane's size (see directionForBox).
  const [direction, setDirection] = useState<Direction | null>(null);
  const sizes = useMemo(() => drawingSizes(graph), [graph]);
  const geometries = useMemo(
    () => ({ LR: referenceGeometry(graph, "LR"), TB: referenceGeometry(graph, "TB") }),
    [graph],
  );
  const hasDrawing = hasDrawnElements(scene?.elements);

  const onReferenceResize = useCallback(
    (box: Size) => {
      if (box.width > 0 && box.height > 0) setDirection(directionForBox(graph.direction, sizes, box));
    },
    [graph.direction, sizes],
  );
  // The reference opens from its layout (the drawing is built from the same one).
  const referenceViewFor = useCallback<ViewFor>(
    (viewport) => (direction ? referenceView(geometries[direction], viewport) : null),
    [direction, geometries],
  );
  // The owner's design opens whole wherever its labels stay legible, whatever the reference's scale.
  const designViewFor = useCallback<ViewFor>((viewport, bounds) => designView(bounds, viewport), []);

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || layout) return;
    const observer = new ResizeObserver(() => {
      const width = grid.clientWidth;
      const paneHeight = grid.querySelector<HTMLElement>("[data-pane-body]")?.clientHeight ?? 0;
      // Not laid out (a hidden page): decide once it is.
      if (width === 0) return;
      setLayout(
        readStoredLayout() ?? initialLayout(graph.direction, sizes, geometries, { width, paneHeight, gap: PANE_GAP }),
      );
      setFocus(readStoredFocus());
    });
    observer.observe(grid);
    return () => observer.disconnect();
  }, [layout, graph.direction, sizes, geometries]);

  // Leaving the page (Next keeps it hidden for Back) closes the full view.
  useLayoutEffect(() => () => setExpanded(false), []);

  const designSource = useCallback<SceneSource>(
    async () => ({ ...(initialSceneData(scene) as ExcalidrawInitialDataState), scrollToContent: true }),
    [scene],
  );

  // The full view is modal: the page behind it is inert and does not scroll, Escape closes it, and
  // focus goes back to its toggle.
  useEffect(() => {
    const section = sectionRef.current;
    const toggle = toggleRef.current;
    if (!expanded || !section) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setExpanded(false);
    };
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    const restoreInert = inertOutside(section);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      root.style.overflow = overflow;
      restoreInert();
      document.removeEventListener("keydown", onKeyDown);
      const focused = document.activeElement;
      if (!focused || focused === document.body || section.contains(focused)) toggle?.focus();
    };
  }, [expanded]);

  function changeFocus(next: Focus) {
    setFocus(next);
    store(FOCUS_STORAGE_KEY, next ?? "");
  }

  const stacked = layout === "stacked";
  // Before the layout is known both panes show, so the first measurement sees an unfocused pane.
  const shown = layout ? focus : null;
  const paneHeight = expanded ? "min-h-0" : PANE_HEIGHT;
  // In the full view a focused pane takes the whole window: no strip (its "Show both" brings the
  // other pane back).
  const gridLayout = !shown
    ? cn(stacked ? "grid-cols-1" : "grid-cols-2", expanded && stacked && "grid-rows-2")
    : expanded
      ? "grid-cols-1 grid-rows-1"
      : stacked
        ? "grid-cols-1"
        : shown === "design"
          ? "grid-cols-[minmax(0,1fr)_auto]"
          : "grid-cols-[auto_minmax(0,1fr)]";
  const onFocusChange = (pane: Exclude<Focus, null>) =>
    layout ? (focused: boolean) => changeFocus(focused ? pane : null) : null;
  const strip = (title: string) =>
    expanded ? null : <PaneStrip title={title} vertical={!stacked} onShow={() => changeFocus(null)} />;

  const designPane =
    shown === "reference" ? (
      strip("Your design")
    ) : (
      <Pane
        title="Your design"
        focused={shown === "design"}
        onFocusChange={onFocusChange("design")}
        className={paneHeight}
      >
        {!hasDrawing ? (
          <EmptyDesign />
        ) : layout ? (
          <ReadOnlyCanvas
            source={designSource}
            sourceKey="design"
            viewFor={designViewFor}
            viewKey="design"
            wheelScrollsPage={!expanded}
          />
        ) : (
          <CanvasMessage>Loading diagram…</CanvasMessage>
        )}
      </Pane>
    );
  const referencePane =
    shown === "design" ? (
      strip("Reference")
    ) : (
      <Pane
        title="Reference"
        caption={graph.title}
        focused={shown === "reference"}
        onFocusChange={onFocusChange("reference")}
        className={paneHeight}
      >
        {layout ? (
          <ReferenceCanvas
            graph={graph}
            direction={direction}
            viewFor={referenceViewFor}
            wheelScrollsPage={!expanded}
            onResize={onReferenceResize}
          />
        ) : (
          <CanvasMessage>Loading diagram…</CanvasMessage>
        )}
      </Pane>
    );

  return (
    <section
      ref={sectionRef}
      aria-labelledby={headingId}
      role={expanded ? "dialog" : undefined}
      aria-modal={expanded || undefined}
      className={cn("flex flex-col", expanded ? "fixed inset-0 z-50 gap-2 bg-background p-2" : "gap-3")}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col">
          <h2 id={headingId} className="text-sm font-medium">
            Your design and the reference
          </h2>
          <p className="text-xs text-muted-foreground">
            {expanded
              ? "Scroll or drag to pan, pinch or Ctrl + scroll to zoom. Esc to close."
              : "Drag to pan, pinch or Ctrl + scroll to zoom. Focus gives one drawing the whole width."}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <ToggleGroup
            aria-label="Layout"
            variant="outline"
            size="sm"
            spacing={0}
            value={layout ? [layout] : []}
            onValueChange={([next]) => {
              // Pressing the active option again empties the group; keep the current layout.
              if (!next) return;
              setLayout(next as Layout);
              store(LAYOUT_STORAGE_KEY, next);
            }}
          >
            {LAYOUTS.map(({ value, label, icon: Icon }) => (
              <ToggleGroupItem key={value} value={value} className="gap-1.5 px-2.5 aria-pressed:bg-muted">
                <Icon />
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button
            ref={toggleRef}
            variant="outline"
            size="sm"
            aria-pressed={expanded}
            title={shown ? "Show the focused drawing over the whole window" : "Show both drawings over the whole window"}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
            {expanded ? "Close full view" : "Full view"}
          </Button>
        </div>
      </div>

      <div ref={gridRef} className={cn("grid", gridLayout, expanded ? "min-h-0 flex-1 gap-2" : "gap-3")}>
        {designPane}
        {referencePane}
      </div>
    </section>
  );
}
