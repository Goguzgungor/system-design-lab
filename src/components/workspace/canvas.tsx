"use client";

import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI, ExcalidrawInitialDataState, ExcalidrawProps } from "@excalidraw/excalidraw/types";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ComponentBadges, type ComponentBadgesHandle } from "@/components/canvas/component-badges";
import { useResolvedTheme } from "@/hooks/use-theme";
import type { StoredScene } from "@/lib/attempts/types";
import { createLabelEditWatch, fitLabelInShape } from "@/lib/canvas/label-fit";
import { loadExcalidraw, type ExcalidrawModule } from "@/lib/canvas/load-excalidraw";
import { useDprRepaint } from "@/lib/excalidraw/use-dpr-repaint";
import { createEditorPhase } from "@/lib/workspace/editor-phase";
import { initialSceneData, sceneSignature, scrollKeepingCenter, toStoredScene } from "@/lib/workspace/scene";

export interface CanvasHandle {
  api: ExcalidrawImperativeAPI;
  lib: ExcalidrawModule;
  /** The element around the editor (for listeners such as the palette's drop handler). */
  container: HTMLElement;
  /** Moves the keyboard focus into the editor, so keys like Delete act on the canvas. */
  focus(): void;
}

/**
 * Canvas actions that make no sense here are off: opening a file would replace the attempt's drawing,
 * the JSON export dialog offers "export to link", Ctrl/Cmd+S saves the attempt (see the workspace),
 * and the theme follows the app. Image export, background, clear and help stay.
 */
const UI_OPTIONS: ExcalidrawProps["UIOptions"] = {
  canvasActions: { loadScene: false, export: false, saveToActiveFile: false, toggleTheme: false },
};

type EditorProps = Omit<ExcalidrawProps, "excalidrawAPI" | "children"> & {
  onReady: (handle: Pick<CanvasHandle, "api" | "lib">) => void;
};

const Editor = dynamic(
  async () => {
    const lib = await loadExcalidraw();
    const { Excalidraw, MainMenu, WelcomeScreen } = lib;

    function Editor({ onReady, ...props }: EditorProps) {
      return (
        <Excalidraw
          {...props}
          // Called while Excalidraw constructs its editor (after its own async setup), so the handover
          // waits for a microtask instead of updating state mid-render.
          excalidrawAPI={(api) => queueMicrotask(() => onReady({ api, lib }))}
        >
          <MainMenu>
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.SearchMenu />
            <MainMenu.DefaultItems.Help />
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.Separator />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
          </MainMenu>
          <WelcomeScreen>
            <WelcomeScreen.Hints.MenuHint />
            <WelcomeScreen.Hints.ToolbarHint />
            <WelcomeScreen.Hints.HelpHint />
            <WelcomeScreen.Center>
              <WelcomeScreen.Center.Heading>
                Drag components from the palette on the right, or click one to add it.
                <br />
                Connect them with arrows (A). Need more room? Hide the interview and notes with Ctrl/⌘ \, the
                palette with Ctrl/⌘ Shift \.
              </WelcomeScreen.Center.Heading>
            </WelcomeScreen.Center>
          </WelcomeScreen>
        </Excalidraw>
      );
    }
    return Editor;
  },
  {
    ssr: false,
    loading: () => (
      <div className="grid h-full place-items-center text-[13px] text-muted-foreground">Loading canvas…</div>
    ),
  },
);

/** The library tab of Excalidraw's sidebar; the palette replaces the library here. */
const LIBRARY_TAB = "library";

/**
 * Once the candidate has edited a component's label, widens the shape where a word of it would break
 * between its letters (see fitLabelInShape), as its own undoable step.
 */
function fitEditedLabel(api: ExcalidrawImperativeAPI | null, shapeId: string): void {
  if (!api || api.getAppState().viewModeEnabled) return;
  const fitted = fitLabelInShape(api.getSceneElementsIncludingDeleted(), shapeId);
  if (fitted) api.updateScene({ elements: fitted as ExcalidrawElement[], captureUpdate: "IMMEDIATELY" });
}

/**
 * The attempt's Excalidraw canvas. Opens the stored scene, follows the app theme, and reports the
 * saved part of the scene (see `toStoredScene`) whenever it changes. `readOnly` switches to Excalidraw's
 * view mode (pan and zoom only). Component shapes carry their badges (see ComponentBadges).
 *
 * When the canvas changes size (the interview and notes or the palette shown, hidden or resized), the
 * drawing keeps its middle where it was. Moved to a display with another pixel ratio, it is redrawn
 * (see useDprRepaint).
 *
 * Next keeps this page mounted but hidden when you navigate away (React Activity). Hiding unmounts
 * Excalidraw's editor class, which empties its scene; showing it again re-runs its initialisation from
 * `initialData`. So `initialData` is a function returning the latest scene, not the one the page loaded
 * with, and changes are only reported once that initialisation is done (see editor-phase.ts).
 *
 * `renderTopRightUI` fills Excalidraw's top-right corner (the canvas assistant).
 */
