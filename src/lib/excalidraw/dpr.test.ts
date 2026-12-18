import { describe, expect, it, vi } from "vitest";
import {
  freshElements,
  holdsElementObjects,
  watchDevicePixelRatio,
  type ElementHoldingState,
  type PixelRatioWindow,
} from "./dpr";

/** A window whose pixel ratio the test sets; media queries notify like the browser's. */
function fakeWindow(initial: number) {
  const listeners = new Map<string, Set<() => void>>();
  const events = new Map<string, Set<() => void>>();
  const frames = new Map<number, () => void>();
  let nextFrame = 1;
  const win = {
    devicePixelRatio: initial,
    requestAnimationFrame: (callback: () => void) => {
      frames.set(nextFrame, callback);
      return nextFrame++;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    addEventListener: (type: string, listener: () => void) => {
      if (!events.has(type)) events.set(type, new Set());
      events.get(type)?.add(listener);
    },
    removeEventListener: (type: string, listener: () => void) => events.get(type)?.delete(listener),
    matchMedia: vi.fn((query: string) => ({
      media: query,
      addEventListener: (_: "change", listener: () => void) => {
        if (!listeners.has(query)) listeners.set(query, new Set());
        listeners.get(query)?.add(listener);
      },
      removeEventListener: (_: "change", listener: () => void) => listeners.get(query)?.delete(listener),
    })),
  };
  return {
    win: win as unknown as PixelRatioWindow,
    /** Moves the window to a display with this ratio: the query for the old ratio stops matching. */
    moveTo(ratio: number) {
      const old = `(resolution: ${win.devicePixelRatio}dppx)`;
      win.devicePixelRatio = ratio;
      for (const listener of [...(listeners.get(old) ?? [])]) listener();
    },
    /** Changes the ratio without the media query noticing (Chromium's emulated pixel ratios). */
    setSilently(ratio: number) {
      win.devicePixelRatio = ratio;
    },
    dispatch(type: string) {
      for (const listener of [...(events.get(type) ?? [])]) listener();
    },
    /** Runs the callbacks waiting for the next animation frame. */
    frame() {
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback();
    },
    pendingFrames: () => frames.size,
    listening: () => [...listeners.entries()].filter(([, set]) => set.size > 0).map(([query]) => query),
    events: () => [...events.entries()].filter(([, set]) => set.size > 0).map(([type]) => type),
  };
}

describe("watchDevicePixelRatio", () => {
  it("reports each change of the device pixel ratio, from one display to the next", () => {
    const display = fakeWindow(2);
    const onChange = vi.fn();
    watchDevicePixelRatio(display.win, onChange);
    expect(display.listening()).toEqual(["(resolution: 2dppx)"]);

    display.moveTo(1);
    expect(onChange).toHaveBeenLastCalledWith(1);
    // Now it waits for the ratio to leave 1, and no longer listens for 2.
    expect(display.listening()).toEqual(["(resolution: 1dppx)"]);

    display.moveTo(1.5);
    expect(onChange).toHaveBeenLastCalledWith(1.5);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("also notices a change the media query missed, on the next resize or input, before it is drawn", () => {
    const display = fakeWindow(2);
    const onChange = vi.fn();
    watchDevicePixelRatio(display.win, onChange);
    display.setSilently(1);
    display.dispatch("pointermove");
    expect(onChange).toHaveBeenCalledWith(1);
    // Listens for the new ratio from then on, and doesn't report the same change twice.
    expect(display.listening()).toEqual(["(resolution: 1dppx)"]);
    display.dispatch("wheel");
    display.dispatch("resize");
    expect(onChange).toHaveBeenCalledTimes(1);

    for (const type of ["resize", "wheel", "pointerdown", "keydown"]) {
      display.setSilently(display.win.devicePixelRatio + 1);
      display.dispatch(type);
    }
    expect(onChange).toHaveBeenCalledTimes(5);
  });

  it("when the change can't be applied yet, keeps the old ratio and tries again each frame until it is", () => {
    const display = fakeWindow(2);
    const onChange = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValue(true);
    watchDevicePixelRatio(display.win, onChange);

    display.moveTo(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(display.pendingFrames()).toBe(1);
    // Input meanwhile retries too, without stacking frames.
    display.dispatch("pointermove");
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(display.pendingFrames()).toBe(1);

    display.frame();
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(onChange).toHaveBeenLastCalledWith(1);
    expect(display.listening()).toEqual(["(resolution: 1dppx)"]);
    expect(display.pendingFrames()).toBe(0);
    display.dispatch("pointermove");
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it("drops a postponed change when the ratio goes back before it is applied", () => {
    const display = fakeWindow(2);
    const onChange = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    watchDevicePixelRatio(display.win, onChange);
    display.moveTo(1);
    display.setSilently(2);
    display.frame();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(display.pendingFrames()).toBe(0);
  });

  it("stops listening when unsubscribed", () => {
    const display = fakeWindow(2);
    const onChange = vi.fn();
    const stop = watchDevicePixelRatio(display.win, onChange);
    display.moveTo(1);
    stop();
    expect(display.listening()).toEqual([]);
    expect(display.events()).toEqual([]);
    display.moveTo(2);
    display.dispatch("pointermove");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending retry when unsubscribed", () => {
    const display = fakeWindow(2);
    const onChange = vi.fn().mockReturnValue(false);
    const stop = watchDevicePixelRatio(display.win, onChange);
    display.moveTo(1);
    stop();
    expect(display.pendingFrames()).toBe(0);
  });
});

describe("holdsElementObjects", () => {
  const shape = { id: "app-server" };
  const linear = { isDragging: false, startBindingElement: "keep", endBindingElement: null };
  const idle: ElementHoldingState = {
    cursorButton: "up",
    newElement: null,
    resizingElement: null,
    multiElement: null,
    selectionElement: null,
    startBoundElement: null,
    editingTextElement: null,
    suggestedBindings: [],
    elementsToHighlight: null,
    frameToHighlight: null,
    activeEmbeddable: null,
    isResizing: false,
    isRotating: false,
    selectedElementsAreBeingDragged: false,
    selectedLinearElement: null,
    editingLinearElement: null,
  };

  it("is false when nothing is going on, an arrow selected or its points edited without a binding target", () => {
    expect(holdsElementObjects(idle)).toBe(false);
    expect(holdsElementObjects({ ...idle, selectedLinearElement: linear, editingLinearElement: linear })).toBe(false);
  });

  it.each<[string, Partial<ElementHoldingState>]>([
    ["the pointer is down on the canvas", { cursorButton: "down" }],
    ["an arrow is being drawn from a shape", { newElement: shape, startBoundElement: shape }],
    ["a shape would bind to it", { suggestedBindings: [shape] }],
    ["a line is drawn point by point", { multiElement: shape }],
    ["a shape is resized", { resizingElement: shape }],
    ["shapes are resized", { isResizing: true }],
    ["shapes are rotated", { isRotating: true }],
    ["shapes are dragged", { selectedElementsAreBeingDragged: true }],
    ["a box is drawn around shapes", { selectionElement: shape }],
    ["text is edited", { editingTextElement: shape }],
    ["shapes are highlighted for a frame", { elementsToHighlight: [shape] }],
    ["a frame is highlighted", { frameToHighlight: shape }],
    ["an embed is active", { activeEmbeddable: { element: shape, state: "active" } }],
    ["an arrow's point is dragged", { selectedLinearElement: { ...linear, isDragging: true } }],
    ["a line editor's point is dragged", { editingLinearElement: { ...linear, isDragging: true } }],
    ["an arrow keeps the shape its end was dropped on", { selectedLinearElement: { ...linear, endBindingElement: shape } }],
    ["a line editor keeps the shape its start was dropped on", { editingLinearElement: { ...linear, startBindingElement: shape } }],
  ])("is true while %s", (_, change) => {
    expect(holdsElementObjects({ ...idle, ...change })).toBe(true);
  });
});

describe("freshElements", () => {
  const el = (id: string, extra: Record<string, unknown> = {}) => ({ id, version: 3, isDeleted: false, x: 1, ...extra });

  it("copies each element: a new object (Excalidraw's render caches miss) with the same content and version", () => {
    const elements = [el("a"), el("b", { points: [[0, 0]] })];
    const fresh = freshElements(elements);
    expect(fresh).toEqual(elements);
    fresh.forEach((copy, i) => expect(copy).not.toBe(elements[i]));
  });

  it("keeps deleted elements as they are", () => {
    const elements = [el("a"), el("gone", { isDeleted: true })];
    const fresh = freshElements(elements);
    expect(fresh[0]).not.toBe(elements[0]);
    expect(fresh[1]).toBe(elements[1]);
  });
});
