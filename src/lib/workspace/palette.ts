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
 * How well an entry matches the (trimmed, lower-case) query, best first, or null for no match:
 * 0 its name, short label or an alias is the query; 1 a word of its name or short label starts with
 * it; 2 a word of an alias does; 3 one of them contains it; 4 an example product contains it; 5 its
 * category does; 6 a word of its description starts with it.
 */
function rank(entry: PaletteEntry, query: string): number | null {
  const names = [entry.name, entry.shortLabel].map((text) => text.toLowerCase());
  const aliases = entry.aliases.map((text) => text.toLowerCase());
  if (names.includes(query) || aliases.includes(query)) return 0;
  if (names.some((text) => startsWord(text, query))) return 1;
  if (aliases.some((text) => startsWord(text, query))) return 2;
  if ([...names, ...aliases].some((text) => text.includes(query))) return 3;
  if (entry.examples.some((text) => text.toLowerCase().includes(query))) return 4;
  if (CATEGORY_STYLE[entry.category].label.toLowerCase().includes(query)) return 5;
  if (startsWord(entry.summary.toLowerCase(), query)) return 6;
  return null;
}

/**
 * Entries matching the query (name, short label, alias, example, category or description), grouped by
 * category. Without a query, every entry in category order. With one, the best hits come first: a
 * group's place is its best hit's rank (ties in category order), and its entries are ordered by rank.
 */
export function groupPalette<T extends PaletteEntry>(entries: readonly T[], query: string): PaletteGroup<T>[] {
  const q = query.trim().toLowerCase();
  const ranked = entries.flatMap((entry) => {
    const r = q ? rank(entry, q) : 0;
    return r === null ? [] : [{ entry, rank: r }];
  });
  const groups = COMPONENT_CATEGORIES.map((category) => {
    const hits = ranked.filter((hit) => hit.entry.category === category).sort((a, b) => a.rank - b.rank);
    return { category, label: CATEGORY_STYLE[category].label, best: hits[0]?.rank ?? Infinity, items: hits.map((hit) => hit.entry) };
  });
  return groups
    .filter((group) => group.items.length > 0)
    .sort((a, b) => a.best - b.best)
    .map(({ category, label, items }) => ({ category, label, items }));
}

/** The first sentence: up to a `.`, `!` or `?` followed by whitespace and a capital letter, or the end. */
export function firstSentence(text: string): string {
  const trimmed = text.trim();
  const end = /[.!?](?=\s+[A-Z])/.exec(trimmed);
  return end ? trimmed.slice(0, end.index + 1) : trimmed;
}
