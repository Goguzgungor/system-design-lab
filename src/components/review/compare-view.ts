import { directionForBox, type DrawingSize, INLINE_MIN_SCALE, MIN_LABEL_PX, type Size } from "@/components/diagram/fit";
import { LABEL_FONT_SIZE, layoutGraph, type Direction } from "@/lib/canvas/layout";
import type { Graph } from "@/lib/content/schema";

export type Layout = "side-by-side" | "stacked";
/** The pane given the whole section (the other collapses to a strip), or none. */
export type Focus = "design" | "reference" | null;
/**
 * How a pane shows its drawing: "legible" with labels at 11px or more, at the start of its flow
 * (the whole drawing where that is legible), or "fit" with the whole drawing filling the pane.
 */
export type ViewMode = "legible" | "fit";

/** Scene coordinates of a drawing's (or a shape's) outer edges. */
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** An Excalidraw view: a point at scene (x, y) shows at ((x + scrollX) × zoom, (y + scrollY) × zoom). */
export interface View {
  zoom: number;
  scrollX: number;
  scrollY: number;
}

/** Where a flow starts: its direction and the shapes it starts from, in order across the flow. */
export interface Flow {
  direction: Direction;
  entries: Bounds[];
}

/** Screen space kept between a view's edge and a drawing that opens at its start. */
export const VIEW_MARGIN = 24;
/** Fitted, a drawing is never enlarged past 100 %. */
export const FIT_MAX_ZOOM = 1;
/** Fitted, a drawing keeps this much screen space from the pane's edges. */
export const FIT_PADDING = 16;
/** Fitted, a drawing stays this far above the pane's bottom, clear of its view buttons (38px). */
export const VIEW_BUTTONS_ROOM = 44;
/** Excalidraw's smallest zoom. */
export const EXCALIDRAW_MIN_ZOOM = 0.1;
/** However small its labels, a design's legible view never zooms in further than this. */
const MAX_LEGIBLE_ZOOM = 2;
/** A collapsed pane's strip: its width side by side, its height stacked (Tailwind size-10). */
export const STRIP_SIZE = 40;

const AXES = {
  x: { start: "minX", end: "maxX" },
  y: { start: "minY", end: "maxY" },
} as const;

/**
 * Zoom at which a drawing fills a viewport less `padding` on every side (on the axis that runs out
 * first), never past `maxZoom`. Not rounded to a zoom step, as Excalidraw's own fit is.
 */
function fitZoom(bounds: Bounds, viewport: Size, padding: number, maxZoom: number): number {
  const across = (available: number, size: number) =>
    size > 0 ? Math.max(1, available - 2 * padding) / size : Infinity;
  return Math.min(
    maxZoom,
    across(viewport.width, bounds.maxX - bounds.minX),
    across(viewport.height, bounds.maxY - bounds.minY),
  );
}

/**
 * The whole drawing filling the viewport (less a small padding, and the view buttons' room at the
 * bottom) and centred on both axes: "Fit whole drawing". Never enlarged past 100 % nor shrunk past
 * Excalidraw's smallest zoom.
 */
export function fitView(bounds: Bounds, viewport: Size): View {
  // Padding all round, in a viewport cut short by the buttons' room less the bottom padding.
  const above = { width: viewport.width, height: viewport.height - (VIEW_BUTTONS_ROOM - FIT_PADDING) };
  const zoom = Math.max(EXCALIDRAW_MIN_ZOOM, fitZoom(bounds, above, FIT_PADDING, FIT_MAX_ZOOM));
  return {
    zoom,
    scrollX: above.width / 2 / zoom - (bounds.minX + bounds.maxX) / 2,
    scrollY: above.height / 2 / zoom - (bounds.minY + bounds.maxY) / 2,
  };
}

/**
 * How a drawing opens in a viewport, above its view buttons. Zoom: fitted whole (less `padding` on
 * every side), never enlarged past `maxZoom` and never shrunk below `minZoom`. Position, per axis:
 * centred where the drawing fits. Where it overflows, the drawing's start (its top or left edge, a
 * margin inside the view) shows; but with a `flow`, the axis across the flow is centred on the
 * flow's entry shapes instead (as many as fit, from the first), stopping a margin past the drawing's
 * edge; or, given its `content` (the boxes of its shapes and notes), moved as far as the entries
 * allow towards whichever edge shows more of the content whole, clear of the view buttons.
 */
