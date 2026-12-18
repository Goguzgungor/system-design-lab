/**
 * Loads Excalidraw in the browser. Excalidraw builds its font registry once per page and resolves font
 * files against `window.EXCALIDRAW_ASSET_PATH`, falling back to esm.sh. Every import of the package
 * goes through here so that the path is set first: fonts then come from the app
 * (`src/app/excalidraw-assets/[...path]/route.ts`) and the canvas works offline.
 */

const EXCALIDRAW_ASSET_PATH = "/excalidraw-assets/";

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}

export type ExcalidrawModule = typeof import("@excalidraw/excalidraw");

export function loadExcalidraw(): Promise<ExcalidrawModule> {
  window.EXCALIDRAW_ASSET_PATH = EXCALIDRAW_ASSET_PATH;
  return import("@excalidraw/excalidraw");
}
