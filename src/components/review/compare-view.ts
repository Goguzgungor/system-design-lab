import { directionForBox, fitScale, type Size } from "@/components/diagram/fit";
import type { Direction } from "@/lib/canvas/layout";

export type Layout = "side-by-side" | "stacked";

/** Scene coordinates of a drawing's outer edges. */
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

/** Screen space kept between a view's edge and a drawing that opens at its start. */
export const VIEW_MARGIN = 24;

/**
 * How a drawing opens in a viewport: whole and centred, filling `coverage` of the view but never
 * enlarged past `maxZoom`. Where that would shrink it below `minZoom`, it opens at `minZoom` instead,
 * from its start: on an axis it overflows its top or left edge sits a margin inside the view (where
 * a left-to-right or top-to-bottom flow begins); on an axis it fits it is centred.
 */
export function startView(
  bounds: Bounds,
  viewport: Size,
  { minZoom, maxZoom, coverage }: { minZoom: number; maxZoom: number; coverage: number },
): View {
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const fit = Math.min(maxZoom, coverage * Math.min(viewport.width / width, viewport.height / height));
  const zoom = Math.max(fit, minZoom);
  const scroll = (start: number, size: number, available: number) =>
    size * zoom <= available ? (available / zoom - size) / 2 - start : VIEW_MARGIN / zoom - start;
  return {
    zoom,
    scrollX: scroll(bounds.minX, width, viewport.width),
    scrollY: scroll(bounds.minY, height, viewport.height),
  };
}

/**
 * Layout to open the comparison in, for a section `width` px wide whose panes are `paneHeight` px
 * tall either way: stacked when a full-width pane shows the reference larger than a half-width one
 * (in the direction each pane would draw it), side by side otherwise.
 */
export function initialLayout(
  own: Direction,
  sizes: Record<Direction, Size>,
  { width, paneHeight, gap }: { width: number; paneHeight: number; gap: number },
): Layout {
  if (width <= 2 * gap || paneHeight <= 0) return "side-by-side";
  const scale = (box: Size) => fitScale(sizes[directionForBox(own, sizes, box)], box);
  const sideBySide = scale({ width: (width - gap) / 2, height: paneHeight });
  const stacked = scale({ width, height: paneHeight });
  return stacked > sideBySide ? "stacked" : "side-by-side";
}
