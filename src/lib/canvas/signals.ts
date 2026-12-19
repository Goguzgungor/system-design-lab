import { COMPONENT_SATISFIES, type ComponentId } from "@/lib/content/constants";
import type { KeyPoint } from "@/lib/content/schema";
import type { ExtractedGraph } from "./extract";

/** Each key point's signals that the drawing has (a component counts as those it satisfies too). */
export function keyPointHints(keyPoints: KeyPoint[], g: ExtractedGraph): Record<string, ComponentId[]> {
  const present = new Set<ComponentId>();
  for (const { componentId } of g.nodes) {
    if (!componentId) continue;
    present.add(componentId);
    for (const satisfied of COMPONENT_SATISFIES[componentId] ?? []) present.add(satisfied);
  }
  const hints: Record<string, ComponentId[]> = {};
  for (const kp of keyPoints) {
    hints[kp.id] = kp.signals.filter((s) => present.has(s));
  }
  return hints;
}
