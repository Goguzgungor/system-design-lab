"use client";

import type { BinaryFiles } from "@excalidraw/excalidraw/types";
import { Maximize2Icon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useResolvedTheme } from "@/hooks/use-theme";
import { withBadges } from "@/lib/canvas/badges";
import { LABEL_FONT_SIZE, referenceSkeletons, type Direction } from "@/lib/canvas/layout";
import { loadExcalidraw } from "@/lib/canvas/load-excalidraw";
import { parseGraphBlock } from "@/lib/content/graph";
import type { Graph } from "@/lib/content/schema";
import type { ResolvedTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { drawingSizes, EXPORT_PADDING, INLINE_MIN_SCALE, inlineDirection, inlineScale } from "./fit";

/** Opened larger, labels render at least this large: below it the dialog scrolls instead of shrinking. */
const EXPANDED_MIN_SCALE = 14 / LABEL_FONT_SIZE;
/** Column width assumed for the placeholder until the real one is measured. */
const ASSUMED_COLUMN_WIDTH = 960;

interface RenderedSvg {
  markup: string;
  width: number;
  height: number;
}

type ParsedGraph = { graph: Graph; errors?: undefined } | { graph?: undefined; errors: string[] };

function parse(graph: Graph | string): ParsedGraph {
  if (typeof graph !== "string") return { graph };
  const result = parseGraphBlock(graph, 2);
  return result.value ? { graph: result.value } : { errors: result.errors };
}

async function renderSvg(graph: Graph, direction: Direction, theme: ResolvedTheme): Promise<RenderedSvg> {
  const [{ convertToExcalidrawElements, exportToSvg }] = await Promise.all([
    loadExcalidraw(),
    // Excalifont comes from an @font-face in globals.css. Loading it first makes the label
    // measurement (and wrapping) inside convertToExcalidrawElements match the rendered text.
    document.fonts.load("16px Excalifont"),
  ]);
  // Component shapes carry their badges (see withBadges).
  const { elements, files } = withBadges(convertToExcalidrawElements(referenceSkeletons(graph, { direction })));
  const svg = await exportToSvg({
    elements: elements as Parameters<typeof exportToSvg>[0]["elements"],
    appState: { exportBackground: false, exportWithDarkMode: theme === "dark" },
    files: files as BinaryFiles,
    exportPadding: EXPORT_PADDING,
    // The SVG is inlined into the page, so it uses the page's Excalifont: no font download from
    // Excalidraw's CDN and no subsetting worker (which cannot start under a bundler).
    skipInliningFonts: true,
  });
  const width = Number(svg.getAttribute("width"));
  const height = Number(svg.getAttribute("height"));
  // Sized by CSS from the viewBox.
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  return { markup: svg.outerHTML, width, height };
}

/** Fits the available width, never upscaled, never below `minScale` (the container scrolls then). */
function sizeStyle(width: number, height: number, minScale = 0): CSSProperties {
  return {
    width: "100%",
    maxWidth: `${width}px`,
    ...(minScale > 0 ? { minWidth: `${Math.round(width * minScale)}px` } : {}),
    aspectRatio: `${width} / ${height}`,
  };
}

/**
 * Read-only reference diagram for a `graph` block, drawn in Excalidraw's hand-drawn style and
 * following the app theme. Inline it fits the column with labels at 11px or more: a wide LR graph
 * is laid out top-to-bottom when that keeps it readable, and as a last resort the drawing scrolls
 * sideways. "Enlarge" (or a click on the drawing) opens it larger. A YAML string is validated
 * first; invalid input shows the validation errors instead.
 */
export function GraphDiagram({ graph, className }: { graph: Graph | string; className?: string }) {
  const parsed = useMemo(() => parse(graph), [graph]);
  if (!parsed.graph) return <DiagramError className={className} details={parsed.errors} />;
  return <Diagram graph={parsed.graph} className={className} />;
}

type RenderState =
  | { graph: Graph; svg: RenderedSvg; error?: undefined }
  | { graph: Graph; svg?: undefined; error: string };

function Diagram({ graph, className }: { graph: Graph; className?: string }) {
  const theme = useResolvedTheme();
  const frameRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState<number | null>(null);
  const [state, setState] = useState<RenderState | null>(null);
  const [expanded, setExpanded] = useState(false);
  const sizes = useMemo(() => drawingSizes(graph), [graph]);
  const measured = available !== null;
  const column = available ?? ASSUMED_COLUMN_WIDTH;
  const direction = inlineDirection(graph.direction, sizes, column);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(([entry]) => setAvailable(Math.floor(entry.contentRect.width)));
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // Drawn once the column is measured, so it is not drawn twice in different directions.
    if (!measured) return;
    let cancelled = false;
    renderSvg(graph, direction, theme).then(
      (svg) => {
        if (!cancelled) setState({ graph, svg });
      },
      (error: unknown) => {
        if (!cancelled) setState({ graph, error: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [graph, direction, theme, measured]);

  // While a new drawing renders (theme or direction change) the previous one stays up.
  const current = state?.graph === graph ? state : null;
  if (current?.error !== undefined) return <DiagramError className={className} details={[current.error]} />;
  const svg = current?.svg;
  const title = graph.title ?? "Architecture diagram";
  const shown = svg ?? sizes[direction];
  const { scrolls } = inlineScale(shown.width, column);

  return (
    <figure data-slot="graph-diagram" className={cn("my-5 overflow-hidden rounded-lg border bg-card", className)}>
      <div
        ref={frameRef}
        className="overflow-x-auto p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        // Keyboard users can scroll a drawing that is wider than the column.
        tabIndex={svg && scrolls ? 0 : undefined}
      >
        {svg ? (
          <div
            role="img"
            aria-label={title}
            title="Click to enlarge"
            className="mx-auto cursor-zoom-in [&>svg]:block [&>svg]:size-full"
            style={sizeStyle(svg.width, svg.height, INLINE_MIN_SCALE)}
            onClick={() => setExpanded(true)}
            dangerouslySetInnerHTML={{ __html: svg.markup }}
          />
        ) : (
          <div role="img" aria-label={title} aria-busy="true">
            <Skeleton className="mx-auto rounded-md" style={sizeStyle(shown.width, shown.height, INLINE_MIN_SCALE)} />
          </div>
        )}
      </div>
      <figcaption className="flex min-h-9 items-center gap-2 border-t py-1 pr-1.5 pl-3 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{graph.title}</span>
        <Dialog open={expanded} onOpenChange={setExpanded}>
          <DialogTrigger render={<Button variant="ghost" size="xs" disabled={!svg} className="text-muted-foreground" />}>
            <Maximize2Icon />
            Enlarge
          </DialogTrigger>
          {svg && (
            <DialogContent className="flex max-h-[92vh] flex-col gap-3 sm:max-w-[min(96vw,1800px)]">
              <DialogTitle className="pr-8">{title}</DialogTitle>
              <div className="min-h-0 overflow-auto rounded-lg border bg-card p-3">
                <div
                  className="mx-auto [&>svg]:block [&>svg]:size-full"
                  style={sizeStyle(svg.width, svg.height, EXPANDED_MIN_SCALE)}
                  dangerouslySetInnerHTML={{ __html: svg.markup }}
                />
              </div>
            </DialogContent>
          )}
        </Dialog>
      </figcaption>
    </figure>
  );
}

function DiagramError({ details, className }: { details: string[]; className?: string }) {
  return (
    <div
      data-slot="graph-diagram-error"
      role="note"
      className={cn(
        "my-5 flex gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm",
        className,
      )}
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0">
        <p className="font-medium text-destructive">This diagram could not be drawn</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4 font-mono text-xs text-muted-foreground">
          {details.map((detail, index) => (
            <li key={index}>{detail}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
