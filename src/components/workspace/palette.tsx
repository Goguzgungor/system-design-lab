"use client";

import { ArrowUpRightIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState, type DragEvent, type MouseEvent, type ReactNode, type Ref } from "react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { componentLook } from "@/lib/canvas/styles";
import { cn } from "@/lib/utils";
import { newComponentSize, newComponentSkeleton } from "@/lib/workspace/new-component";
import { groupPalette, searchPalette, type PaletteEntry } from "@/lib/workspace/palette";
import {
  dropPosition,
  insertionPoint,
  revealScroll,
  shrinkBounds,
  viewportCenter,
  visibleBounds,
  type Point,
} from "@/lib/workspace/scene";
import type { CanvasHandle } from "./canvas";

export interface PaletteComponent extends PaletteEntry {
  /** The lucide icon, rendered on the server. */
  icon: ReactNode;
}

/** Excalidraw's own dark mode filter, so swatches match the shapes on a dark canvas. */
const DARK_CANVAS_FILTER = "dark:[filter:invert(93%)_hue-rotate(180deg)]";

/**
 * Screen pixels from the canvas's left edge that Excalidraw's properties panel covers while a shape is
 * selected or a tool is active (its 200 px island plus margins). A new shape is selected, so it is
 * shown right of it, where it can be clicked, renamed and connected.
 */
const PROPERTIES_PANEL_INSET = 240;

/** Screen pixels from the canvas's top edge that Excalidraw's toolbar covers. */
const TOOLBAR_INSET = 64;

/** Room (screen pixels) kept between a component added by a click and the edges of the view. */
const REVEAL_MARGIN = 20;

/** How long the view takes to move to show a new shape. */
const REVEAL_MS = 200;

/** Drag data naming the dragged component, read by the canvas drop handler below. */
const COMPONENT_DRAG_TYPE = "application/x-sdl-component";

/** A swatch's outline, as the component's shape has it on the canvas. */
const SWATCH_OUTLINE = {
  solid: "border",
  bold: "border-2",
  dashed: "border border-dashed",
  dotted: "border border-dotted",
} as const;

/** The component as it looks on the canvas, in small: its fill, shape, corners and outline (see componentLook). */
function Swatch({ component }: { component: PaletteComponent }) {
  const look = componentLook(component.id);
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-5 shrink-0 place-items-center border-[#1e1e1e]/70 text-[#1e1e1e] [&_svg]:size-3",
        SWATCH_OUTLINE[look.outline],
        look.shape === "ellipse" ? "rounded-full" : look.corners === "sharp" ? "rounded-[1px]" : "rounded-[5px]",
        DARK_CANVAS_FILTER,
      )}
      style={{ backgroundColor: look.backgroundColor }}
    >
      {component.icon}
    </span>
  );
}

/** Adds the component with its top-left corner at `at`, selected, as one undoable step. */
function insert({ api, lib }: CanvasHandle, component: PaletteComponent, at: Point): void {
  const added = lib.convertToExcalidrawElements([newComponentSkeleton(component, at)]);
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...added],
    appState: { selectedElementIds: { [added[0].id]: true } },
    captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY,
  });
}

/** Moves the view to `to`, briefly animated (a view change: nothing to undo). */
function panTo({ api, lib }: CanvasHandle, to: { scrollX: number; scrollY: number }): void {
  const { scrollX: fromX, scrollY: fromY } = api.getAppState();
  const set = (scrollX: number, scrollY: number) =>
    api.updateScene({ appState: { scrollX, scrollY }, captureUpdate: lib.CaptureUpdateAction.NEVER });
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    set(to.scrollX, to.scrollY);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / REVEAL_MS);
    const eased = 1 - (1 - t) ** 3;
    set(fromX + (to.scrollX - fromX) * eased, fromY + (to.scrollY - fromY) * eased);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Adds a component in the middle of the visible canvas right of the properties panel, clear of
 * everything drawn, inside the view (below the toolbar, a margin from the edges) where there is room.
 * Where there is none, it goes to the nearest free spot and the view moves just enough to show it.
 */
