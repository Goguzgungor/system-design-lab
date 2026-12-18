"use client";

import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon, SearchIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { DifficultyBadge, DifficultyGlyph } from "@/components/questions/difficulty-badge";
import { OpenAttemptIcon, QuestionStatusLabel, StatusIcon } from "@/components/questions/question-status";
import { RelativeTime } from "@/components/relative-time";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DIFFICULTIES, QUESTION_CATEGORIES, type QuestionCategory } from "@/lib/content/constants";
import type { QuestionQuality } from "@/lib/dashboard/quality";
import { categoryLabel, difficultyLabel, statusFilterLabel, statusLabel } from "@/lib/labels";
import {
  EMPTY_FILTERS,
  QUESTION_STATUSES,
  applyFilters,
  filtersToSearch,
  hasActiveFilters,
  nextSort,
  parseFilters,
  type QuestionFilters,
  type QuestionRow,
  type QuestionSort,
  type SortKey,
  type StatusFilter,
} from "@/lib/questions/filters";
import { questionHref } from "@/lib/routes";
import { cn } from "@/lib/utils";

const SEARCH_URL_DELAY_MS = 250;

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/**
 * The question catalog with search, difficulty / category / status filters and sortable columns.
 * Filter state lives in the query string (written with `history.replaceState`, so it survives reload and
 * back/forward without adding history entries). Keyboard: `/` focuses search, ↓ moves into the rows,
 * ↑ ↓ (or j k) move between rows, Enter opens one.
 */
