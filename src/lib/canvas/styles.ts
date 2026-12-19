import { COMPONENT_CATEGORY_BY_ID, type ComponentCategory, type ComponentId } from "@/lib/content/constants";

/**
 * How component shapes look (framework-free). docs/design.md ("Component shapes") explains the scheme:
 *
 * - The hue says the category. Each category has three tones of it from Excalidraw's own palette (open
 *   color shades 1, 2 and 3); the base tone is the category's colour in the palette and the library.
 * - The tone and, for boxes, the corners tell the types of a category apart: neighbours in a drawing
 *   never look the same. Square corners mark network and messaging plumbing (DNS, CDN, load balancer,
 *   queue, event stream); every other box is rounded. Client, the user's device outside our system, is
 *   hollow: white, the canvas's own colour in either theme.
 * - The outline says a role: bold for the primary that takes the writes, dashed for a copy (read
 *   replica) or for what is outside our system (an external service), dotted for what is consulted
 *   beside the request path rather than being a hop or a store of record on it (an index derived from
 *   the records, DNS, a rate limiter).
 */

/** A category's own tones. */
export type CategoryTone = "light" | "base" | "deep";
/** A type's fill: one of its category's tones, or hollow (Client). */
export type Tone = "hollow" | CategoryTone;

/** A hollow shape's fill: white, which Excalidraw's dark filter turns into its dark canvas colour. */
export const HOLLOW_FILL = "#ffffff";

export const CATEGORY_TONES: Record<ComponentCategory, Record<CategoryTone, string>> = {
  edge: { light: "#d0ebff", base: "#a5d8ff", deep: "#74c0fc" },
  compute: { light: "#d3f9d8", base: "#b2f2bb", deep: "#8ce99a" },
  cache: { light: "#ffe3e3", base: "#ffc9c9", deep: "#ffa8a8" },
  database: { light: "#fff3bf", base: "#ffec99", deep: "#ffe066" },
  storage: { light: "#ffd8a8", base: "#ffc078", deep: "#ffa94d" },
  messaging: { light: "#e5dbff", base: "#d0bfff", deep: "#b197fc" },
  observability: { light: "#c5f6fa", base: "#99e9f2", deep: "#66d9e8" },
  external: { light: "#f1f3f5", base: "#e9ecef", deep: "#dee2e6" },
};

export const CATEGORY_STYLE: Record<ComponentCategory, { background: string; label: string }> = {
  edge: { background: CATEGORY_TONES.edge.base, label: "Edge" },
  compute: { background: CATEGORY_TONES.compute.base, label: "Compute" },
  cache: { background: CATEGORY_TONES.cache.base, label: "Cache" },
  database: { background: CATEGORY_TONES.database.base, label: "Databases" },
  storage: { background: CATEGORY_TONES.storage.base, label: "Storage" },
  messaging: { background: CATEGORY_TONES.messaging.base, label: "Messaging" },
  observability: { background: CATEGORY_TONES.observability.base, label: "Observability" },
  external: { background: CATEGORY_TONES.external.base, label: "External" },
};

/**
 * Each category's accent: a deep shade of its hue (Excalidraw's stroke colours where it has one), strong
 * enough for a small icon on white. Component badges are drawn in it.
 */
export const CATEGORY_ACCENT: Record<ComponentCategory, string> = {
  edge: "#1971c2",
  compute: "#2f9e44",
  cache: "#e03131",
  database: "#e67700",
  storage: "#d9480f",
  messaging: "#6741d9",
  observability: "#0c8599",
  external: "#495057",
};

export const STROKE = "#1e1e1e";

export type Outline = "solid" | "bold" | "dashed" | "dotted";
export type Corners = "rounded" | "sharp";

/** A type's cues within its category; unset means the base tone, a solid outline and rounded corners. */
interface TypeStyle {
  tone?: Tone;
  outline?: Outline;
  corners?: Corners;
}

const SHARP = { corners: "sharp" } as const;
const INDEX = { tone: "light", outline: "dotted" } as const;

/**
 * Every type's cues. Pairs often drawn side by side differ by two tone steps, or by a tone step and a
 * corner or outline (Scheduler and Worker; a relational database and a search index). Every pair of edge
 * types does: two tone steps, a step and corners or outline, or, on one tone, corners and outline (six
 * types share four fills). docs/design.md lists the table with its reasons.
 */
