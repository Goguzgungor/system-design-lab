"use client";

import { SearchIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { filterItems, joinShownText, searchTextOf, type TextRun } from "@/lib/components/filter";
import type { ComponentCategory } from "@/lib/content/constants";

export interface LibraryItem {
  id: string;
  category: ComponentCategory;
  /** Lower-cased search terms (see searchTermsOf); the card's own text is read from the page. */
  terms: string;
  /** Pre-rendered on the server. */
  card: ReactNode;
}

interface Props {
  items: LibraryItem[];
  categories: { id: ComponentCategory; label: string }[];
}

const BLOCK_SELECTOR = "li,p,h1,h2,h3,h4,h5,h6,div,section,article,header,footer,ul,ol,dl,dt,dd,td,th,tr,pre,blockquote,figure";

/** The text a card shows, without the labels every card repeats (marked `data-search-skip`). */
function shownText(card: Element): string {
  const walker = document.createTreeWalker(card, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node instanceof HTMLElement && "searchSkip" in node.dataset ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const runs: TextRun[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      runs.push({ text: node.nodeValue ?? "", block: node.parentElement?.closest(BLOCK_SELECTOR) ?? card });
    }
  }
  return joinShownText(runs);
}

/**
 * The component cards by category, with a search over each card's terms and text. Every card stays
 * in the page (a search hides the others), so the cards' text is read from it once, at the first
 * search, instead of being sent a second time for the search.
 */
export function ComponentLibrary({ items, categories }: Props) {
  const [query, setQuery] = useState("");
  // Card id → the text it shows; null until the first search.
  const [shown, setShown] = useState<Map<string, string> | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const needle = query.trim();
  const searchable = useMemo(
    () => items.map((item) => ({ ...item, searchText: searchTextOf(item.terms, shown?.get(item.id) ?? "") })),
    [items, shown],
  );
  const visible = filterItems(searchable, query);
  const visibleIds = new Set(visible.map((i) => i.id));

  function search(next: string) {
    if (!shown && next.trim()) {
      const texts = new Map<string, string>();
      for (const card of listRef.current?.querySelectorAll<HTMLElement>("[data-library-item]") ?? []) {
        texts.set(card.dataset.libraryItem ?? "", shownText(card));
      }
      setShown(texts);
    }
    setQuery(next);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      inputRef.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Re-apply the #hash scroll once after hydration in case layout shifted.
  useEffect(() => {
    let id = "";
    try {
      id = decodeURIComponent(window.location.hash.slice(1));
    } catch {
      return; // malformed fragment: leave the page where it is
    }
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <div className="sticky top-0 z-10 -mx-2 flex flex-col gap-3 bg-background/90 px-2 py-2 backdrop-blur">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Search by name, alias or example"
            aria-label="Search components"
            className="pr-10 pl-8"
          />
          <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border px-1.5 text-xs text-muted-foreground">
            /
          </kbd>
        </div>
        <nav aria-label="Categories" className="flex flex-wrap gap-1.5 text-sm">
          {categories.map((c) => (
            <a
              key={c.id}
              href={`#category-${c.id}`}
              className="rounded-full border px-2.5 py-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {c.label}
            </a>
          ))}
        </nav>
        <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
          {needle ? `${visible.length} of ${items.length} components` : `${items.length} components`}
        </p>
      </div>

      {visible.length === 0 && (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No component matches &ldquo;{query.trim()}&rdquo;. Try a name, an alias such as &ldquo;LB&rdquo;, or a
          product example.
        </p>
      )}

      <div ref={listRef} className="contents">
        {categories.map((c) => {
          const inCategory = items.filter((i) => i.category === c.id);
          const shownCount = inCategory.filter((i) => visibleIds.has(i.id)).length;
          if (inCategory.length === 0) return null;
          return (
            <section
              key={c.id}
              id={`category-${c.id}`}
              aria-labelledby={`heading-${c.id}`}
              hidden={shownCount === 0}
              className="scroll-mt-40"
            >
              <h2
                id={`heading-${c.id}`}
                className="mb-3 text-sm font-semibold tracking-wide text-muted-foreground uppercase"
              >
                {c.label}
                <span className="ml-2 font-normal">{shownCount}</span>
              </h2>
              <div className="grid gap-3 md:grid-cols-2">
                {inCategory.map((i) => (
                  <div key={i.id} data-library-item={i.id} hidden={!visibleIds.has(i.id)} className="min-w-0">
                    {i.card}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