function insertAtCenter(canvas: CanvasHandle, component: PaletteComponent): void {
  const appState = canvas.api.getAppState();
  const size = newComponentSize(component);
  const visible = visibleBounds(appState, PROPERTIES_PANEL_INSET, TOOLBAR_INSET);
  const area = shrinkBounds(visible, REVEAL_MARGIN / appState.zoom.value);
  const at = insertionPoint(viewportCenter(appState, PROPERTIES_PANEL_INSET), size, canvas.api.getSceneElements(), {
    minX: area.minX,
    visible: area,
  });
  insert(canvas, component, at);
  const bounds = { minX: at.x, minY: at.y, maxX: at.x + size.width, maxY: at.y + size.height };
  const scroll = revealScroll(bounds, appState, visible, REVEAL_MARGIN);
  if (scroll) panTo(canvas, scroll);
}

/**
 * Adds a component where it was dropped, centred on the pointer (moved only off something already
 * there). The view never moves: where Excalidraw's properties panel covers the new shape, it does.
 */
function insertAtPointer(canvas: CanvasHandle, component: PaletteComponent, event: globalThis.DragEvent): void {
  const appState = canvas.api.getAppState();
  const at = dropPosition(
    canvas.lib.viewportCoordsToSceneCoords(event, appState),
    newComponentSize(component),
    canvas.api.getSceneElements(),
  );
  insert(canvas, component, at);
}

/** Drag data that makes Excalidraw drop the component as a library item, centred on the pointer. */
function libraryDragData({ lib }: CanvasHandle, component: PaletteComponent): [type: string, data: string] {
  const elements = lib.convertToExcalidrawElements([newComponentSkeleton(component, { x: 0, y: 0 })]);
  return [
    lib.MIME_TYPES.excalidrawlib,
    lib.serializeLibraryAsJSON([{ id: component.id, status: "published", created: Date.now(), elements }]),
  ];
}

/** One component in the palette: drag it onto the canvas, or click it to add it. */
function PaletteItem({
  component,
  enabled,
  onAdd,
  onDragStart,
}: {
  component: PaletteComponent;
  enabled: boolean;
  onAdd: (event: MouseEvent) => void;
  onDragStart: (event: DragEvent) => void;
}) {
  return (
    <li>
      <Tooltip>
        <TooltipTrigger
          delay={500}
          render={
            <button
              type="button"
              draggable={enabled}
              aria-disabled={!enabled}
              data-component-id={component.id}
              onDragStart={onDragStart}
              onClick={onAdd}
              className={cn(
                "flex h-7 w-full cursor-grab items-center gap-2 rounded-md px-1.5 text-left text-[13px] outline-none select-none",
                "hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing",
                "aria-disabled:cursor-default aria-disabled:opacity-60",
              )}
            />
          }
        >
          <Swatch component={component} />
          <span className="truncate">{component.name}</span>
        </TooltipTrigger>
        <TooltipContent side="left" className="flex max-w-64 flex-col items-start gap-1 leading-5">
          <span>{component.summary}</span>
          <a
            href={`/components#${component.id}`}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-0.5 underline underline-offset-2 opacity-80 hover:opacity-100"
          >
            More in the component library
            <ArrowUpRightIcon aria-hidden className="size-3" />
          </a>
        </TooltipContent>
      </Tooltip>
    </li>
  );
}

const HEADING_CLASS = "px-3 pt-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase";

/**
 * The component palette beside the canvas: the fixed components grouped by category or, while a search
 * is typed, the matches in one list, best first (own name, then alias, example product, category and
 * description). Drag one onto the canvas to drop it there, or click it to add it in the middle of the
 * view, clear of what is drawn; either way it shows right of Excalidraw's properties panel. The hover
 * card links to the component's page in the library. `hidden` takes it off the screen, keeping its
 * search for when it comes back; `searchRef` is the search box, to move the focus to.
 */
