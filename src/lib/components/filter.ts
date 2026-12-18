/** Lower-cased text the library search matches against: name, short label, aliases and examples. */
export function searchTextOf(doc: { name: string; shortLabel: string; aliases: string[]; examples: string[] }): string {
  return [doc.name, doc.shortLabel, ...doc.aliases, ...doc.examples].join("\n").toLowerCase();
}

/** Items whose search text contains the trimmed, case-insensitive query; all items for a blank query. */
export function filterItems<T extends { searchText: string }>(items: T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  return needle ? items.filter((i) => i.searchText.includes(needle)) : items;
}
