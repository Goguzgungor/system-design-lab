interface Searchable {
  name: string;
  shortLabel: string;
  aliases: string[];
  examples: string[];
  /** The card's text (intro and sections), so "consistent hashing" finds the cards that explain it. */
  intro?: string;
  sections?: Record<string, string>;
}

/** Lower case, Markdown emphasis and code marks dropped, every run of whitespace one space. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lower-cased text the library search matches against: name, short label, aliases, examples and the card's text. */
export function searchTextOf(doc: Searchable): string {
  const body = [doc.intro ?? "", ...Object.values(doc.sections ?? {})];
  return [doc.name, doc.shortLabel, ...doc.aliases, ...doc.examples, ...body].map(normalise).join("\n");
}

/** Items whose search text contains the trimmed, case-insensitive query; all items for a blank query. */
export function filterItems<T extends { searchText: string }>(items: T[], query: string): T[] {
  const needle = normalise(query);
  return needle ? items.filter((i) => i.searchText.includes(needle)) : items;
}
