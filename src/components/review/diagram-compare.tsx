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
  Maximize2Icon,
  Minimize2Icon,
  MinusIcon,
  PenLineIcon,
  PlusIcon,
  Rows2Icon,
  ScanIcon,
  type LucideIcon,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { drawingSizes } from "@/components/diagram/fit";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useResolvedTheme } from "@/hooks/use-theme";
import type { StoredScene } from "@/lib/attempts/types";
import { referenceSkeletons, type Direction } from "@/lib/canvas/layout";
import { loadExcalidraw, type ExcalidrawModule } from "@/lib/canvas/load-excalidraw";
import type { Graph } from "@/lib/content/schema";
import { directionForBox, type Size } from "@/lib/review/reference-direction";
import { cn } from "@/lib/utils";
import { initialSceneData, viewportCenter } from "@/lib/workspace/scene";

type Layout = "side-by-side" | "stacked";

const LAYOUTS: { value: Layout; label: string; icon: LucideIcon }[] = [
  { value: "side-by-side", label: "Side by side", icon: Columns2Icon },
  { value: "stacked", label: "Stacked", icon: Rows2Icon },
];

/** A fitted drawing covers this share of its pane, and is never enlarged past 100 %. */
const FIT_COVERAGE = 0.92;
const FIT_MAX_ZOOM = 1;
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

/** Builds a view's scene once Excalidraw has loaded (its element helpers need the module). */
type SceneSource = (lib: ExcalidrawModule) => Promise<ExcalidrawInitialDataState>;

type ViewerProps = Pick<ExcalidrawProps, "theme" | "onChange"> & {
  source: SceneSource;
  onApi: (api: ExcalidrawImperativeAPI) => void;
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
          excalidrawAPI={onApi}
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

/**
 * A read-only Excalidraw view of one scene, fitted to its frame when it loads and whenever the frame
 * changes size. While `wheelScrollsPage` is set, a plain vertical wheel scrolls the page instead of
 * panning the drawing (drag pans; pinch or Ctrl/Cmd + wheel zooms).
 */
function ReadOnlyCanvas({
  source,
  sourceKey,
  wheelScrollsPage,
  onResize,
}: {
  /** Null while the scene cannot be built yet. */
  source: SceneSource | null;
  /** A new key replaces the view with a fresh one built from `source`. */
  sourceKey: string;
  wheelScrollsPage: boolean;
  onResize?: (size: Size) => void;
}) {
  const theme = useResolvedTheme();
  const frameRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  // Set when the view should be fitted as soon as Excalidraw knows the frame's current size.
  const needsFitRef = useRef(true);
  const onResizeRef = useRef(onResize);
  useEffect(() => {
    onResizeRef.current = onResize;
  }, [onResize]);

  const fit = useCallback((animate: boolean) => {
    const api = apiRef.current;
    if (!api || api.getSceneElements().length === 0) return;
    api.scrollToContent(undefined, {
      fitToViewport: true,
      viewportZoomFactor: FIT_COVERAGE,
      maxZoom: FIT_MAX_ZOOM,
      animate,
    });
  }, []);

  const sizeMatches = useCallback((state: Pick<AppState, "width" | "height">) => {
    const frame = frameRef.current?.getBoundingClientRect();
    return !!frame && Math.abs(frame.width - state.width) < 1 && Math.abs(frame.height - state.height) < 1;
  }, []);

  // Excalidraw re-measures its container on resize; the fit waits for that so it uses the new size.
  const onChange = useCallback<NonNullable<ExcalidrawProps["onChange"]>>(
    (elements, appState) => {
      if (!needsFitRef.current || elements.length === 0 || !sizeMatches(appState)) return;
      needsFitRef.current = false;
      fit(false);
    },
    [fit, sizeMatches],
  );

  const onApi = useCallback((api: ExcalidrawImperativeAPI) => {
    apiRef.current = api;
    needsFitRef.current = true;
  }, []);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      onResizeRef.current?.({ width, height });
      needsFitRef.current = true;
      // Already measured by Excalidraw (no change event will follow): fit now.
      const api = apiRef.current;
      if (api && !api.getAppState().isLoading && sizeMatches(api.getAppState())) {
        needsFitRef.current = false;
        fit(false);
      }
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [fit, sizeMatches]);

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
        replace them.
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
        <ViewButton label="Fit to view" icon={ScanIcon} onClick={() => fit(true)} />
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

/** The reference graph, laid out in the direction that shows it largest in its pane. */
function ReferenceCanvas({ graph, wheelScrollsPage }: { graph: Graph; wheelScrollsPage: boolean }) {
  const sizes = useMemo(() => drawingSizes(graph), [graph]);
  const [direction, setDirection] = useState<Direction | null>(null);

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
      wheelScrollsPage={wheelScrollsPage}
      onResize={(box) => {
        if (box.width > 0 && box.height > 0) setDirection(directionForBox(graph.direction, sizes, box));
      }}
    />
  );
}

