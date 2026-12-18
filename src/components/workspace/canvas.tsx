"use client";

import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI, ExcalidrawInitialDataState, ExcalidrawProps } from "@excalidraw/excalidraw/types";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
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
 * The attempt's Excalidraw canvas. Opens the stored scene, follows the app theme, and reports the
 * saved part of the scene (see `toStoredScene`) whenever it changes.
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
  const [initialData] = useState(() => initialSceneData(scene) as ExcalidrawInitialDataState);
  const onSceneChangeRef = useRef(onSceneChange);
  useEffect(() => {
    onSceneChangeRef.current = onSceneChange;
  }, [onSceneChange]);

  // Excalidraw calls onChange for every state change (selection, hover…); only saved content counts.
  // The first call is the stored scene being opened.
  const signatureRef = useRef<string | null>(null);
  const onChange = useCallback<NonNullable<ExcalidrawProps["onChange"]>>((elements, appState, files) => {
    const signature = sceneSignature(elements, appState, files);
    const first = signatureRef.current === null;
    if (signature === signatureRef.current) return;
    signatureRef.current = signature;
    if (!first) onSceneChangeRef.current(toStoredScene(elements, appState, files));
  }, []);

  return (
    // `isolate` keeps Excalidraw's z-indexes below the app's dialogs; its library button is hidden
    // because the palette replaces the library.
    <div data-slot="canvas" className="absolute inset-0 isolate [&_.default-sidebar-trigger]:hidden!">
      <Editor
        initialData={initialData}
        onChange={onChange}
        onReady={onReady}
        theme={theme}
        UIOptions={UI_OPTIONS}
      />
    </div>
  );
}
