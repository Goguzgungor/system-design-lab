import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import { COMPONENT_CATEGORY_BY_ID, type ComponentId } from "@/lib/content/constants";
import { CATEGORY_STYLE, SIZE_FOR, STROKE, shapeFor, strokeFor } from "./styles";

export function componentSkeleton(
  c: { id: ComponentId; name: string },
  at: { x: number; y: number },
  opts: { elementId?: string; label?: string; size?: { width: number; height: number } } = {},
): ExcalidrawElementSkeleton {
  const category = COMPONENT_CATEGORY_BY_ID[c.id];
  const shape = shapeFor(category);
  const { width, height } = opts.size ?? SIZE_FOR(shape);
  return {
    type: shape,
    ...(opts.elementId ? { id: opts.elementId } : {}),
    x: at.x,
    y: at.y,
    width,
    height,
    backgroundColor: CATEGORY_STYLE[category].background,
    strokeColor: STROKE,
    ...strokeFor(c.id),
    fillStyle: "solid",
    ...(shape === "rectangle" ? { roundness: { type: 3 } } : {}),
    label: { text: opts.label ?? c.name, fontSize: 16 },
    customData: { componentId: c.id },
  } as ExcalidrawElementSkeleton;
}