export function startView(
  bounds: Bounds,
  viewport: Size,
  {
    minZoom,
    maxZoom,
    padding,
    flow,
    content = [],
  }: { minZoom: number; maxZoom: number; padding: number; flow?: Flow; content?: readonly Bounds[] },
): View {
  // The view buttons take the bottom of the pane: the drawing opens above them.
  const above = { width: viewport.width, height: viewport.height - Math.max(0, VIEW_BUTTONS_ROOM - padding) };
  const zoom = Math.max(fitZoom(bounds, above, padding, maxZoom), minZoom);
  const margin = VIEW_MARGIN / zoom;
  const across = flow && flow.entries.length > 0 ? (flow.direction === "TB" ? "x" : "y") : null;
  const clear = { x: viewport.width, y: viewport.height - VIEW_BUTTONS_ROOM };
  const scrolls = { x: 0, y: 0 };

  const scroll = (axis: "x" | "y", available: number) => {
    const { start, end } = AXES[axis];
    const span = (available / zoom) as number;
    const size = bounds[end] - bounds[start];
    if (size <= span) return (span - size) / 2 - bounds[start];
    if (axis !== across || !flow) return margin - bounds[start];
    // The longest run of entries, from the first, that fits between the margins.
    const entries = flow.entries;
    let last = entries[0][end];
    for (const entry of entries.slice(1)) {
      if (Math.max(last, entry[end]) - entries[0][start] > span - 2 * margin) break;
      last = Math.max(last, entry[end]);
    }
    const centred = span / 2 - (entries[0][start] + last) / 2;
    // Never further than a margin past either edge of the drawing.
    const placed = Math.min(margin - bounds[start], Math.max(span - margin - bounds[end], centred));
    if (content.length === 0) return placed;
    // As far either way as keeps those entries a margin inside the view and the drawing's edges a
    // margin outside it, if that shows more of the content whole.
    const other = axis === "x" ? "y" : "x";
    const shown = (at: number) =>
      content.filter((box) =>
        (["x", "y"] as const).every((a) => {
          const s = a === axis ? at : scrolls[other];
          return (box[AXES[a].start] + s) * zoom >= 0 && (box[AXES[a].end] + s) * zoom <= clear[a];
        }),
      ).length;
    const least = Math.min(placed, Math.max(margin - entries[0][start], span - margin - bounds[end]));
    const most = Math.max(placed, Math.min(span - margin - last, margin - bounds[start]));
    return [least, most].reduce((best, at) => (shown(at) > shown(best) ? at : best), placed);
  };

  // The axis along the flow first: what shows across it depends on it.
  for (const axis of across === "x" ? (["y", "x"] as const) : (["x", "y"] as const)) {
    scrolls[axis] = scroll(axis, axis === "x" ? above.width : above.height);
  }
  return { zoom, scrollX: scrolls.x, scrollY: scrolls.y };
}

/** A reference drawing as laid out in one direction: what its opening view is computed from. */
export interface ReferenceGeometry extends Flow {
  bounds: Bounds;
  /** Every shape (node) of the drawing. */
  shapes: Bounds[];
}

/**
 * The reference graph's layout in `direction`, matching the drawing built from it: its bounds, its
 * shapes, and its entries (the shapes of the first rank without incoming arrows, or the whole first
 * rank when each of its shapes has one).
 */
export function referenceGeometry(graph: Graph, direction: Direction): ReferenceGeometry {
  const layout = layoutGraph(graph, { direction });
  const box = (id: string): Bounds => {
    const { x, y, width, height } = layout.nodes[id];
    return { minX: x, minY: y, maxX: x + width, maxY: y + height };
  };
  const reached = new Set(graph.edges.map((edge) => edge.to));
  const nodes = graph.nodes.map((node) => ({ box: box(node.id), source: !reached.has(node.id) }));
  const shapes = nodes.map((node) => node.box);
  const points = layout.edges.flat();
  const bounds = {
    minX: Math.min(0, ...shapes.map((s) => s.minX), ...points.map((p) => p.x)),
    minY: Math.min(0, ...shapes.map((s) => s.minY), ...points.map((p) => p.y)),
    maxX: Math.max(layout.width, ...points.map((p) => p.x)),
    maxY: Math.max(layout.height, ...points.map((p) => p.y)),
  };

  // Shapes of a rank share their centre along the flow.
  const along = direction === "TB" ? "y" : "x";
  const centre = (b: Bounds) => Math.round(along === "y" ? (b.minY + b.maxY) / 2 : (b.minX + b.maxX) / 2);
  const first = Math.min(...shapes.map(centre));
  const firstRank = nodes.filter((node) => centre(node.box) === first);
  const sources = firstRank.filter((node) => node.source);
  const entries = (sources.length > 0 ? sources : firstRank)
    .map((node) => node.box)
    .sort((a, b) => (along === "y" ? a.minX - b.minX : a.minY - b.minY));

  return { direction, bounds, shapes, entries };
}

/** The reference pane's opening view: legible, at the start of its flow. */
export function referenceView(geometry: ReferenceGeometry, viewport: Size): View {
  return startView(geometry.bounds, viewport, {
    minZoom: INLINE_MIN_SCALE,
    maxZoom: FIT_MAX_ZOOM,
    padding: FIT_PADDING,
    flow: geometry,
  });
}

/**
 * The design pane's legible view: the whole design, fitted, while its labels (`labelSize`, in scene
 * px) render at 11px or more; a larger design opens at that size at the start of its `flow` (or its
 * top-left without one). It is the owner's own drawing, so it is never cropped to match the
 * reference's scale. With its `content`, see startView.
 */
