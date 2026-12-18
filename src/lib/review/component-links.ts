import { COMPONENT_NAME_BY_ID, type ComponentId } from "@/lib/content/constants";

/** The component's card in the library (/components scrolls to it). */
export function componentHref(id: ComponentId): string {
  return `/components#${id}`;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Library names, also in the plural ("read replicas", "caches").
const PATTERNS = (Object.entries(COMPONENT_NAME_BY_ID) as [ComponentId, string][]).map(([id, name]) => ({
  id,
  pattern: new RegExp(`\\b${escape(name)}(?:e?s)?\\b`, "i"),
}));

/**
 * The library components a text (an evaluation gap) names, by their library name, in the order they
 * appear and at most `max`: links for reading up on what was missing.
 */
export function componentsMentioned(text: string, max = 3): ComponentId[] {
  return PATTERNS.flatMap(({ id, pattern }) => {
    const match = pattern.exec(text);
    return match ? [{ id, at: match.index }] : [];
  })
    .sort((a, b) => a.at - b.at)
    .slice(0, max)
    .map((m) => m.id);
}
