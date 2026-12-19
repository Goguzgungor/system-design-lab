import { describe, expect, it } from "vitest";
import type { Bounds } from "./geometry";
import { NOTE_MIN_ZOOM, TIDY_MIN_ZOOM, nextNoteIndex, noteView, tidyView, type View, type Viewport } from "./view";

/** A 1200 × 800 canvas with Excalidraw's toolbar (64 px) above and its footer (56 px) below. */
const viewport: Viewport = { width: 1200, height: 800, inset: { top: 64, right: 0, bottom: 56, left: 0 } };
const room = { left: 0, top: 64, right: 1200, bottom: 744 };

/** Where a scene box lands on screen (CSS px from the canvas's corner): Excalidraw's (scene + scroll) × zoom. */
const onScreen = (b: Bounds, v: View) => ({
  left: (b.minX + v.scrollX) * v.zoom,
  top: (b.minY + v.scrollY) * v.zoom,
  right: (b.maxX + v.scrollX) * v.zoom,
  bottom: (b.maxY + v.scrollY) * v.zoom,
});
const middle = (s: { left: number; top: number; right: number; bottom: number }) => ({
  x: (s.left + s.right) / 2,
  y: (s.top + s.bottom) / 2,
});
const roomMiddle = middle(room);

const graph = (minX: number, minY: number, width: number, height: number): Bounds => ({
  minX,
  minY,
  maxX: minX + width,
  maxY: minY + height,
});

describe("tidyView", () => {
  it("shows a small graph at 100%, in the middle of the room left by the toolbar and footer", () => {
    const b = graph(-300, 120, 600, 300);
    const v = tidyView(b, viewport);
    expect(v.zoom).toBe(1);
    expect(middle(onScreen(b, v)).x).toBeCloseTo(roomMiddle.x);
    expect(middle(onScreen(b, v)).y).toBeCloseTo(roomMiddle.y);
  });

  it("zooms out only as far as the graph needs, centred", () => {
    const b = graph(0, 0, 1600, 500);
    const v = tidyView(b, viewport);
    expect(v.zoom).toBeGreaterThan(TIDY_MIN_ZOOM);
    expect(v.zoom).toBeLessThan(1);
    const s = onScreen(b, v);
    expect(s.left).toBeGreaterThanOrEqual(room.left);
    expect(s.right).toBeLessThanOrEqual(room.right);
    expect(middle(s).x).toBeCloseTo(roomMiddle.x);
  });

  it("never goes below 50%: a graph too big for it starts at the room's top-left corner, where the flow starts", () => {
    const b = graph(40, -80, 4000, 2400);
    const v = tidyView(b, viewport);
    expect(v.zoom).toBe(TIDY_MIN_ZOOM);
    const s = onScreen(b, v);
    expect(s.left).toBeGreaterThan(room.left);
    expect(s.left).toBeLessThan(room.left + 48);
    expect(s.top).toBeGreaterThan(room.top);
    expect(s.top).toBeLessThan(room.top + 48);
  });

  it("anchors only the side that does not fit: a long, flat flow starts at the left and stays centred top to bottom", () => {
    const b = graph(0, 0, 4000, 600);
    const v = tidyView(b, viewport);
    expect(v.zoom).toBe(TIDY_MIN_ZOOM);
    const s = onScreen(b, v);
    expect(s.left).toBeGreaterThan(room.left);
    expect(s.left).toBeLessThan(room.left + 48);
    expect(middle(s).y).toBeCloseTo(roomMiddle.y);
  });

  it("and a tall, narrow one starts at the top, centred left to right", () => {
    const b = graph(0, 0, 900, 3000);
    const v = tidyView(b, viewport);
    expect(v.zoom).toBe(TIDY_MIN_ZOOM);
    const s = onScreen(b, v);
    expect(s.top).toBeGreaterThan(room.top);
    expect(s.top).toBeLessThan(room.top + 48);
    expect(middle(s).x).toBeCloseTo(roomMiddle.x);
  });
});

describe("noteView", () => {
  const note = graph(1000, 400, 220, 90);

  it("raises the zoom to a readable 90% and centres the note", () => {
    const v = noteView(note, viewport, 0.48);
    expect(v.zoom).toBe(NOTE_MIN_ZOOM);
    expect(middle(onScreen(note, v)).x).toBeCloseTo(roomMiddle.x);
    expect(middle(onScreen(note, v)).y).toBeCloseTo(roomMiddle.y);
  });

  it("keeps a zoom between 90% and 100%, and never goes above 100%", () => {
    expect(noteView(note, viewport, 0.95).zoom).toBe(0.95);
    expect(noteView(note, viewport, 1).zoom).toBe(1);
    expect(noteView(note, viewport, 2.5).zoom).toBe(1);
  });

  it("shows the note with the shape it is about when both fit", () => {
    const anchor = graph(700, 380, 180, 72);
    const v = noteView(note, viewport, 0.5, anchor);
    const both = { minX: 700, minY: 380, maxX: 1220, maxY: 490 };
    expect(middle(onScreen(both, v)).x).toBeCloseTo(roomMiddle.x);
    expect(middle(onScreen(both, v)).y).toBeCloseTo(roomMiddle.y);
  });

  it("centres the note alone when its shape is too far away to show with it", () => {
    const anchor = graph(-2000, 380, 180, 72);
    const v = noteView(note, viewport, 1, anchor);
    expect(middle(onScreen(note, v)).x).toBeCloseTo(roomMiddle.x);
  });
});

describe("nextNoteIndex", () => {
  it("steps through the notes and wraps round", () => {
    expect(nextNoteIndex(0, 3)).toBe(1);
    expect(nextNoteIndex(1, 3)).toBe(2);
    expect(nextNoteIndex(2, 3)).toBe(0);
  });

  it("starts again at the first when the current one is gone", () => {
    expect(nextNoteIndex(4, 3)).toBe(0);
    expect(nextNoteIndex(-1, 3)).toBe(0);
    expect(nextNoteIndex(0, 1)).toBe(0);
  });
});
