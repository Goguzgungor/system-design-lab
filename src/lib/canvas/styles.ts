import type { ComponentCategory } from "@/lib/content/constants";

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

export const STROKE = "#1e1e1e";

export type Shape = "rectangle" | "ellipse";

export function shapeFor(category: ComponentCategory): Shape {
  return category === "database" || category === "storage" ? "ellipse" : "rectangle";
}

export function SIZE_FOR(shape: Shape): { width: number; height: number } {
  return shape === "ellipse" ? { width: 180, height: 84 } : { width: 180, height: 72 };
}
