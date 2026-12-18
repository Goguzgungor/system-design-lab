"use client";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useRef, type RefObject } from "react";
import { connections, edgeNear, farEnd, nodeAt, type Point, type SceneEdge, type SceneGraph, type SceneNode } from "./scene-graph";

/** A pointer this close to an arrow (screen px) is on it. */
const EDGE_HIT_PX = 8;
/** A press that moves less than this (screen px) and is this short (ms) is a click, not a pan. */
const CLICK_SLOP_PX = 5;
const CLICK_MAX_MS = 700;

/** What the pointer reads of the trace when it moves or clicks (kept current by the caller). */
export interface TraceState {
  graph: SceneGraph | null;
  pinned: string | null;
  /** The highlighted shape: hovered, else pinned. */
  shown: string | null;
}

/**
 * Tracing a drawing with the pointer on its canvas (`frameRef`): moving onto a shape hovers it (with
 * a pointing cursor), an arrow of the highlighted shape keeps it highlighted, anything else lets it
 * go after a grace period; a click (not a pan) on a shape pins or unpins it, on a highlighted arrow
 * follows it to its far end, on empty canvas clears the highlight. Listeners are attached once and
 * read `trace` and the callbacks through refs.
 */
export function useTracePointer(
  frameRef: RefObject<HTMLDivElement | null>,
  apiRef: RefObject<ExcalidrawImperativeAPI | null>,
  trace: TraceState,
  on: {
    hover: (id: string) => void;
    leave: () => void;
    stay: () => void;
    clickNode: (node: SceneNode) => void;
    follow: (edge: SceneEdge, target: SceneNode) => void;
    clear: () => void;
    press: () => void;
  },
) {
  const traceRef = useRef(trace);
  const onRef = useRef(on);
  useEffect(() => {
    traceRef.current = trace;
    onRef.current = on;
  });

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let press: { x: number; y: number; time: number } | null = null;
    const toScene = (event: PointerEvent): { point: Point; zoom: number } | null => {
      const api = apiRef.current;
      if (!api) return null;
      const rect = frame.getBoundingClientRect();
      const { zoom, scrollX, scrollY } = api.getAppState();
      return {
        point: { x: (event.clientX - rect.left) / zoom.value - scrollX, y: (event.clientY - rect.top) / zoom.value - scrollY },
        zoom: zoom.value,
      };
    };
    // The highlighted shape's arrow under the pointer, if any.
    const arrowAt = (point: Point, zoom: number) => {
      const { graph, shown } = traceRef.current;
      if (!graph || !shown) return null;
      return edgeNear(
        connections(graph, shown).map((c) => c.edge),
        point,
        EDGE_HIT_PX / zoom,
      );
    };
    const setPointing = (pointing: boolean) => {
      if (pointing) frame.dataset.pointing = "";
      else delete frame.dataset.pointing;
    };

    const onMove = (event: PointerEvent) => {
      const { graph } = traceRef.current;
      // Not while panning, nor over anything but the drawing.
      if (!graph || event.buttons !== 0 || !(event.target instanceof HTMLCanvasElement)) return;
      const at = toScene(event);
      if (!at) return;
      const node = nodeAt(graph, at.point);
      if (node) {
        onRef.current.stay();
        onRef.current.hover(node.id);
        setPointing(true);
        return;
      }
      const onArrow = !!arrowAt(at.point, at.zoom);
      setPointing(onArrow);
      if (onArrow) onRef.current.stay();
      else onRef.current.leave();
    };
    const onLeave = () => {
      setPointing(false);
      onRef.current.leave();
    };
    const onDown = (event: PointerEvent) => {
      onRef.current.press();
      press =
        event.button === 0 && event.target instanceof HTMLCanvasElement
          ? { x: event.clientX, y: event.clientY, time: performance.now() }
          : null;
    };
    const onUp = (event: PointerEvent) => {
      const start = press;
      press = null;
      const { graph } = traceRef.current;
      if (!start || !graph) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP_PX) return;
      if (performance.now() - start.time > CLICK_MAX_MS) return;
      const at = toScene(event);
      if (!at) return;
      const node = nodeAt(graph, at.point);
      if (node) return onRef.current.clickNode(node);
      const arrow = arrowAt(at.point, at.zoom);
      if (arrow) return onRef.current.follow(arrow, farEnd(graph, arrow, at.point));
      onRef.current.clear();
    };
    const onWheel = () => onRef.current.press();

    frame.addEventListener("pointermove", onMove);
    frame.addEventListener("pointerleave", onLeave);
    frame.addEventListener("pointerdown", onDown, { capture: true });
    frame.addEventListener("pointerup", onUp, { capture: true });
    frame.addEventListener("wheel", onWheel, { capture: true, passive: true });
    return () => {
      frame.removeEventListener("pointermove", onMove);
      frame.removeEventListener("pointerleave", onLeave);
      frame.removeEventListener("pointerdown", onDown, { capture: true });
      frame.removeEventListener("pointerup", onUp, { capture: true });
      frame.removeEventListener("wheel", onWheel, { capture: true });
    };
  }, [frameRef, apiRef]);
}
