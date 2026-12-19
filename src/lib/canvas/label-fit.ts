/**
 * Keeping a component's label from breaking inside a word (framework-free). Excalidraw wraps a shape's
 * label to the shape's width and breaks a word that is wider than that between its letters
 * ("Elasticsear / ch"). After the candidate edits a component's label, `fitLabelInShape` widens the
 * shape just enough for its longest word, so the label wraps only between words.
 */

import { changedElement } from "./element-update";
import { isEl, num, relativePoints, type El, type Point } from "./geometry";
import { LINE_HEIGHT, textWidth, wrapText } from "./text";

/** Excalidraw keeps a label this far inside its shape. */
export const BOUND_TEXT_PADDING = 5;
/** Allowance for small differences between this measurement and the browser's. */
export const MEASURE_SLACK = 4;
/** No shape is widened past this for its label: a longer run of letters is left to Excalidraw. */
export const MAX_FIT_WIDTH = 480;

/** The width Excalidraw leaves a label inside a shape of this type and width (its getBoundTextMaxWidth). */
export function labelRoom(type: string, width: number): number {
  if (type === "ellipse") return Math.round((width / 2) * Math.SQRT2) - BOUND_TEXT_PADDING * 2;
  if (type === "diamond") return Math.round(width / 2) - BOUND_TEXT_PADDING * 2;
  return width - BOUND_TEXT_PADDING * 2;
}

/** The smallest width (or height) of a shape whose label room holds `text` (Excalidraw's computeContainerDimensionForBoundText). */
export function sizeForLabel(type: string, text: number): number {
  const withPadding = Math.ceil(text) + BOUND_TEXT_PADDING * 2;
  if (type === "ellipse") return Math.ceil(withPadding * Math.SQRT2);
  if (type === "diamond") return withPadding * 2;
  return withPadding;
}

/** Where Excalidraw's label room starts inside a shape (its getContainerCoords). */
function roomOffset(type: string, size: number): number {
  if (type === "ellipse") return BOUND_TEXT_PADDING + (size / 2) * (1 - Math.SQRT1_2);
  if (type === "diamond") return BOUND_TEXT_PADDING + size / 4;
  return BOUND_TEXT_PADDING;
}

/** The pieces of a label Excalidraw never breaks between lines unless it must: words, split after hyphens. */
export function unbreakableRuns(text: string): string[] {
  return text.split(/\s+/).flatMap((word) => word.split(/(?<=-)/)).filter(Boolean);
}

const SHAPES = new Set(["rectangle", "ellipse", "diamond"]);

/**
 * The scene with the component shape `shapeId` widened (about its middle) so the longest word of its
 * label fits Excalidraw's label room, the label wrapped between words and centred again, and the ends
 * of arrows bound to the shape moved out with its outline. Taller too, where the label needs it.
 *
 * Null (nothing to change) when the label already fits, or for what this leaves to Excalidraw: a shape
 * that is not a component, a turned shape, a label set to one side, or a word too long for any sensible
 * shape (MAX_FIT_WIDTH). The input is not changed; changed elements get the next version.
 */