const TYPE_STYLE: Record<ComponentId, TypeStyle> = {
  // Edge: the user's device is hollow, outside our system; plumbing is square; DNS and the rate limiter
  // are consulted beside the request path, dotted.
  client: { tone: "hollow" },
  dns: { outline: "dotted", ...SHARP },
  cdn: { tone: "deep", ...SHARP },
  "load-balancer": { tone: "light", ...SHARP },
  "api-gateway": {},
  "rate-limiter": { tone: "deep", outline: "dotted" },
  // Compute: base serves requests, light supports or coordinates other services, deep does the work off
  // the request path.
  "app-server": {},
  service: {},
  "websocket-server": {},
  "auth-service": { tone: "light" },
  "notification-service": { tone: "light" },
  "id-generator": { tone: "light" },
  coordination: { tone: "light" },
  scheduler: { tone: "light" },
  "workflow-engine": { tone: "light" },
  worker: { tone: "deep" },
  "serverless-function": { tone: "deep" },
  "ml-model": { tone: "deep" },
  cache: {},
  // Databases: relational stores in the base tone, other stores of record deep, indexes light and dotted.
  "sql-db": {},
  "primary-db": { outline: "bold" },
  "read-replica": { outline: "dashed" },
  "sharded-db": {},
  "kv-store": { tone: "deep" },
  "document-db": { tone: "deep" },
  "wide-column-db": { tone: "deep" },
  "graph-db": { tone: "deep" },
  "time-series-db": { tone: "deep" },
  "search-index": INDEX,
  "geo-index": INDEX,
  "vector-db": INDEX,
  "object-storage": {},
  "data-warehouse": { tone: "deep" },
  // Messaging: the pipes are square, the processors rounded.
  "message-queue": SHARP,
  "event-stream": { tone: "deep", ...SHARP },
  "stream-processor": { tone: "light" },
  "batch-processor": { tone: "deep" },
  cdc: {},
  monitoring: {},
  logging: { tone: "deep" },
  "third-party-api": { outline: "dashed" },
};

export type Shape = "rectangle" | "ellipse";

export function shapeFor(category: ComponentCategory): Shape {
  return category === "database" || category === "storage" ? "ellipse" : "rectangle";
}

export function SIZE_FOR(shape: Shape): { width: number; height: number } {
  return shape === "ellipse" ? { width: 180, height: 84 } : { width: 180, height: 72 };
}

export interface ComponentLook {
  shape: Shape;
  tone: Tone;
  backgroundColor: string;
  outline: Outline;
  /** Always "rounded" for ellipses. */
  corners: Corners;
}

/** How a component type is drawn. */
export function componentLook(id: ComponentId): ComponentLook {
  const category = COMPONENT_CATEGORY_BY_ID[id];
  const { tone = "base", outline = "solid", corners = "rounded" } = TYPE_STYLE[id];
  const shape = shapeFor(category);
  return {
    shape,
    tone,
    backgroundColor: tone === "hollow" ? HOLLOW_FILL : CATEGORY_TONES[category][tone],
    outline,
    corners: shape === "rectangle" ? corners : "rounded",
  };
}

/** Excalidraw's adaptive corner radius (a quarter of the short side, at most 32). */
export const ROUNDED = { type: 3 } as const;
/** Stroke width of a bold outline (Excalidraw's widest); others keep its default, 2. */
const BOLD_STROKE_WIDTH = 4;

/**
 * A component type's look as Excalidraw element fields: the fill, the outline where it is not the
 * default solid one, and for a box its corners (Excalidraw's adaptive radius, or none).
 */
export function componentElementStyle(id: ComponentId): {
  backgroundColor: string;
  strokeStyle?: "dashed" | "dotted";
  strokeWidth?: number;
  roundness?: typeof ROUNDED | null;
} {
  const look = componentLook(id);
  return {
    backgroundColor: look.backgroundColor,
    ...(look.outline === "dashed" || look.outline === "dotted" ? { strokeStyle: look.outline } : {}),
    ...(look.outline === "bold" ? { strokeWidth: BOLD_STROKE_WIDTH } : {}),
    ...(look.shape === "rectangle" ? { roundness: look.corners === "sharp" ? null : ROUNDED } : {}),
  };
}
