import { COMPONENT_CATEGORY_BY_ID, COMPONENT_NAME_BY_ID, type ComponentId } from "@/lib/content/constants";
import { COMPONENT_ICONS } from "./component-icons";
import { CATEGORY_ACCENT } from "./styles";

/**
 * Component badges (framework-free): a small circle with the component's icon in its category's accent
 * colour, straddling a component shape's outline at its upper left, clear of the centred label.
 *
 * The editable canvas shows them as an overlay (see ComponentBadges, placed by `screenBadges`), so
 * they are never part of the drawing. Read-only and static renders get them as image elements from
 * `withBadges`, which are never saved.
 */

export type BadgeTheme = "light" | "dark";

/** A badge's diameter, in scene units. */
export const BADGE_SIZE = 28;

/** The badge's own background, inside its accent ring. */
const BADGE_FILL = "#ffffff";
/** Room between the ring and the icon (24 × 24 lucide drawing scaled into the rest). */
const ICON_INSET = 6;

interface Point {
  x: number;
  y: number;
}

interface ShapeBox {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a shape's badge goes, in scene units: the top-left corner of its square. */
export function badgeBox(shape: ShapeBox): { x: number; y: number; size: number } {
  const { x, y } = badgeCentre(shape);
  return { x: x - BADGE_SIZE / 2, y: y - BADGE_SIZE / 2, size: BADGE_SIZE };
}

function badgeCentre({ type, x, y, width, height }: ShapeBox): Point {
  // On the outline, halfway round from the top to the left.
  if (type === "ellipse") return { x: x + (width / 2) * (1 - Math.SQRT1_2), y: y + (height / 2) * (1 - Math.SQRT1_2) };
  if (type === "diamond") return { x: x + width / 4, y: y + height / 4 };
  // On the top edge, past the rounded corner (Excalidraw's adaptive radius is a quarter of a short side, at most 32).
  return { x: x + Math.min(BADGE_SIZE, width / 4), y };
}

type El = Record<string, unknown>;

interface ComponentShape extends ShapeBox {
  id: string;
  componentId: ComponentId;
  angle: number;
  opacity: number;
}

const SHAPE_TYPES = new Set(["rectangle", "ellipse", "diamond"]);

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The live shapes from the palette (those that remember their component), in drawing order. */
function componentShapes(elements: readonly unknown[]): ComponentShape[] {
  const shapes: ComponentShape[] = [];
  for (const e of elements) {
    if (typeof e !== "object" || e === null) continue;
    const el = e as El;
    const componentId = (el.customData as El | undefined)?.componentId;
    if (
      el.isDeleted === true ||
      typeof el.id !== "string" ||
      typeof el.type !== "string" ||
      !SHAPE_TYPES.has(el.type) ||
      typeof componentId !== "string" ||
      !Object.hasOwn(COMPONENT_NAME_BY_ID, componentId) ||
      ![el.x, el.y, el.width, el.height].every(finite)
    ) {
      continue;
    }
    shapes.push({
      id: el.id,
      type: el.type,
      componentId: componentId as ComponentId,
      x: el.x as number,
      y: el.y as number,
      width: el.width as number,
      height: el.height as number,
      angle: finite(el.angle) ? el.angle : 0,
      opacity: finite(el.opacity) ? el.opacity : 100,
    });
  }
  return shapes;
}

/** A shape's badge box, turned with the shape around the shape's centre (as if grouped with it). */
function placeBadge(shape: ComponentShape): { x: number; y: number; size: number; angle: number } {
  const box = badgeBox(shape);
  if (!shape.angle) return { ...box, angle: 0 };
  const half = box.size / 2;
  const mid = { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 };
  const dx = box.x + half - mid.x;
  const dy = box.y + half - mid.y;
  const [cos, sin] = [Math.cos(shape.angle), Math.sin(shape.angle)];
  return {
    x: mid.x + dx * cos - dy * sin - half,
    y: mid.y + dx * sin + dy * cos - half,
    size: box.size,
    angle: shape.angle,
  };
}

/** What `screenBadges` reads of Excalidraw's appState. */
export interface BadgeView {
  scrollX: number;
  scrollY: number;
  zoom: { value: number };
  /** The text being edited; a shape's label has the shape as its container. */
  editingTextElement?: { id: string; containerId?: string | null } | null;
}

/** A badge on the editor's screen, in CSS pixels from the canvas's top-left corner. */
export interface ScreenBadge {
  shapeId: string;
  componentId: ComponentId;
  left: number;
  top: number;
  size: number;
  /** Radians, clockwise, around the badge's centre. */
  angle: number;
  /** The shape's opacity, 0–100 as Excalidraw stores it. */
  opacity: number;
}

/**
 * The badges the editor's overlay shows for a scene in a view: one per live component shape, except
 * the shape whose label is being edited (the badge would sit on the text editor). Each takes its
 * shape's opacity, as in read-only views (see withBadges).
 */
export function screenBadges(elements: readonly unknown[], view: BadgeView): ScreenBadge[] {
  const editing = view.editingTextElement?.containerId ?? null;
  const zoom = view.zoom.value;
  return componentShapes(elements)
    .filter((shape) => shape.id !== editing)
    .map((shape) => {
      const box = placeBadge(shape);
      return {
        shapeId: shape.id,
        componentId: shape.componentId,
        left: (box.x + view.scrollX) * zoom,
        top: (box.y + view.scrollY) * zoom,
        size: box.size * zoom,
        angle: box.angle,
        opacity: shape.opacity,
      };
    });
}

/**
 * Excalidraw's dark mode filter, `invert(93%) hue-rotate(180deg)` (its THEME_FILTER), applied to one
 * sRGB colour: what a colour drawn on its canvas looks like in dark mode.
 */
export function darkModeColour(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => 0.93 - 0.86 * (parseInt(hex.slice(i, i + 2), 16) / 255));
  // The CSS hue-rotate matrix at 180 degrees.
  const rotated = [-0.574 * r + 1.43 * g + 0.144 * b, 0.426 * r + 0.43 * g + 0.144 * b, 0.426 * r + 1.43 * g - 0.856 * b];
  const byte = (c: number) =>
    Math.round(Math.min(1, Math.max(0, c)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${rotated.map(byte).join("")}`;
}

const escapeXml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * A component's badge as an SVG document of BADGE_SIZE: its icon in its category's accent colour, in a
 * ring of the same colour on white. The dark one has the colours Excalidraw's dark filter turns the
 * light one into, so the editor's overlay matches the badges Excalidraw draws itself.
 */
export function componentBadgeSvg(id: ComponentId, theme: BadgeTheme): string {
  const accent = CATEGORY_ACCENT[COMPONENT_CATEGORY_BY_ID[id]];
  const [fill, ink] = theme === "dark" ? [darkModeColour(BADGE_FILL), darkModeColour(accent)] : [BADGE_FILL, accent];
  const half = BADGE_SIZE / 2;
  const scale = Number(((BADGE_SIZE - 2 * ICON_INSET) / 24).toFixed(4));
  const icon = COMPONENT_ICONS[id].node
    .map(([tag, attrs]) => {
      const fields = Object.entries(attrs).map(([key, value]) => ` ${key}="${escapeXml(value)}"`);
      return `<${tag}${fields.join("")}/>`;
    })
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${BADGE_SIZE}" height="${BADGE_SIZE}" viewBox="0 0 ${BADGE_SIZE} ${BADGE_SIZE}">` +
    `<circle cx="${half}" cy="${half}" r="${half - 0.75}" fill="${fill}" stroke="${ink}" stroke-width="1.5"/>` +
    `<g transform="translate(${ICON_INSET} ${ICON_INSET}) scale(${scale})" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
    `${icon}</g></svg>`
  );
}

/** The Excalidraw file id of a component's badge in one theme's colours. */
export function badgeFileId(id: ComponentId, theme: BadgeTheme): string {
  return `badge-${id}-${theme}`;
}

/** An Excalidraw binary file (its BinaryFileData) holding a badge. */
export interface BadgeFile {
  id: string;
  dataURL: string;
  mimeType: "image/svg+xml";
  created: number;
}

/**
 * The elements with a badge image added after them for each live component shape, and the badges'
 * files, for a read-only or static Excalidraw render (never for a scene that is saved). The input is
 * not changed. Each badge remembers its shape as `customData.badgeOf` and takes its opacity.
 *
 * Excalidraw draws SVG images through its dark-mode filter (it counter-filters only raster images),
 * in its canvas and in `exportToSvg` alike, so the files hold the light badge whatever the theme: in
 * dark mode the filter turns it into the dark one. The same scene serves both themes.
 */
export function withBadges(elements: readonly unknown[]): { elements: unknown[]; files: Record<string, BadgeFile> } {
  const badges: El[] = [];
  const files: Record<string, BadgeFile> = {};
  for (const shape of componentShapes(elements)) {
    const fileId = badgeFileId(shape.componentId, "light");
    files[fileId] ??= {
      id: fileId,
      dataURL: `data:image/svg+xml;base64,${btoa(componentBadgeSvg(shape.componentId, "light"))}`,
      mimeType: "image/svg+xml",
      created: 0,
    };
    const box = placeBadge(shape);
    badges.push({
      id: `badge-${shape.id}`,
      type: "image",
      x: box.x,
      y: box.y,
      width: box.size,
      height: box.size,
      angle: box.angle,
      opacity: shape.opacity,
      fileId,
      status: "saved",
      scale: [1, 1],
      crop: null,
      strokeColor: "transparent",
      backgroundColor: "transparent",
      isDeleted: false,
      locked: true,
      customData: { badgeOf: shape.id },
    });
  }
  return { elements: [...elements, ...badges], files };
}
