"use client";

import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { createPortal } from "react-dom";
import { componentBadgeSvg, screenBadges, type BadgeTheme, type BadgeView } from "@/lib/canvas/badges";

/** What the overlay reads of Excalidraw's appState (its `onChange` hands all of it). */
export type BadgeAppState = BadgeView & { theme: string };

export interface ComponentBadgesHandle {
  /** Shows the badges for the scene Excalidraw reports (from its `onChange`). */
  update(elements: readonly unknown[], appState: BadgeAppState): void;
}

/** One badge on screen and what it was last set to, so only changes touch the DOM. */
interface Shown {
  element: HTMLDivElement;
  look: string;
  transform: string;
  size: number;
  opacity: number;
}

const BADGE_CLASS = "absolute top-0 left-0 [&>svg]:block [&>svg]:size-full";

/** Brings the layer's badges in line with the scene: direct DOM writes, nothing for React to render. */
function paint(layer: HTMLElement, shown: Map<string, Shown>, elements: readonly unknown[], appState: BadgeAppState) {
  const theme: BadgeTheme = appState.theme === "dark" ? "dark" : "light";
  const seen = new Set<string>();
  for (const badge of screenBadges(elements, appState)) {
    seen.add(badge.shapeId);
    let entry = shown.get(badge.shapeId);
    if (!entry) {
      const element = document.createElement("div");
      element.className = BADGE_CLASS;
      layer.appendChild(element);
      entry = { element, look: "", transform: "", size: -1, opacity: 100 };
      shown.set(badge.shapeId, entry);
    }
    const look = `${badge.componentId} ${theme}`;
    if (entry.look !== look) {
      entry.element.innerHTML = componentBadgeSvg(badge.componentId, theme);
      entry.look = look;
    }
    const transform = `translate(${badge.left}px, ${badge.top}px)${badge.angle ? ` rotate(${badge.angle}rad)` : ""}`;
    if (entry.transform !== transform) {
      entry.element.style.transform = transform;
      entry.transform = transform;
    }
    if (entry.size !== badge.size) {
      entry.element.style.width = entry.element.style.height = `${badge.size}px`;
      entry.size = badge.size;
    }
    if (entry.opacity !== badge.opacity) {
      entry.element.style.opacity = badge.opacity === 100 ? "" : String(badge.opacity / 100);
      entry.opacity = badge.opacity;
    }
  }
  for (const [shapeId, entry] of shown) {
    if (seen.has(shapeId)) continue;
    entry.element.remove();
    shown.delete(shapeId);
  }
}

/**
 * The component badges of the editable canvas (see badges.ts): an overlay inside Excalidraw's
 * `.excalidraw` element (`host`), not part of the drawing, so selecting, dragging and renaming a shape
 * work exactly as without it.
 *
 * - It follows the drawing from the editor's `onChange` (see the handle): every pointer move updates
 *   the badges' styles directly, with no React render.
 * - It sits on Excalidraw's canvas layer (`--zIndex-canvas`, after its canvases in the DOM): above the
 *   drawing, below the interactive canvas (selection handles), the text editor and the UI.
 * - It takes no pointer events, and hides the badge of a shape whose label is being edited.
 * - Badges take the editor's theme (in dark mode, the colours Excalidraw's dark filter gives its canvas)
 *   and their shape's opacity, as in read-only views.
 */
export function ComponentBadges({ host, ref }: { host: HTMLElement | null; ref: Ref<ComponentBadgesHandle> }) {
  const layerRef = useRef<HTMLDivElement>(null);
  // The badges on the layer; null while there is no layer (or the page is hidden).
  const shownRef = useRef<Map<string, Shown> | null>(null);
  // The latest scene, for a layer that mounts (or shows again) after it was reported.
  const latestRef = useRef<[readonly unknown[], BadgeAppState] | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      update(elements, appState) {
        latestRef.current = [elements, appState];
        if (layerRef.current && shownRef.current) paint(layerRef.current, shownRef.current, elements, appState);
      },
    }),
    [],
  );

  // A new layer shows the latest scene at once; its badges go when it does (or when the page is hidden).
  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const shown = new Map<string, Shown>();
    shownRef.current = shown;
    if (latestRef.current) paint(layer, shown, ...latestRef.current);
    return () => {
      for (const entry of shown.values()) entry.element.remove();
      shownRef.current = null;
    };
  }, [host]);

  if (!host) return null;
  return createPortal(
    <div
      ref={layerRef}
      data-slot="component-badges"
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ zIndex: "var(--zIndex-canvas)" }}
    />,
    host,
  );
}
