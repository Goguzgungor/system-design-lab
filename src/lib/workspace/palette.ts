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

/** Whether a word of `text` starts with `query` (both lower case). */
function startsWord(text: string, query: string): boolean {
  for (let at = text.indexOf(query); at !== -1; at = text.indexOf(query, at + 1)) {
    if (at === 0 || !/[a-z0-9]/.test(text[at - 1])) return true;
  }
  return false;
}

/**
 * How well an entry matches the (trimmed, lower-case) query, best first, or null for no match. Its own
 * name (or short label) first: 0 it is the query; 1 one of its words starts with it; 2 it contains it.
 * Then its aliases: 3 one is the query; 4 a word of one starts with it; 5 one contains it. Then 6 an
 * example product contains it; 7 its category does; 8 a word of its description starts with it.
 */
function rank(entry: PaletteEntry, query: string): number | null {
  const names = [entry.name, entry.shortLabel].map((text) => text.toLowerCase());
  const aliases = entry.aliases.map((text) => text.toLowerCase());
  if (names.includes(query)) return 0;
  if (names.some((text) => startsWord(text, query))) return 1;
  if (names.some((text) => text.includes(query))) return 2;
  if (aliases.includes(query)) return 3;
  if (aliases.some((text) => startsWord(text, query))) return 4;
  if (aliases.some((text) => text.includes(query))) return 5;
  if (entry.examples.some((text) => text.toLowerCase().includes(query))) return 6;
  if (CATEGORY_STYLE[entry.category].label.toLowerCase().includes(query)) return 7;
  if (startsWord(entry.summary.toLowerCase(), query)) return 8;
  return null;
}

/** Every entry grouped by category, in category order (the palette without a search). */
export function groupPalette<T extends PaletteEntry>(entries: readonly T[]): PaletteGroup<T>[] {
  return COMPONENT_CATEGORIES.map((category) => ({
    category,
    label: CATEGORY_STYLE[category].label,
    items: entries.filter((entry) => entry.category === category),
  })).filter((group) => group.items.length > 0);
}

/**
 * Entries matching the query (name, short label, alias, example, category or description) in one list,
 * best hits first (see `rank`), ties in category order. A blank query matches everything.
 */
export function searchPalette<T extends PaletteEntry>(entries: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  const order = (entry: T) => COMPONENT_CATEGORIES.indexOf(entry.category);
  return entries
    .flatMap((entry) => {
      const r = q ? rank(entry, q) : 0;
      return r === null ? [] : [{ entry, rank: r }];
    })
    .sort((a, b) => a.rank - b.rank || order(a.entry) - order(b.entry))
    .map((hit) => hit.entry);
}

/** The first sentence: up to a `.`, `!` or `?` followed by whitespace and a capital letter, or the end. */
export function firstSentence(text: string): string {
  const trimmed = text.trim();
  const end = /[.!?](?=\s+[A-Z])/.exec(trimmed);
  return end ? trimmed.slice(0, end.index + 1) : trimmed;
}
