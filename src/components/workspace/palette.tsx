"use client";

import { ArrowUpRightIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CATEGORY_STYLE, shapeFor } from "@/lib/canvas/styles";
import { cn } from "@/lib/utils";
import { newComponentSize, newComponentSkeleton } from "@/lib/workspace/new-component";
import { groupPalette, type PaletteEntry } from "@/lib/workspace/palette";
import {
  dropPosition,
  insertionPoint,
  revealScrollX,
  viewportCenter,
  visibleBounds,
  visibleLeftEdge,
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

/** How long the view takes to move a dropped shape out from under the properties panel. */
const REVEAL_MS = 200;

/** Drag data naming the dragged component, read by the canvas drop handler below. */
const COMPONENT_DRAG_TYPE = "application/x-sdl-component";

function Swatch({ component }: { component: PaletteComponent }) {
  const ellipse = shapeFor(component.category) === "ellipse";
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-5 shrink-0 place-items-center border border-[#1e1e1e]/70 text-[#1e1e1e] [&_svg]:size-3",
        ellipse ? "rounded-full" : "rounded-[5px]",
        DARK_CANVAS_FILTER,
      )}
      style={{ backgroundColor: CATEGORY_STYLE[component.category].background }}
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

/**
 * Adds a component in the middle of the visible canvas right of the properties panel, clear of
 * everything drawn, inside the view where there is room.
 */
function insertAtCenter(canvas: CanvasHandle, component: PaletteComponent): void {
  const appState = canvas.api.getAppState();
  const at = insertionPoint(
    viewportCenter(appState, PROPERTIES_PANEL_INSET),
    newComponentSize(component),
    canvas.api.getSceneElements(),
    {
      minX: visibleLeftEdge(appState, PROPERTIES_PANEL_INSET),
      visible: visibleBounds(appState, PROPERTIES_PANEL_INSET),
    },
  );
  insert(canvas, component, at);
}

/** Moves the view sideways to `scrollX`, briefly animated (a view change: nothing to undo). */
function panTo({ api, lib }: CanvasHandle, scrollX: number): void {
  const from = api.getAppState().scrollX;
  const set = (x: number) => api.updateScene({ appState: { scrollX: x }, captureUpdate: lib.CaptureUpdateAction.NEVER });
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    set(scrollX);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / REVEAL_MS);
    set(from + (scrollX - from) * (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Adds a component where it was dropped, centred on the pointer (moved only off something already
 * there). Dropped where the properties panel (shown for the new, selected shape) would cover it, the
 * view moves just enough to show it instead.
 */
function insertAtPointer(canvas: CanvasHandle, component: PaletteComponent, event: globalThis.DragEvent): void {
  const appState = canvas.api.getAppState();
  const at = dropPosition(
    canvas.lib.viewportCoordsToSceneCoords(event, appState),
    newComponentSize(component),
    canvas.api.getSceneElements(),
  );
  insert(canvas, component, at);
  const scrollX = revealScrollX(at.x, appState, PROPERTIES_PANEL_INSET);
  if (scrollX !== null) panTo(canvas, scrollX);
}

/** Drag data that makes Excalidraw drop the component as a library item, centred on the pointer. */
function libraryDragData({ lib }: CanvasHandle, component: PaletteComponent): [type: string, data: string] {
  const elements = lib.convertToExcalidrawElements([newComponentSkeleton(component, { x: 0, y: 0 })]);
  return [
    lib.MIME_TYPES.excalidrawlib,
    lib.serializeLibraryAsJSON([{ id: component.id, status: "published", created: Date.now(), elements }]),
  ];
}

/**
 * The component palette beside the canvas: the fixed components grouped by category, searchable by
 * name, alias, example product, category or description, best hits first. Drag one onto the canvas
 * to drop it there, or click it to add it in the middle of the view, clear of what is drawn; either
 * way it shows right of Excalidraw's properties panel. The hover card links to the component's page
 * in the library. `hidden` takes it off the screen, keeping its search for when it comes back.
 */
export function Palette({
  components,
  canvas,
  hidden = false,
}: {
  components: PaletteComponent[];
  canvas: CanvasHandle | null;
  hidden?: boolean;
}) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => groupPalette(components, query), [components, query]);
  const first = groups[0]?.items[0];
  const headingId = useId();

  // Drops are placed here rather than by Excalidraw (which would leave them under its panel at the left
  // edge). Capture phase: the event never reaches Excalidraw's own drop handler.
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

  return (
    <aside
      aria-label="Components"
      className={cn("flex h-full w-44 shrink-0 flex-col border-l bg-background", hidden && "hidden")}
    >
      <div className="border-b p-2">
        <InputGroup className="h-7">
          <InputGroupAddon>
            <SearchIcon className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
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
          {groups.map((group) => (
            <section key={group.category} aria-labelledby={`${headingId}-${group.category}`}>
              <h3
                id={`${headingId}-${group.category}`}
                className="px-3 pt-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase"
              >
                {group.label}
              </h3>
              <ul className="px-1.5">
                {group.items.map((component) => (
                  <li key={component.id}>
                    <Tooltip>
                      <TooltipTrigger
                        delay={500}
                        render={
                          <button
                            type="button"
                            draggable={canvas !== null}
                            aria-disabled={canvas === null}
                            data-component-id={component.id}
                            onDragStart={(e) => startDrag(component, e)}
                            onClick={(e) => add(component, e)}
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
                ))}
              </ul>
            </section>
          ))}
          {groups.length === 0 && (
            <p className="px-3 pt-4 text-[13px] text-muted-foreground">No component matches “{query.trim()}”.</p>
          )}
        </div>
      </ScrollArea>

      <p className="border-t px-3 py-2 text-[11px] leading-4 text-muted-foreground">
        Drag onto the canvas, or click to add in the middle.
      </p>
    </aside>
  );
}
