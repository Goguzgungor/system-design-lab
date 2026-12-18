interface Searchable {
  name: string;
  shortLabel: string;
  aliases: string[];
  examples: string[];
}

/** Lower case, Markdown emphasis and code marks dropped, every run of whitespace one space. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A component's search terms, lower-cased: name, short label, aliases and examples. Small: sent with each card. */
export function searchTermsOf(doc: Searchable): string {
  return [doc.name, doc.shortLabel, ...doc.aliases, ...doc.examples].map(normalise).join("\n");
}

/**
 * What the library search matches against: the terms and the text the card shows (its intro and
 * sections, read from the page rather than sent twice), so "consistent hashing" finds the cards that
 * explain it.
 */
export function searchTextOf(terms: string, shownText: string): string {
  return `${terms}\n${normalise(shownText)}`;
}

/** A text node and the block-level element (li, p, h2, ...) that holds it. */
export interface TextRun {
  text: string;
  block: unknown;
}

/**
 * Joins a card's text nodes, with a space only where the block changes, so adjacent blocks
 * (`<li>a</li><li>b</li>`) never fuse into "ab" while inline markup ("`log`.", "**cache**-aside")
 * keeps its words whole.
 */
export function joinShownText(runs: TextRun[]): string {
  let out = "";
  runs.forEach((run, i) => {
    if (i > 0 && run.block !== runs[i - 1].block) out += " ";
    out += run.text;
  });
  return out;
}

/** Items whose search text contains the trimmed, case-insensitive query; all items for a blank query. */
export function filterItems<T extends { searchText: string }>(items: T[], query: string): T[] {
  const needle = normalise(query);
  return needle ? items.filter((i) => i.searchText.includes(needle)) : items;
}