export function Palette({
  components,
  canvas,
  hidden = false,
  ref,
  searchRef,
}: {
  components: PaletteComponent[];
  canvas: CanvasHandle | null;
  hidden?: boolean;
  ref?: Ref<HTMLElement>;
  searchRef?: Ref<HTMLInputElement>;
}) {
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const groups = useMemo(() => groupPalette(components), [components]);
  const matches = useMemo(() => (searching ? searchPalette(components, query) : []), [components, query, searching]);
  const first = searching ? matches[0] : groups[0]?.items[0];
  const headingId = useId();

  // Drops are placed here rather than by Excalidraw (which would not move one off an existing shape).
  // Capture phase: the event never reaches Excalidraw's own drop handler.
  useEffect(() => {
    if (!canvas) return;
    const byId = new Map(components.map((c) => [c.id as string, c]));
    const onDrop = (event: globalThis.DragEvent) => {
      const component = byId.get(event.dataTransfer?.getData(COMPONENT_DRAG_TYPE) ?? "");
      if (!component) return;
      event.preventDefault();
      event.stopPropagation();
      insertAtPointer(canvas, component, event);
      canvas.focus();
    };
    const target = canvas.container;
    target.addEventListener("drop", onDrop, { capture: true });
    return () => target.removeEventListener("drop", onDrop, { capture: true });
  }, [canvas, components]);

  function add(component: PaletteComponent, event?: MouseEvent) {
    if (!canvas) return;
    insertAtCenter(canvas, component);
    // After a pointer click, keys like Delete or arrows should go to the canvas; keyboard users stay here.
    if (event && event.detail > 0) canvas.focus();
  }

  function startDrag(component: PaletteComponent, event: DragEvent) {
    if (!canvas) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(COMPONENT_DRAG_TYPE, component.id);
    // Lets Excalidraw take the drop should it ever reach it.
    event.dataTransfer.setData(...libraryDragData(canvas, component));
    event.dataTransfer.effectAllowed = "copy";
  }

  const item = (component: PaletteComponent) => (
    <PaletteItem
      key={component.id}
      component={component}
      enabled={canvas !== null}
      onAdd={(e) => add(component, e)}
      onDragStart={(e) => startDrag(component, e)}
    />
  );

  return (
    <aside
      ref={ref}
      aria-label="Components"
      className={cn("flex h-full w-44 shrink-0 flex-col border-l bg-background", hidden && "hidden")}
    >
      <div className="border-b p-2">
        <InputGroup className="h-7">
          <InputGroupAddon>
            <SearchIcon className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            aria-label="Search components"
            placeholder="Search components"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && first) {
                e.preventDefault();
                add(first);
              } else if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
              }
            }}
            className="text-[13px] md:text-[13px]"
          />
          {query && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => setQuery("")}>
                <XIcon />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="pb-2">
          {searching ? (
            matches.length > 0 ? (
              <section aria-labelledby={`${headingId}-matches`}>
                <h3 id={`${headingId}-matches`} className={HEADING_CLASS}>
                  Best matches
                </h3>
                <ul className="px-1.5">{matches.map(item)}</ul>
              </section>
            ) : (
              <p className="px-3 pt-4 text-[13px] text-muted-foreground">No component matches “{query.trim()}”.</p>
            )
          ) : (
            groups.map((group) => (
              <section key={group.category} aria-labelledby={`${headingId}-${group.category}`}>
                <h3 id={`${headingId}-${group.category}`} className={HEADING_CLASS}>
                  {group.label}
                </h3>
                <ul className="px-1.5">{group.items.map(item)}</ul>
              </section>
            ))
          )}
        </div>
      </ScrollArea>

      <p className="border-t px-3 py-2 text-[11px] leading-4 text-muted-foreground">
        Drag onto the canvas, or click to add in the middle.
      </p>
    </aside>
  );
}
