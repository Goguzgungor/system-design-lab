/**
 * Excalidraw (0.18) caches a bitmap per element, drawn at the device pixel ratio of the moment, and
 * keyed on the element object; it redraws one only when the zoom, the theme or the element changes.
 * Moved between a Retina and an external display, the window's pixel ratio changes and the cached
 * bitmaps are drawn at the old ratio (shapes twice their size) until the next zoom. These helpers
 * notice the change and give Excalidraw new element objects, which it has no cache for.
 */

export type PixelRatioWindow = Pick<Window, "devicePixelRatio" | "matchMedia" | "addEventListener" | "removeEventListener">;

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
 * CHECK_ON for the changes it doesn't notify. Returns the unsubscribe.
 */
export function watchDevicePixelRatio(win: PixelRatioWindow, onChange: (ratio: number) => void): () => void {
  let ratio = win.devicePixelRatio;
  let query: MediaQueryList | null = null;
  const listen = () => {
    query?.removeEventListener("change", check);
    query = win.matchMedia(`(resolution: ${ratio}dppx)`);
    query.addEventListener("change", check);
  };
  function check() {
    if (win.devicePixelRatio === ratio) return;
    ratio = win.devicePixelRatio;
    listen();
    onChange(ratio);
  }
  listen();
  for (const type of CHECK_ON) win.addEventListener(type, check, LISTENER_OPTIONS);
  return () => {
    query?.removeEventListener("change", check);
    query = null;
    for (const type of CHECK_ON) win.removeEventListener(type, check, LISTENER_OPTIONS);
  };
}

/**
 * Copies of the live elements (same content and version, so nothing is saved and nothing goes into
 * undo), which miss Excalidraw's per-element caches. Deleted elements aren't drawn and stay as they
 * are, as do the ones in `keep`: elements Excalidraw is editing hold on to their object.
 */
export function freshElements<E extends { id: string; isDeleted: boolean }>(
  elements: readonly E[],
  keep: ReadonlySet<string> = new Set(),
): E[] {
  return elements.map((element) => (element.isDeleted || keep.has(element.id) ? element : { ...element }));
}