function Pane({
  title,
  caption,
  className,
  children,
}: {
  title: string;
  caption?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <figure className={cn("flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-card", className)}>
      <figcaption className="flex h-9 shrink-0 items-baseline gap-2 border-b px-3 pt-2.5 text-[13px]">
        <span className="font-medium">{title}</span>
        {caption && <span className="min-w-0 truncate text-xs text-muted-foreground">{caption}</span>}
      </figcaption>
      <div className="min-h-0 flex-1">{children}</div>
    </figure>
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
 * The attempt's drawing next to the reference architecture, both read-only. Side by side or
 * stacked, and expandable to the whole window for a closer look.
 */
export function DiagramCompare({ scene, graph }: { scene: StoredScene | null; graph: Graph }) {
  const headingId = useId();
  const [layout, setLayout] = useState<Layout>("side-by-side");
  const [expanded, setExpanded] = useState(false);
  const hasDrawing = (scene?.elements.length ?? 0) > 0;

  // Leaving the page (Next keeps it hidden for Back) closes the full view.
  useLayoutEffect(() => () => setExpanded(false), []);

  const designSource = useCallback<SceneSource>(
    async () => ({ ...(initialSceneData(scene) as ExcalidrawInitialDataState), scrollToContent: true }),
    [scene],
  );

  // The expanded view covers the page: Escape leaves it and the page behind it stays put.
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setExpanded(false);
    };
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      root.style.overflow = overflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [expanded]);

  const paneHeight = expanded
    ? "min-h-0"
    : layout === "side-by-side"
      ? "h-[clamp(22rem,64vh,40rem)]"
      : "h-[clamp(20rem,54vh,34rem)]";

  return (
    <section
      aria-labelledby={headingId}
      className={cn("flex flex-col gap-3", expanded && "fixed inset-0 z-50 bg-background p-4")}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col">
          <h2 id={headingId} className="text-sm font-medium">
            Your design and the reference
          </h2>
          <p className="text-xs text-muted-foreground">
            {expanded
              ? "Scroll or drag to pan. Pinch or Ctrl + scroll to zoom. Esc to close."
              : "Drag to pan. Pinch or Ctrl + scroll to zoom."}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <ToggleGroup
            aria-label="Layout"
            variant="outline"
            size="sm"
            spacing={0}
            value={[layout]}
            onValueChange={([next]) => {
              // Pressing the active option again empties the group; keep the current layout.
              if (next) setLayout(next as Layout);
            }}
          >
            {LAYOUTS.map(({ value, label, icon: Icon }) => (
              <ToggleGroupItem key={value} value={value} className="gap-1.5 px-2.5 aria-pressed:bg-muted">
                <Icon />
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button variant="outline" size="sm" aria-pressed={expanded} onClick={() => setExpanded((open) => !open)}>
            {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
            {expanded ? "Close full view" : "Full view"}
          </Button>
        </div>
      </div>

      <div
        className={cn(
          "grid gap-3",
          layout === "side-by-side" ? "grid-cols-2" : "grid-cols-1",
          expanded && "min-h-0 flex-1",
          expanded && layout === "stacked" && "grid-rows-2",
        )}
      >
        <Pane title="Your design" className={paneHeight}>
          {hasDrawing ? (
            <ReadOnlyCanvas source={designSource} sourceKey="design" wheelScrollsPage={!expanded} />
          ) : (
            <EmptyDesign />
          )}
        </Pane>
        <Pane title="Reference" caption={graph.title} className={paneHeight}>
          <ReferenceCanvas graph={graph} wheelScrollsPage={!expanded} />
        </Pane>
      </div>
    </section>
  );
}
