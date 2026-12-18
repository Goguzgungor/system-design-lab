/**
 * Excalidraw (0.18) caches a bitmap per element, drawn at the device pixel ratio of the moment, and
 * keyed on the element object; it redraws one only when the zoom, the theme or the element changes.
 * Moved between a Retina and an external display, the window's pixel ratio changes and the cached
 * bitmaps are drawn at the old ratio (shapes twice their size) until the next zoom. These helpers
 * notice the change and give Excalidraw new element objects, which it has no cache for.
 */

export type PixelRatioWindow = Pick<
  Window,
  "devicePixelRatio" | "matchMedia" | "addEventListener" | "removeEventListener" | "requestAnimationFrame" | "cancelAnimationFrame"
>;

/**
 * Events after which the ratio is compared with the last one seen, for changes the media query
 * doesn't report (Chromium's emulated pixel ratios, for one): a resize, and input, which comes before
 * Excalidraw draws the canvas again (a pan, a zoom, a hover). Capture phase, so the check runs first.
 */
const CHECK_ON = ["resize", "pointerdown", "pointermove", "wheel", "keydown"] as const;
const LISTENER_OPTIONS = { capture: true, passive: true } as const;

/**
 * Calls `onChange` with the new device pixel ratio each time it changes. A `(resolution: Ndppx)`
 * query notifies when the ratio leaves N, so after each change it listens again for the new one; see
 * CHECK_ON for the changes it doesn't notify. `onChange` returns false when it can't act on the change
 * yet (see `holdsElementObjects`): the old ratio is kept and it is called again on the next animation
 * frame, and each frame after, until it returns true or the ratio is back. Returns the unsubscribe.
 */
export function watchDevicePixelRatio(
  win: PixelRatioWindow,
  onChange: (ratio: number) => boolean | void,
): () => void {
  let ratio = win.devicePixelRatio;
  let query: MediaQueryList | null = null;
  let retry: number | null = null;
  const listen = () => {
    query?.removeEventListener("change", check);
    query = win.matchMedia(`(resolution: ${ratio}dppx)`);
    query.addEventListener("change", check);
  };
  const retryNextFrame = () => {
    retry = null;
    check();
  };
  function check() {
    if (win.devicePixelRatio === ratio) return;
    if (onChange(win.devicePixelRatio) === false) {
      retry ??= win.requestAnimationFrame(retryNextFrame);
      return;
    }
    ratio = win.devicePixelRatio;
    listen();
  }
  listen();
  for (const type of CHECK_ON) win.addEventListener(type, check, LISTENER_OPTIONS);
  return () => {
    query?.removeEventListener("change", check);
    query = null;
    if (retry !== null) win.cancelAnimationFrame(retry);
    retry = null;
    for (const type of CHECK_ON) win.removeEventListener(type, check, LISTENER_OPTIONS);
  };
}

/** What `holdsElementObjects` reads of a line editor (Excalidraw's `LinearElementEditor`). */
interface LineEditorState {
  isDragging: boolean;
  /** The shape an end was last dropped on, or null or "keep" for none. */
  startBindingElement: unknown;
  endBindingElement: unknown;
}

/** What `holdsElementObjects` reads of Excalidraw's app state. */
export interface ElementHoldingState {
  cursorButton: "up" | "down";
  newElement: unknown;
  resizingElement: unknown;
  multiElement: unknown;
  selectionElement: unknown;
  startBoundElement: unknown;
  editingTextElement: unknown;
  suggestedBindings: readonly unknown[];
  elementsToHighlight: readonly unknown[] | null;
  frameToHighlight: unknown;
  activeEmbeddable: unknown;
  isResizing: boolean;
  isRotating: boolean;
  selectedElementsAreBeingDragged: boolean;
  selectedLinearElement: LineEditorState | null;
  editingLinearElement: LineEditorState | null;
}

const isObject = (value: unknown) => typeof value === "object" && value !== null;

/**
 * Whether Excalidraw holds element objects of its own right now, which `freshElements` would cut off
 * from the scene. During a pointer gesture on the canvas (drawing, dragging, resizing, rotating,
 * binding an arrow) it mutates the objects it picked up on pointer down, so an arrow would end up bound
 * to a shape that doesn't list it. The same goes for a line drawn point by point, text being edited,
 * highlights, and the shape a line editor last dropped an end on. Repaint once it lets go.
 */
export function holdsElementObjects(state: ElementHoldingState): boolean {
  const heldObjects = [
    state.newElement,
    state.resizingElement,
    state.multiElement,
    state.selectionElement,
    state.startBoundElement,
    state.editingTextElement,
    state.frameToHighlight,
    state.activeEmbeddable,
  ];
  const lineEditorHolds = (editor: LineEditorState | null) =>
    editor !== null && (editor.isDragging || isObject(editor.startBindingElement) || isObject(editor.endBindingElement));
  return (
    state.cursorButton === "down" ||
    heldObjects.some(isObject) ||
    state.suggestedBindings.length > 0 ||
    (state.elementsToHighlight?.length ?? 0) > 0 ||
    state.isResizing ||
    state.isRotating ||
    state.selectedElementsAreBeingDragged ||
    lineEditorHolds(state.selectedLinearElement) ||
    lineEditorHolds(state.editingLinearElement)
  );
}

/**
 * Copies of the live elements (same content and version, so nothing is saved and nothing goes into
 * undo), which miss Excalidraw's per-element caches. Deleted elements aren't drawn and stay as they
 * are. Only while `holdsElementObjects` is false.
 */
export function freshElements<E extends { isDeleted: boolean }>(elements: readonly E[]): E[] {
  return elements.map((element) => (element.isDeleted ? element : { ...element }));
}