export function fitLabelInShape(elements: readonly unknown[], shapeId: string): unknown[] | null {
  const live = (el: unknown): el is El => isEl(el) && el.isDeleted !== true;
  const shape = elements.find((el): el is El => live(el) && el.id === shapeId);
  if (!shape || typeof shape.type !== "string" || !SHAPES.has(shape.type) || num(shape.angle) !== 0) return null;
  if (!isEl(shape.customData) || typeof shape.customData.componentId !== "string") return null;
  const label = elements.find((el): el is El => live(el) && el.type === "text" && el.containerId === shapeId);
  if (!label || label.textAlign !== "center" || label.verticalAlign !== "middle") return null;

  const type = shape.type;
  const fontSize = num(label.fontSize) || 20;
  const lineHeight = num(label.lineHeight) || LINE_HEIGHT;
  const source = typeof label.originalText === "string" ? label.originalText : String(label.text ?? "");
  const widest = Math.max(0, ...unbreakableRuns(source).map((run) => textWidth(run, fontSize)));
  const [width, height] = [num(shape.width), num(shape.height)];
  if (widest + MEASURE_SLACK <= labelRoom(type, width)) return null;
  const newWidth = sizeForLabel(type, widest + MEASURE_SLACK);
  if (newWidth > MAX_FIT_WIDTH) return null;

  const wrapped = wrapText(source, fontSize, labelRoom(type, newWidth) - MEASURE_SLACK);
  const lines = wrapped.text.split("\n").length;
  const textHeight = lines * fontSize * lineHeight;
  const newHeight = Math.max(height, sizeForLabel(type, textHeight));
  const middle = { x: num(shape.x) + width / 2, y: num(shape.y) + height / 2 };
  const x = middle.x - newWidth / 2;
  const y = middle.y - newHeight / 2;
  const room = { width: labelRoom(type, newWidth), height: labelRoom(type, newHeight) };
  // Excalidraw's place for a centred label (its computeBoundTextPosition).
  const labelAt = {
    x: x + roomOffset(type, newWidth) + room.width / 2 - wrapped.width / 2,
    y: y + roomOffset(type, newHeight) + room.height / 2 - textHeight / 2,
  };
  const scale = { x: newWidth / width, y: newHeight / height };
  const moved = (p: Point): Point => ({ x: middle.x + (p.x - middle.x) * scale.x, y: middle.y + (p.y - middle.y) * scale.y });

  return elements.map((el) => {
    if (el === shape) return changedElement(shape, { x, y, width: newWidth, height: newHeight });
    if (el === label) {
      return changedElement(label, { text: wrapped.text, width: wrapped.width, height: textHeight, ...labelAt });
    }
    return live(el) && el.type === "arrow" ? followShape(el, shapeId, moved) : el;
  });
}

/** An arrow with its end (or ends) bound to the shape moved by `moved`; the arrow itself when none is. */
function followShape(arrow: El, shapeId: string, moved: (p: Point) => Point): El {
  const boundTo = (binding: unknown) => isEl(binding) && binding.elementId === shapeId;
  const [atStart, atEnd] = [boundTo(arrow.startBinding), boundTo(arrow.endBinding)];
  const points = relativePoints(arrow);
  // Elbow arrows keep their own right-angled route; Excalidraw redraws it when the shape next moves.
  if ((!atStart && !atEnd) || !points || points.length < 2 || arrow.elbowed === true) return arrow;
  const origin = { x: num(arrow.x), y: num(arrow.y) };
  const absolute = points.map(([px, py]) => ({ x: origin.x + px, y: origin.y + py }));
  if (atStart) absolute[0] = moved(absolute[0]);
  if (atEnd) absolute[absolute.length - 1] = moved(absolute[absolute.length - 1]);
  const start = absolute[0];
  const relative = absolute.map((p) => [p.x - start.x, p.y - start.y]);
  const xs = relative.map((p) => p[0]);
  const ys = relative.map((p) => p[1]);
  return changedElement(arrow, {
    x: start.x,
    y: start.y,
    points: relative,
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  });
}

/** What the watch reads of Excalidraw's appState.editingTextElement. */
type EditingText = { id: string; containerId?: string | null } | null | undefined;

/** The text the candidate typed into the shape's label (Excalidraw's originalText), if it has one. */
function labelText(elements: readonly unknown[], shapeId: string): string | undefined {
  const label = elements.find(
    (el): el is El => isEl(el) && el.type === "text" && el.containerId === shapeId && el.isDeleted !== true,
  );
  if (!label) return undefined;
  return typeof label.originalText === "string" ? label.originalText : String(label.text ?? "");
}

/**
 * Follows Excalidraw's `editingTextElement` (and the scene) from its onChange: returns the shape whose
 * label the candidate has just finished editing (once), else null. A label opened and closed again
 * with the text it started with is left alone, so a look at an old shape never resizes it.
 */
export function createLabelEditWatch(): (editing: EditingText, elements: readonly unknown[]) => string | null {
  let current: string | null = null;
  let before: string | undefined;
  return (editing, elements) => {
    const next = editing?.containerId ?? null;
    if (next === current) return null;
    const ended = current;
    const changed = ended !== null && labelText(elements, ended) !== before;
    current = next;
    before = next === null ? undefined : labelText(elements, next);
    return changed ? ended : null;
  };
}
