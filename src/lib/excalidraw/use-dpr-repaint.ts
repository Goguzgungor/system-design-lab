"use client";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, type RefObject } from "react";
import { freshElements, holdsElementObjects, watchDevicePixelRatio } from "./dpr";

/**
 * Redraws an Excalidraw canvas's elements when the window moves to a display with another pixel
 * ratio (see dpr.ts), so shapes don't paint at the old ratio until the next zoom. The scene keeps its
 * content and versions, so nothing is saved and nothing goes into undo. In the middle of a gesture
 * (see `holdsElementObjects`) it waits, trying again each frame, and repaints as soon as it ends.
 * Listens only while mounted (and shown: a page hidden by Next's Activity rebuilds its scene when
 * shown again).
 */
export function useDprRepaint(apiRef: RefObject<ExcalidrawImperativeAPI | null>): void {
  useEffect(
    () =>
      watchDevicePixelRatio(window, () => {
        const api = apiRef.current;
        if (!api) return true;
        if (holdsElementObjects(api.getAppState())) return false;
        api.updateScene({ elements: freshElements(api.getSceneElementsIncludingDeleted()), captureUpdate: "NEVER" });
        return true;
      }),
    [apiRef],
  );
}