export function QuestionTable({
  rows,
  quality = {},
  now,
  className,
}: {
  rows: QuestionRow[];
  /** Best evaluation per question (see `computeQuality`); questions without one are absent. */
  quality?: Record<string, QuestionQuality>;
  now: number;
  className?: string;
}) {
  const searchParams = useSearchParams();
  const urlFilters = useMemo(() => parseFilters(searchParams), [searchParams]);

  // The search box is local state so typing never waits on the URL; the URL catches up after a pause.
  // When the URL's `q` changes, adopt it (links, back/forward), unless it is the echo of our own write:
  // by then the user may have typed further.
  const [query, setQuery] = useState(urlFilters.q);
  const [seenUrlQuery, setSeenUrlQuery] = useState(urlFilters.q);
  const [pendingQuery, setPendingQuery] = useState<string | null>(null);
  if (urlFilters.q !== seenUrlQuery) {
    setSeenUrlQuery(urlFilters.q);
    if (urlFilters.q === pendingQuery) setPendingQuery(null);
    else if (urlFilters.q !== query.trim()) setQuery(urlFilters.q);
  }

  const filters: QuestionFilters = useMemo(() => ({ ...urlFilters, q: query }), [urlFilters, query]);
  const visible = useMemo(() => applyFilters(rows, filters), [rows, filters]);
  const filtered = hasActiveFilters(filters);
  const categories = useMemo(
    () => QUESTION_CATEGORIES.filter((c) => rows.some((r) => r.category === c)),
    [rows],
  );

  const searchRef = useRef<HTMLInputElement>(null);
  const writeTimer = useRef<number | undefined>(undefined);

  function writeUrl(next: QuestionFilters) {
    window.clearTimeout(writeTimer.current);
    const { pathname, search, hash } = window.location;
    const nextQuery = next.q.trim();
    // Only a changed `q` produces an echo to wait for.
    if (nextQuery !== parseFilters(new URLSearchParams(search)).q) setPendingQuery(nextQuery);
    window.history.replaceState(null, "", `${pathname}${filtersToSearch(next)}${hash}`);
  }

  function update(patch: Partial<QuestionFilters>) {
    if (patch.q !== undefined) setQuery(patch.q);
    writeUrl({ ...urlFilters, q: query, ...patch });
  }

  function onQueryChange(value: string) {
    setQuery(value);
    window.clearTimeout(writeTimer.current);
    writeTimer.current = window.setTimeout(() => {
      writeUrl({ ...parseFilters(new URLSearchParams(window.location.search)), q: value });
    }, SEARCH_URL_DELAY_MS);
  }

  useEffect(() => () => window.clearTimeout(writeTimer.current), []);

  useEffect(() => {
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const rowLinks = (root: HTMLElement | null) =>
    Array.from(root?.closest("[data-slot=question-table]")?.querySelectorAll<HTMLElement>("[data-row-link]") ?? []);

  function onSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      const first = rowLinks(e.currentTarget)[0];
      if (first) {
        e.preventDefault();
        first.focus();
      }
    } else if (e.key === "Escape") {
      if (query) update({ q: "" });
      else e.currentTarget.blur();
    }
  }

  function onRowsKeyDown(e: KeyboardEvent<HTMLTableSectionElement>) {
    const target = e.target as HTMLElement;
    if (!target.matches("[data-row-link]") || e.metaKey || e.ctrlKey || e.altKey) return;
    const step = e.key === "ArrowDown" || e.key === "j" ? 1 : e.key === "ArrowUp" || e.key === "k" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const links = rowLinks(target);
    const next = links[links.indexOf(target) + step];
    if (next) next.focus();
    else if (step < 0) searchRef.current?.focus();
  }

  const onSort = (key: SortKey) => update({ sort: nextSort(filters.sort, key) });

  return (
    <div data-slot="question-table" className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-full sm:w-52 xl:w-64">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Search questions"
            aria-label="Search questions by title, summary, tag or category"
            aria-keyshortcuts="/"
            autoComplete="off"
            spellCheck={false}
            className="[&::-webkit-search-cancel-button]:hidden"
          />
          <InputGroupAddon align="inline-end">
            {query ? (
              <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => update({ q: "" })}>
                <XIcon />
              </InputGroupButton>
            ) : (
              <kbd className="pointer-events-none grid h-5 min-w-5 place-items-center rounded border bg-muted/60 px-1 font-sans text-[11px] font-medium text-muted-foreground">
                /
              </kbd>
            )}
          </InputGroupAddon>
        </InputGroup>

        <ToggleGroup
          aria-label="Difficulty"
          variant="outline"
          size="sm"
          spacing={0}
          value={filters.difficulty ? [filters.difficulty] : []}
          onValueChange={([next]) => update({ difficulty: (next as QuestionRow["difficulty"]) ?? null })}
        >
          {DIFFICULTIES.map((d) => (
            <ToggleGroupItem key={d} value={d} className="h-8 gap-1.5 px-2.5 aria-pressed:bg-muted">
              <DifficultyGlyph difficulty={d} />
              {difficultyLabel(d)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <Select<QuestionCategory | null>
          value={filters.category}
          onValueChange={(category) => update({ category })}
          items={[
            { value: null, label: "All categories" },
            ...categories.map((c) => ({ value: c, label: categoryLabel(c) })),
          ]}
        >
          <SelectTrigger aria-label="Category" className="min-w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start" className="p-1">
            <SelectItem value={null}>All categories</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c} value={c}>
                {categoryLabel(c)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select<StatusFilter | null> value={filters.status} onValueChange={(status) => update({ status })}>
          <SelectTrigger aria-label="Status" className="min-w-32">
            <SelectValue>
              {(value: StatusFilter | null) =>
                value ? (
                  <>
                    {value === "open" ? <OpenAttemptIcon /> : <StatusIcon status={value} />}
                    {statusFilterLabel(value)}
                  </>
                ) : (
                  "Any status"
                )
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start" className="p-1">
            <SelectItem value={null}>Any status</SelectItem>
            {QUESTION_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                <StatusIcon status={s} />
                {statusLabel(s)}
              </SelectItem>
            ))}
            <SelectSeparator />
            <SelectItem value="open">
              <OpenAttemptIcon />
              {statusFilterLabel("open")}
            </SelectItem>
          </SelectContent>
        </Select>

        <div className="ml-auto flex items-center gap-2 text-[13px] text-muted-foreground">
          <span aria-live="polite" className="tabular-nums">
            {filtered ? `${visible.length} of ${rows.length}` : `${rows.length} questions`}
          </span>
          {(filtered || filters.sort) && (
            <Button variant="ghost" size="sm" onClick={() => update({ ...EMPTY_FILTERS })}>
              Reset
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border">
        <Table aria-label="Questions" className="table-fixed">
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <SortableHead label="Question" sortKey="title" sort={filters.sort} onSort={onSort} className="pl-4" />
              <SortableHead
                label="Category"
                sortKey="category"
                sort={filters.sort}
                onSort={onSort}
                className="hidden w-32 xl:table-cell"
              />
              <SortableHead label="Difficulty" sortKey="difficulty" sort={filters.sort} onSort={onSort} className="w-28" />
              <SortableHead label="Time" sortKey="time" sort={filters.sort} onSort={onSort} className="w-20" />
              <SortableHead label="Status" sortKey="status" sort={filters.sort} onSort={onSort} className="w-44" />
              <SortableHead
                label="Activity"
                sortKey="activity"
                sort={filters.sort}
                onSort={onSort}
                className="hidden w-28 pr-4 xl:table-cell"
              />
            </TableRow>
          </TableHeader>
          <TableBody onKeyDown={onRowsKeyDown}>
            {visible.map((row) => (
              <TableRow
                key={row.slug}
                className="relative has-[[data-row-link]:focus-visible]:bg-muted/60"
                data-status={row.status}
              >
                <TableCell className="py-2 pl-4">
                  <div className="flex min-w-0 items-baseline gap-2.5">
                    <Link
                      href={questionHref(row.slug)}
                      data-row-link
                      className="truncate text-sm font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring/60 focus-visible:after:ring-inset"
                    >
                      {row.title}
                    </Link>
                    {row.tagsShown && (
                      <span className="hidden min-w-0 truncate text-xs text-muted-foreground/80 2xl:inline">
                        {row.tags.slice(0, 4).join(", ")}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{row.summary}</p>
                </TableCell>
                <TableCell className="hidden text-[13px] text-muted-foreground xl:table-cell">
                  {categoryLabel(row.category)}
                </TableCell>
                <TableCell>
                  <DifficultyBadge difficulty={row.difficulty} />
                </TableCell>
                <TableCell className="text-[13px] text-muted-foreground tabular-nums">
                  {row.timeLimitMinutes} min
                </TableCell>
                <TableCell>
                  <QuestionStatusLabel status={row.status} quality={quality[row.slug]} openAttempts={row.openAttempts} />
                </TableCell>
                <TableCell className="hidden pr-4 text-[13px] text-muted-foreground xl:table-cell">
                  {row.lastActivity ? <RelativeTime iso={row.lastActivity} now={now} /> : <span aria-label="None">—</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {visible.length === 0 && (
          <EmptyResults
            hasQuestions={rows.length > 0}
            searching={Boolean(query.trim())}
            onReset={() => update({ ...EMPTY_FILTERS, sort: filters.sort })}
          />
        )}
      </div>

      {visible.length > 0 && (
        <p className="hidden text-xs text-muted-foreground lg:block">
          <Kbd>/</Kbd> to search, <Kbd>↑</Kbd> <Kbd>↓</Kbd> to move between questions, <Kbd>Enter</Kbd> to open one.
        </p>
      )}
    </div>
  );
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="inline-grid h-[18px] min-w-[18px] place-items-center rounded border bg-muted/60 px-1 font-sans text-[11px] font-medium text-muted-foreground">
      {children}
    </kbd>
  );
}

function SortableHead({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey: SortKey;
  sort: QuestionSort | null;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = sort?.key === sortKey;
  const Icon = !active ? ChevronsUpDownIcon : sort.desc ? ArrowDownIcon : ArrowUpIcon;
  return (
    <TableHead
      className={cn("h-9 text-xs", className)}
      aria-sort={active ? (sort.desc ? "descending" : "ascending") : undefined}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          "group/sort -ml-1.5 inline-flex h-6 items-center gap-1 rounded-md px-1.5 font-medium outline-none transition-colors",
          "hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
          active ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {label}
        <Icon
          aria-hidden
          className={cn("size-3", !active && "opacity-0 group-hover/sort:opacity-70 group-focus-visible/sort:opacity-70")}
        />
      </button>
    </TableHead>
  );
}

function EmptyResults({
  hasQuestions,
  searching,
  onReset,
}: {
  hasQuestions: boolean;
  searching: boolean;
  onReset: () => void;
}) {
  if (!hasQuestions) {
    return (
      <div className="px-6 py-12 text-center">
        <p className="text-sm font-medium">No questions found</p>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Add question files to <code className="font-mono text-xs">content/questions</code> and check them with{" "}
          <code className="font-mono text-xs">npm run content:check</code>.
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <div>
        <p className="text-sm font-medium">No questions match these filters</p>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {searching
            ? "Try fewer or shorter words, or clear the filters to see every question."
            : "Clear the filters to see every question."}
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={onReset}>
        Clear filters
      </Button>
    </div>
  );
}

/** Placeholder with the table's shape while attempts load. */
export function QuestionTableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy aria-label="Loading questions">
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-8 w-36" />
      </div>
      <div className="overflow-hidden rounded-xl border">
        <div className="h-9 border-b bg-muted/40" />
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-6 border-b px-4 py-3 last:border-b-0">
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-56" />
              <Skeleton className="h-3 w-96 max-w-full" />
            </div>
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-3.5 w-10" />
            <Skeleton className="h-3.5 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}
