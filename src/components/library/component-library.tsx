"use client";

import { SearchIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { filterItems } from "@/lib/components/filter";
import type { ComponentCategory } from "@/lib/content/constants";

export interface LibraryItem {
  id: string;
  category: ComponentCategory;
  /** Lower-cased text the search matches against. */
  searchText: string;
  /** Pre-rendered on the server. */
  card: ReactNode;
}

interface Props {
  items: LibraryItem[];
  categories: { id: ComponentCategory; label: string }[];
}

export function ComponentLibrary({ items, categories }: Props) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const needle = query.trim();
  const visible = filterItems(items, query);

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
            onChange={(e) => setQuery(e.target.value)}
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

      {categories.map((c) => {
        const inCategory = visible.filter((i) => i.category === c.id);
        if (inCategory.length === 0) return null;
        return (
          <section key={c.id} id={`category-${c.id}`} aria-labelledby={`heading-${c.id}`} className="scroll-mt-40">
            <h2
              id={`heading-${c.id}`}
              className="mb-3 text-sm font-semibold tracking-wide text-muted-foreground uppercase"
            >
              {c.label}
              <span className="ml-2 font-normal">{inCategory.length}</span>
            </h2>
            <div className="grid gap-3 md:grid-cols-2">
              {inCategory.map((i) => (
                <div key={i.id} className="min-w-0">
                  {i.card}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
