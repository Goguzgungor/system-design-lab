import fs from "node:fs/promises";
import path from "node:path";
import { connection } from "next/server";

/**
 * Excalidraw's font files, served from the installed package. `loadExcalidraw` points
 * `window.EXCALIDRAW_ASSET_PATH` here, so the editor never fetches fonts from a CDN.
 */
const FONTS_DIR = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  "node_modules",
  "@excalidraw",
  "excalidraw",
  "dist",
  "prod",
  "fonts",
);
/** `<Family>/<file>.woff2`: no other characters, so no path can leave FONTS_DIR. */
const FONT_FILE = /^[A-Za-z0-9]+\/[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*\.woff2$/;

export async function GET(_request: Request, { params }: RouteContext<"/excalidraw-assets/[...path]">) {
  await connection();
  const [root, ...rest] = (await params).path;
  const file = rest.join("/");
  if (root !== "fonts" || !FONT_FILE.test(file)) return new Response(null, { status: 404 });
  try {
    const data = await fs.readFile(path.join(/*turbopackIgnore: true*/ FONTS_DIR, file));
    return new Response(new Uint8Array(data), {
      headers: { "content-type": "font/woff2", "cache-control": "public, max-age=604800" },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
