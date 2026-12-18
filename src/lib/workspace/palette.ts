import { CATEGORY_STYLE } from "@/lib/canvas/styles";
import { COMPONENT_CATEGORIES, type ComponentCategory, type ComponentId } from "@/lib/content/constants";

/** What the workspace palette knows about a component (no doc sections). */
export interface PaletteEntry {
  id: ComponentId;
  name: string;
  category: ComponentCategory;
  shortLabel: string;
  aliases: string[];
  examples: string[];
  /** First sentence of the component's intro, shown on hover. */
  summary: string;
}

export interface PaletteGroup<T extends PaletteEntry> {
  category: ComponentCategory;
  label: string;
  items: T[];
}

function matches(entry: PaletteEntry, query: string): boolean {
  const haystack = [entry.name, entry.shortLabel, CATEGORY_STYLE[entry.category].label, ...entry.aliases, ...entry.examples];
  return haystack.some((text) => text.toLowerCase().includes(query));
}

/** Entries matching the query (name, short label, alias, example or category), grouped in category order. */
export function groupPalette<T extends PaletteEntry>(entries: readonly T[], query: string): PaletteGroup<T>[] {
  const q = query.trim().toLowerCase();
  const shown = q ? entries.filter((e) => matches(e, q)) : entries;
  return COMPONENT_CATEGORIES.map((category) => ({
    category,
    label: CATEGORY_STYLE[category].label,
    items: shown.filter((e) => e.category === category),
  })).filter((group) => group.items.length > 0);
}

/** The first sentence: up to a `.`, `!` or `?` followed by whitespace and a capital letter, or the end. */
export function firstSentence(text: string): string {
  const trimmed = text.trim();
  const end = /[.!?](?=\s+[A-Z])/.exec(trimmed);
  return end ? trimmed.slice(0, end.index + 1) : trimmed;
}