export function Canvas({
  scene,
  readOnly = false,
  onSceneChange,
  onReady,
  renderTopRightUI,
}: {
  scene: StoredScene | null;
  readOnly?: boolean;
  onSceneChange: (scene: StoredScene) => void;
  onReady: (handle: CanvasHandle) => void;
  renderTopRightUI?: ExcalidrawProps["renderTopRightUI"];
}) {
  const theme = useResolvedTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const latestSceneRef = useRef(scene);
  const openedRef = useRef(false);
  const [phase] = useState(createEditorPhase);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  // The canvas size Excalidraw last reported, once the scene is open.
  const sizeRef = useRef<{ width: number; height: number } | null>(null);
  const onSceneChangeRef = useRef(onSceneChange);
  const badgesRef = useRef<ComponentBadgesHandle>(null);
  // Which component label is being edited, to fit its shape to it once the edit ends (see label-fit.ts).
  const [labelWatch] = useState(createLabelEditWatch);
  // Excalidraw's own element, where the badges go (once the editor is ready).
  const [badgeHost, setBadgeHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    onSceneChangeRef.current = onSceneChange;
  }, [onSceneChange]);

  useDprRepaint(apiRef);

  // Runs on hide (and unmount): whatever the editor reports next is its emptied scene until it
  // initialises again.
  useLayoutEffect(() => () => phase.hidden(), [phase]);

  // Until the editor first opens a scene, a newer one from the parent replaces it (a draft restored right
  // after hydration); from then on the editor's own changes are the latest.
  useLayoutEffect(() => {
    if (!openedRef.current) latestSceneRef.current = scene;
  }, [scene]);

  const initialData = useCallback(() => {
    openedRef.current = true;
    phase.opening();
    return initialSceneData(latestSceneRef.current) as ExcalidrawInitialDataState;
  }, [phase]);

  const handleReady = useCallback(
    ({ api, lib }: Pick<CanvasHandle, "api" | "lib">) => {
      const container = containerRef.current;
      if (!container) return;
      apiRef.current = api;
      setBadgeHost(container.querySelector<HTMLElement>(".excalidraw"));
      onReady({
        api,
        lib,
        container,
        focus: () => container.querySelector<HTMLElement>(".excalidraw-container")?.focus(),
      });
    },
    [onReady],
  );

  // Excalidraw calls onChange for every state change (selection, hover…); only saved content counts.
  const onChange = useCallback<NonNullable<ExcalidrawProps["onChange"]>>(
    (elements, appState, files) => {
      badgesRef.current?.update(elements, appState);
      const edited = labelWatch(appState.editingTextElement, elements);
      if (edited) queueMicrotask(() => fitEditedLabel(apiRef.current, edited));
      if (appState.openSidebar?.tab === LIBRARY_TAB) {
        queueMicrotask(() => apiRef.current?.updateScene({ appState: { openSidebar: null } }));
      }
      const kind = phase.change(() => sceneSignature(elements, appState, files));
      if (kind === "ignore") return;
      // Excalidraw keeps the top-left corner of the view when its canvas is resized; keep the middle
      // instead. Done here, before the frame is painted; the moved view reports (and saves) next.
      const before = sizeRef.current;
      sizeRef.current = { width: appState.width, height: appState.height };
      const kept = kind !== "baseline" && before ? scrollKeepingCenter(before, appState) : null;
      if (kept && apiRef.current) {
        apiRef.current.updateScene({ appState: kept, captureUpdate: "NEVER" });
        return;
      }
      if (kind !== "changed") return;
      const stored = toStoredScene(elements, appState, files);
      latestSceneRef.current = stored;
      onSceneChangeRef.current(stored);
    },
    [phase, labelWatch],
  );

  return (
    // `isolate` keeps Excalidraw's z-indexes below the app's dialogs. The library button, the library
    // tab and "Add to library" are hidden: the palette replaces the library (see also onChange).
    <div
      ref={containerRef}
      data-slot="canvas"
      className="absolute inset-0 isolate [&_.default-sidebar-trigger]:hidden! [&_[id$=-trigger-library]]:hidden! [&_li[data-testid=addToLibrary]]:hidden!"
    >
      <Editor
        initialData={initialData}
        onChange={onChange}
        onReady={handleReady}
        theme={theme}
        viewModeEnabled={readOnly}
        UIOptions={UI_OPTIONS}
        renderTopRightUI={renderTopRightUI}
      />
      <ComponentBadges host={badgeHost} ref={badgesRef} />
    </div>
  );
}
