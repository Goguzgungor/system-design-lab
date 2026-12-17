import type { ComponentId } from "@/lib/content/constants";
import type { KeyPoint } from "@/lib/content/schema";
import type { ExtractedGraph } from "./extract";

export function keyPointHints(keyPoints: KeyPoint[], g: ExtractedGraph): Record<string, ComponentId[]> {
  const present = new Set(g.nodes.map((n) => n.componentId));
  const hints: Record<string, ComponentId[]> = {};
  for (const kp of keyPoints) {
    hints[kp.id] = kp.signals.filter((s) => present.has(s));
  }
  return hints;
}
