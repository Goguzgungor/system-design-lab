import { describe, expect, it, vi } from "vitest";
import { freshElements, watchDevicePixelRatio, type PixelRatioWindow } from "./dpr";

/** A window whose pixel ratio the test sets; media queries notify like the browser's. */
function fakeWindow(initial: number) {
  const listeners = new Map<string, Set<() => void>>();
  const events = new Map<string, Set<() => void>>();
  const win = {
    devicePixelRatio: initial,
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
});

describe("freshElements", () => {
  const el = (id: string, extra: Record<string, unknown> = {}) => ({ id, version: 3, isDeleted: false, x: 1, ...extra });

  it("copies each element: a new object (Excalidraw's render caches miss) with the same content and version", () => {
    const elements = [el("a"), el("b", { points: [[0, 0]] })];
    const fresh = freshElements(elements);
    expect(fresh).toEqual(elements);
    fresh.forEach((copy, i) => expect(copy).not.toBe(elements[i]));
  });

  it("keeps deleted elements and the ones being edited as they are", () => {
    const elements = [el("a"), el("gone", { isDeleted: true }), el("typing")];
    const fresh = freshElements(elements, new Set(["typing"]));
    expect(fresh[0]).not.toBe(elements[0]);
    expect(fresh[1]).toBe(elements[1]);
    expect(fresh[2]).toBe(elements[2]);
  });
});
