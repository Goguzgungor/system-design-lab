import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import { componentSkeleton } from "@/lib/canvas/skeletons";
import { SIZE_FOR, shapeFor, type Shape } from "@/lib/canvas/styles";
import { textWidth, wrapText } from "@/lib/canvas/text";
import { COMPONENT_CATEGORY_BY_ID, type ComponentId } from "@/lib/content/constants";

/**
 * Font size of a component's name on a shape added from the palette: Excalidraw's M, the size new
 * text and arrow labels start at (see `initialSceneData`), so a shape's name is never the smallest text
 * on the canvas. Shapes already drawn keep theirs; reference drawings use their own (16).
 */
export const COMPONENT_LABEL_FONT_SIZE = 20;

/** Excalidraw keeps a label this far inside its shape. */
const BOUND_TEXT_PADDING = 5;
/** Allowance for small differences between this measurement and the browser's. */
const MEASURE_SLACK = 4;

/** The label room Excalidraw leaves inside a shape of this size (its getBoundTextMaxWidth/Height). */
function labelRoom(shape: Shape, size: number): number {
  return (shape === "ellipse" ? Math.round((size / 2) * Math.SQRT2) : size) - BOUND_TEXT_PADDING * 2;
}

/** The smallest shape dimension whose label room holds `text` (Excalidraw's computeContainerDimensionForBoundText). */
function sizeForLabel(shape: Shape, text: number): number {
  const withPadding = Math.ceil(text) + BOUND_TEXT_PADDING * 2;
  return shape === "ellipse" ? Math.ceil(withPadding * Math.SQRT2) : withPadding;
}

/**
 * The size of a new component shape: the default for its shape, grown where its name (wrapped by
 * Excalidraw inside the shape) would not fit: wider for a word that can't be wrapped, taller for more
 * lines. So a long name wraps inside the box instead of overflowing it or being resized by Excalidraw
 * after it lands.
 */
export function newComponentSize(c: { id: ComponentId; name: string }): { width: number; height: number } {
  const shape = shapeFor(COMPONENT_CATEGORY_BY_ID[c.id]);
  const base = SIZE_FOR(shape);
  const widestWord = Math.max(...c.name.split(/\s+/).map((word) => textWidth(word, COMPONENT_LABEL_FONT_SIZE)));
  const width = Math.max(base.width, sizeForLabel(shape, widestWord + MEASURE_SLACK));
  const label = wrapText(c.name, COMPONENT_LABEL_FONT_SIZE, labelRoom(shape, width) - MEASURE_SLACK);
  return { width, height: Math.max(base.height, sizeForLabel(shape, label.height + MEASURE_SLACK)) };
}

/** A component shape added to the workspace canvas: top-left corner at `at`, named at size M. */
export function newComponentSkeleton(
  c: { id: ComponentId; name: string },
  at: { x: number; y: number },
): ExcalidrawElementSkeleton {
  const skeleton = componentSkeleton(c, at, { size: newComponentSize(c) });
  return { ...skeleton, label: { text: c.name, fontSize: COMPONENT_LABEL_FONT_SIZE } } as ExcalidrawElementSkeleton;
}
