"use client";

import { SearchIcon, XIcon } from "lucide-react";
import { useMemo, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { componentSkeleton } from "@/lib/canvas/skeletons";
import { CATEGORY_STYLE, shapeFor, SIZE_FOR } from "@/lib/canvas/styles";
import { cn } from "@/lib/utils";
import { groupPalette, type PaletteEntry } from "@/lib/workspace/palette";
import { insertionPoint, viewportCenter } from "@/lib/workspace/scene";
import type { CanvasHandle } from "./canvas";

export interface PaletteComponent extends PaletteEntry {
  /** The lucide icon, rendered on the server. */
  icon: ReactNode;
}

/** Excalidraw's own dark mode filter, so swatches match the shapes on a dark canvas. */
const DARK_CANVAS_FILTER = "dark:[filter:invert(93%)_hue-rotate(180deg)]";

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

/** Adds a component to the middle of the visible canvas, selected, as one undoable step. */
function insertAtCenter({ api, lib }: CanvasHandle, component: PaletteComponent): void {
  const appState = api.getAppState();
  const size = SIZE_FOR(shapeFor(component.category));
  const at = insertionPoint(viewportCenter(appState), size, api.getSceneElements());
  const added = lib.convertToExcalidrawElements([componentSkeleton(component, at)]);
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...added],
    appState: { selectedElementIds: { [added[0].id]: true } },
    captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY,
  });
}

/** Drag data that makes Excalidraw drop the component as a library item, centred on the pointer. */
function libraryDragData({ lib }: CanvasHandle, component: PaletteComponent): [type: string, data: string] {
  const elements = lib.convertToExcalidrawElements([componentSkeleton(component, { x: 0, y: 0 })]);
  return [
    lib.MIME_TYPES.excalidrawlib,
    lib.serializeLibraryAsJSON([{ id: component.id, status: "published", created: Date.now(), elements }]),
  ];
}

/**
 * The component palette beside the canvas: the fixed components grouped by category, searchable by
 * name, alias, example product or category. Drag one onto the canvas (Excalidraw drops it as a library
 * item at the pointer) or click it to add it in the middle of the view.
 */
export function Palette({ components, canvas }: { components: PaletteComponent[]; canvas: CanvasHandle | null }) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => groupPalette(components, query), [components, query]);
  const first = groups[0]?.items[0];

  function add(component: PaletteComponent, event?: MouseEvent) {
    if (!canvas) return;
    insertAtCenter(canvas, component);
    // After a pointer click, keys like Delete or arrows should go to the canvas; keyboard users stay here.
    if (event && event.detail > 0) {
      document.querySelector<HTMLElement>('[data-slot="canvas"] .excalidraw-container')?.focus();
    }
  }

  function startDrag(component: PaletteComponent, event: DragEvent) {
    if (!canvas) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(...libraryDragData(canvas, component));
    event.dataTransfer.effectAllowed = "copy";
  }

  return (
    <aside aria-label="Components" className="flex h-full w-52 shrink-0 flex-col border-l bg-background">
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
            <section key={group.category} aria-labelledby={`palette-${group.category}`}>
              <h3
                id={`palette-${group.category}`}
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
                      <TooltipContent side="left" className="max-w-64 leading-5">
                        {component.summary}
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
