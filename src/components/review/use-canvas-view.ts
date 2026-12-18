"use client";

import type { ExcalidrawImperativeAPI, NormalizedZoomValue } from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useRef } from "react";
import type { Size } from "@/components/diagram/fit";
import type { ExcalidrawModule } from "@/lib/canvas/load-excalidraw";
import { viewportCenter } from "@/lib/workspace/scene";
import type { View } from "./compare-view";

const ZOOM_STEP = 1.25;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;
/** Pans to a shape take this long (none with reduced motion). */
const PAN_MS = 240;

/**
 * A read-only Excalidraw view's camera: the editor's API (once it is up), the view last set here,
 * the view last seen, and whether the owner has moved it (panned or zoomed) since it was opened or
 * last set; with moves to a view (briefly animated) and zoom steps.
 */
export function useCanvasView() {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const libRef = useRef<ExcalidrawModule | null>(null);
  const appliedRef = useRef<View | null>(null);
  const seenRef = useRef<View | null>(null);
  const movedRef = useRef(false);
  const animationRef = useRef<number | null>(null);

  const onApi = useCallback((api: ExcalidrawImperativeAPI, lib: ExcalidrawModule) => {
    apiRef.current = api;
    libRef.current = lib;
  }, []);

  /** The view and the pane's size, from the editor (null before it is up). */
  const current = useCallback((): { view: View; size: Size } | null => {
    const api = apiRef.current;
    if (!api) return null;
    const state = api.getAppState();
    return {
      view: { zoom: state.zoom.value, scrollX: state.scrollX, scrollY: state.scrollY },
      size: { width: state.width, height: state.height },
    };
  }, []);

  const applyView = useCallback((next: View) => {
    const api = apiRef.current;
    if (!api) return;
    appliedRef.current = next;
    seenRef.current = next;
    api.updateScene({
      appState: { zoom: { value: next.zoom as NormalizedZoomValue }, scrollX: next.scrollX, scrollY: next.scrollY },
    });
  }, []);

  const stopAnimation = useCallback(() => {
    if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    animationRef.current = null;
  }, []);
  useEffect(() => stopAnimation, [stopAnimation]);

  /**
   * Moves the view to `target` (briefly animated, keeping the zoom's anchor steady), then records
   * whether the owner has `moved` it: a pan to a shape has, a mode's view has not.
   */
  const goTo = useCallback(
    (target: View, moved: boolean) => {
      const now = current();
      if (!now) return;
      stopAnimation();
      const { view: from, size } = now;
      const finish = () => {
        applyView(target);
        movedRef.current = moved;
      };
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return finish();
      // Interpolates the zoom and the scene point in the middle of the pane.
      const middle = (v: View) => ({ x: size.width / 2 / v.zoom - v.scrollX, y: size.height / 2 / v.zoom - v.scrollY });
      const [a, b] = [middle(from), middle(target)];
      const start = performance.now();
      const step = (time: number) => {
        const t = Math.min(1, (time - start) / PAN_MS);
        if (t >= 1) {
          animationRef.current = null;
          return finish();
        }
        const e = 1 - (1 - t) ** 3;
        const zoom = from.zoom + (target.zoom - from.zoom) * e;
        const x = a.x + (b.x - a.x) * e;
        const y = a.y + (b.y - a.y) * e;
        applyView({ zoom, scrollX: size.width / 2 / zoom - x, scrollY: size.height / 2 / zoom - y });
        animationRef.current = requestAnimationFrame(step);
      };
      animationRef.current = requestAnimationFrame(step);
    },
    [current, applyView, stopAnimation],
  );

  /** Zooms in or out by steps around the middle of the view. */
  const zoomBy = useCallback((direction: 1 | -1) => {
    const api = apiRef.current;
    if (!api) return;
    const state = api.getAppState();
    const center = viewportCenter(state);
    const value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, state.zoom.value * ZOOM_STEP ** direction));
    api.updateScene({
      appState: {
        zoom: { value: value as NormalizedZoomValue },
        scrollX: state.width / 2 / value - center.x,
        scrollY: state.height / 2 / value - center.y,
      },
    });
  }, []);

  return { apiRef, libRef, appliedRef, seenRef, movedRef, onApi, current, applyView, stopAnimation, goTo, zoomBy };
}
