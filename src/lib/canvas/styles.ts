import type { ComponentCategory, ComponentId } from "@/lib/content/constants";

export const CATEGORY_STYLE: Record<ComponentCategory, { background: string; label: string }> = {
  edge: { background: "#a5d8ff", label: "Edge" },
  compute: { background: "#b2f2bb", label: "Compute" },
  cache: { background: "#ffc9c9", label: "Cache" },
  database: { background: "#ffec99", label: "Databases" },
  storage: { background: "#ffd8a8", label: "Storage" },
  messaging: { background: "#d0bfff", label: "Messaging" },
  observability: { background: "#e9ecef", label: "Observability" },
  external: { background: "#fcc2d7", label: "External" },
};

/**
 * Each category's accent: a deep shade of its background's hue (Excalidraw's stroke colours where it
 * has one), strong enough for a small icon on white. Component badges are drawn in it.
 */
export const CATEGORY_ACCENT: Record<ComponentCategory, string> = {
  edge: "#1971c2",
  compute: "#2f9e44",
  cache: "#e03131",
  database: "#e67700",
  storage: "#d9480f",
  messaging: "#6741d9",
  observability: "#495057",
  external: "#c2255c",
};

export const STROKE = "#1e1e1e";

/** A component's own outline: Read Replica dashed, Primary DB (Writes) bold, the rest Excalidraw's default. */
export function strokeFor(id: ComponentId): { strokeStyle?: "dashed"; strokeWidth?: number } {
  if (id === "read-replica") return { strokeStyle: "dashed" };
  if (id === "primary-db") return { strokeWidth: 4 };
  return {};
}

export type Shape = "rectangle" | "ellipse";

export function shapeFor(category: ComponentCategory): Shape {
  return category === "database" || category === "storage" ? "ellipse" : "rectangle";
}

export function SIZE_FOR(shape: Shape): { width: number; height: number } {
  return shape === "ellipse" ? { width: 180, height: 84 } : { width: 180, height: 72 };
}
