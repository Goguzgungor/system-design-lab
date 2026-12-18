"use client";

import type { ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import {
  Columns2Icon,
  ExpandIcon,
  Maximize2Icon,
  Minimize2Icon,
  PenLineIcon,
  Rows2Icon,
  ShrinkIcon,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { directionForBox, drawingSizes, type Size } from "@/components/diagram/fit";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { StoredScene } from "@/lib/attempts/types";
import { referenceSkeletons, type Direction } from "@/lib/canvas/layout";
import type { Graph } from "@/lib/content/schema";
import { hasDrawnElements } from "@/lib/review/empty-attempt";
import { cn } from "@/lib/utils";
import { initialSceneData } from "@/lib/workspace/scene";
import {
  designView,
  initialLayout,
  referenceGeometry,
  referenceView,
  restoredFocus,
  STRIP_SIZE,
  type Focus,
  type Layout,
} from "./compare-view";
import { CanvasMessage, ReadOnlyCanvas, type LegibleViewFor, type Place, type SceneSource } from "./read-only-canvas";
import { contentBoxes, labelSize, sceneFlow, sceneGraph } from "./scene-graph";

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

/**
 * The reference graph, drawn in `direction` (chosen by the parent from this pane's size) and opened
 * at the start of its flow.
 */
function ReferenceCanvas({
  graph,
  direction,
  legibleViewFor,
  wheelScrollsPage,
  place,
  onPlaceChange,
  onResize,
}: {
  graph: Graph;
  /** Null until the pane is measured. */
  direction: Direction | null;
  legibleViewFor: LegibleViewFor;
  wheelScrollsPage: boolean;
  place: Place | null;
  onPlaceChange: (place: Place) => void;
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
      legibleViewFor={legibleViewFor}
      viewKey={direction ?? ""}
      wheelScrollsPage={wheelScrollsPage}
      name="the reference"
      place={place}
      onPlaceChange={onPlaceChange}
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
  // Where each pane was when it last went (another pane focused): it opens there again.
  const [places, setPlaces] = useState<{ design: Place | null; reference: Place | null }>({
    design: null,
    reference: null,
  });
  const keepDesignPlace = useCallback((place: Place) => setPlaces((all) => ({ ...all, design: place })), []);
  const keepReferencePlace = useCallback((place: Place) => setPlaces((all) => ({ ...all, reference: place })), []);
  const sizes = useMemo(() => drawingSizes(graph), [graph]);
  const geometries = useMemo(
    () => ({ LR: referenceGeometry(graph, "LR"), TB: referenceGeometry(graph, "TB") }),
    [graph],
  );
  const hasDrawing = hasDrawnElements(scene?.elements);

  const onReferenceResize = useCallback(
    (box: Size) => {
      if (box.width > 0 && box.height > 0) {
        setDirection((current) => directionForBox(graph.direction, sizes, box, current ?? graph.direction));
      }
    },
    [graph.direction, sizes],
  );
  // The reference opens from its layout (the drawing is built from the same one).
  const referenceViewFor = useCallback<LegibleViewFor>(
    (viewport) => (direction ? referenceView(geometries[direction], viewport) : null),
    [direction, geometries],
  );
  // The owner's design opens whole wherever its own labels stay legible, whatever the reference's
  // scale; else legible at the start of its flow, showing as much of it as that allows.
  const designViewFor = useCallback<LegibleViewFor>(
    (viewport, bounds, elements) =>
      designView(bounds, viewport, {
        labelSize: labelSize(elements),
        flow: sceneFlow(sceneGraph(elements)),
        content: contentBoxes(elements),
      }),
    [],
  );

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
      setFocus(restoredFocus(readStoredFocus(), hasDrawing));
    });
    observer.observe(grid);
    return () => observer.disconnect();
  }, [layout, graph.direction, sizes, geometries, hasDrawing]);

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
            legibleViewFor={designViewFor}
            viewKey="design"
            wheelScrollsPage={!expanded}
            name="your design"
            place={places.design}
            onPlaceChange={keepDesignPlace}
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
            legibleViewFor={referenceViewFor}
            wheelScrollsPage={!expanded}
            place={places.reference}
            onPlaceChange={keepReferencePlace}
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
            {expanded ? "Scroll or drag to pan" : "Drag to pan"}, pinch or Ctrl + scroll to zoom. Hover a box to see
            its connections; click one to follow it. Components lists every box; Focus gives one drawing the whole
            width.{expanded && " Esc to close."}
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
