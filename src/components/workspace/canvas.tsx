"use client";

import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI, ExcalidrawInitialDataState, ExcalidrawProps } from "@excalidraw/excalidraw/types";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useResolvedTheme } from "@/hooks/use-theme";
import type { StoredScene } from "@/lib/attempts/types";
import { loadExcalidraw, type ExcalidrawModule } from "@/lib/canvas/load-excalidraw";
import { initialSceneData, sceneSignature, toStoredScene } from "@/lib/workspace/scene";

export interface CanvasHandle {
  api: ExcalidrawImperativeAPI;
  lib: ExcalidrawModule;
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
  onReady: (handle: CanvasHandle) => void;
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
                Connect them with arrows (A).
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

/**
 * Where the editor is in its (re)initialisation, as seen from `onChange`:
 * - "waiting": mounted or revealed, but Excalidraw hasn't asked for `initialData` yet. Its scene may be
 *   the empty one it swaps in when hidden, so changes are ignored.
 * - "loading": `initialData` was handed over; the next change is that scene being opened (the baseline).
 * - "ready": changes are the user's and get saved.
 */
type EditorPhase = "waiting" | "loading" | "ready";

/** The library tab of Excalidraw's sidebar; the palette replaces the library here. */
const LIBRARY_TAB = "library";

/**
 * The attempt's Excalidraw canvas. Opens the stored scene, follows the app theme, and reports the
 * saved part of the scene (see `toStoredScene`) whenever it changes.
 *
 * Next keeps this page mounted but hidden when you navigate away (React Activity). Hiding unmounts
 * Excalidraw's editor class, which empties its scene; showing it again re-runs its initialisation from
 * `initialData`. So `initialData` is a function returning the latest scene, not the one the page loaded
 * with, and changes are only reported once that initialisation is done.
 */
export function Canvas({
  scene,
  onSceneChange,
  onReady,
}: {
  scene: StoredScene | null;
  onSceneChange: (scene: StoredScene) => void;
  onReady: (handle: CanvasHandle) => void;
}) {
  const theme = useResolvedTheme();
  const latestSceneRef = useRef(scene);
  const openedRef = useRef(false);
  const phaseRef = useRef<EditorPhase>("waiting");
  const signatureRef = useRef<string | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const onSceneChangeRef = useRef(onSceneChange);
  useEffect(() => {
    onSceneChangeRef.current = onSceneChange;
  }, [onSceneChange]);

  // Runs on hide (and unmount): whatever the editor reports next is its emptied scene until it
  // initialises again.
  useLayoutEffect(
    () => () => {
      phaseRef.current = "waiting";
    },
    [],
  );

  // Until the editor first opens a scene, a newer one from the parent replaces it (a draft restored right
  // after hydration); from then on the editor's own changes are the latest.
  useLayoutEffect(() => {
    if (!openedRef.current) latestSceneRef.current = scene;
  }, [scene]);

  const initialData = useCallback(() => {
    openedRef.current = true;
    phaseRef.current = "loading";
    return initialSceneData(latestSceneRef.current) as ExcalidrawInitialDataState;
  }, []);

  const handleReady = useCallback(
    (handle: CanvasHandle) => {
      apiRef.current = handle.api;
      onReady(handle);
    },
    [onReady],
  );

  // Excalidraw calls onChange for every state change (selection, hover…); only saved content counts.
  const onChange = useCallback<NonNullable<ExcalidrawProps["onChange"]>>((elements, appState, files) => {
    if (appState.openSidebar?.tab === LIBRARY_TAB) {
      queueMicrotask(() => apiRef.current?.updateScene({ appState: { openSidebar: null } }));
    }
    if (phaseRef.current === "waiting") return;
    const signature = sceneSignature(elements, appState, files);
    if (phaseRef.current === "loading") {
      // The scene just opened: the baseline, not a change.
      phaseRef.current = "ready";
      signatureRef.current = signature;
      return;
    }
    if (signature === signatureRef.current) return;
    signatureRef.current = signature;
    const stored = toStoredScene(elements, appState, files);
    latestSceneRef.current = stored;
    onSceneChangeRef.current(stored);
  }, []);

  return (
    // `isolate` keeps Excalidraw's z-indexes below the app's dialogs. The library button, the library
    // tab and "Add to library" are hidden: the palette replaces the library (see also onChange).
    <div
      data-slot="canvas"
      className="absolute inset-0 isolate [&_.default-sidebar-trigger]:hidden! [&_[id$=-trigger-library]]:hidden! [&_li[data-testid=addToLibrary]]:hidden!"
    >
      <Editor
        initialData={initialData}
        onChange={onChange}
        onReady={handleReady}
        theme={theme}
        UIOptions={UI_OPTIONS}
      />
    </div>
  );
}
