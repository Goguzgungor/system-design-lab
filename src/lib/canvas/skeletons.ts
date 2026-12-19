import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { ComponentId } from "@/lib/content/constants";
import { SIZE_FOR, STROKE, componentElementStyle, componentLook } from "./styles";

export function componentSkeleton(
  c: { id: ComponentId; name: string },
  at: { x: number; y: number },
  opts: { elementId?: string; label?: string; size?: { width: number; height: number } } = {},
): ExcalidrawElementSkeleton {
  const { shape } = componentLook(c.id);
  const { width, height } = opts.size ?? SIZE_FOR(shape);
  return {
    type: shape,
    ...(opts.elementId ? { id: opts.elementId } : {}),
    x: at.x,
    y: at.y,
    width,
    height,
    strokeColor: STROKE,
    fillStyle: "solid",
    // The type's fill, outline and corners (see styles.ts).
    ...componentElementStyle(c.id),
    label: { text: opts.label ?? c.name, fontSize: 16 },
    customData: { componentId: c.id },
  } as ExcalidrawElementSkeleton;
}