export function designView(
  bounds: Bounds,
  viewport: Size,
  { labelSize = LABEL_FONT_SIZE, flow, content }: { labelSize?: number; flow?: Flow; content?: readonly Bounds[] } = {},
): View {
  const minZoom = Math.min(MAX_LEGIBLE_ZOOM, MIN_LABEL_PX / labelSize);
  return startView(bounds, viewport, { minZoom, maxZoom: FIT_MAX_ZOOM, padding: FIT_PADDING, flow, content });
}

/** How many shapes show completely in a view. */
export function visibleShapes(shapes: Bounds[], view: View, viewport: Size): number {
  return shapes.filter((s) => {
    const x0 = (s.minX + view.scrollX) * view.zoom;
    const y0 = (s.minY + view.scrollY) * view.zoom;
    return (
      x0 >= 0 &&
      y0 >= 0 &&
      (s.maxX + view.scrollX) * view.zoom <= viewport.width &&
      (s.maxY + view.scrollY) * view.zoom <= viewport.height
    );
  }).length;
}

/**
 * A pane's drawing area in a section `width` px wide whose panes are `paneHeight` px tall: half the
 * width side by side, all of it stacked, and with a pane focused all of it but the other's strip.
 */
export function paneBox(
  layout: Layout,
  focus: Focus,
  { width, paneHeight, gap }: { width: number; paneHeight: number; gap: number },
): Size {
  if (focus) {
    return layout === "stacked"
      ? { width, height: paneHeight }
      : { width: width - STRIP_SIZE - gap, height: paneHeight };
  }
  return layout === "stacked" ? { width, height: paneHeight } : { width: (width - gap) / 2, height: paneHeight };
}

/**
 * Layout to open the comparison in, for a section `width` px wide whose panes are `paneHeight` px
 * tall either way. Side by side, so both drawings show together, whenever the reference opens there
 * (in the direction that pane would draw it) with labels at 11px or more and an entry shape whole
 * in view; stacked otherwise, and before the section is measured.
 */
export function initialLayout(
  own: Direction,
  sizes: Record<Direction, DrawingSize>,
  geometries: Record<Direction, ReferenceGeometry>,
  { width, paneHeight, gap }: { width: number; paneHeight: number; gap: number },
): Layout {
  if (width <= 2 * gap || paneHeight <= 0) return "stacked";
  const box = paneBox("side-by-side", null, { width, paneHeight, gap });
  const geometry = geometries[directionForBox(own, sizes, box)];
  const view = referenceView(geometry, box);
  const legible = view.zoom >= INLINE_MIN_SCALE;
  return legible && visibleShapes(geometry.entries, view, box) > 0 ? "side-by-side" : "stacked";
}

/**
 * The focus to open with, from the one remembered (`stored`): a remembered focus on the design is
 * ignored when nothing was drawn, as it would give "Nothing was drawn" the section and leave the
 * reference, the only drawing, a strip. What is remembered stays as it was, for other attempts.
 */
export function restoredFocus(stored: Focus, hasDrawing: boolean): Focus {
  return stored === "design" && !hasDrawing ? null : stored;
}

/**
 * What a pane's view was opened for: its scene (by identity: the drawing as loaded once into the
 * pane, which keeps it while its elements are restyled), its size and a key for its rule.
 */
export interface OpenedView {
  scene: object;
  width: number;
  height: number;
  /** Stands for everything else the opening view depends on (the reference's direction). */
  key: string;
}

/**
 * What a pane does with its view: "open" opens it again in its current mode (a new scene or key, or
 * a new size of a view the owner has not `moved`, e.g. on Focus, Full view or Stacked); "keep" keeps
 * the owner's pan and zoom at a new size (see keepCenter); null leaves it (a re-render, a restyle,
 * or fresh but equal data after a refresh).
 */
export function viewChange(opened: OpenedView | null, next: OpenedView, moved: boolean): "open" | "keep" | null {
  if (!opened || opened.scene !== next.scene || opened.key !== next.key) return "open";
  if (opened.width === next.width && opened.height === next.height) return null;
  return moved ? "keep" : "open";
}

/** `view` for a pane resized from `from` to `to`: the same zoom, and the same point in the middle. */
export function keepCenter(view: View, from: Size, to: Size): View {
  return {
    zoom: view.zoom,
    scrollX: view.scrollX + (to.width - from.width) / 2 / view.zoom,
    scrollY: view.scrollY + (to.height - from.height) / 2 / view.zoom,
  };
}

/** Whether two views are the same, give or take rounding (a pan or a zoom is not). */
export function sameView(a: View, b: View): boolean {
  return Math.abs(a.zoom - b.zoom) < 1e-6 && Math.abs(a.scrollX - b.scrollX) < 1e-3 && Math.abs(a.scrollY - b.scrollY) < 1e-3;
}
