import type { QuestionProgress } from "@/lib/attempts/progress";
import { DIFFICULTIES, QUESTION_CATEGORIES, type Difficulty, type QuestionCategory } from "@/lib/content/constants";
import type { QuestionSummary } from "@/lib/content/load";
import { categoryLabel, type QuestionStatus } from "@/lib/labels";

/** Search, filter and sort state of the question table; lives in the URL query string. */

export const QUESTION_STATUSES = ["not-started", "in-progress", "solved"] as const satisfies readonly QuestionStatus[];

/** The status filter: one of the statuses, or "open" for questions with an open attempt (solved or not). */
export const STATUS_FILTERS = [...QUESTION_STATUSES, "open"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const SORT_KEYS = ["title", "category", "difficulty", "time", "status", "activity"] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface QuestionSort {
  key: SortKey;
  desc: boolean;
}

export interface QuestionFilters {
  q: string;
  difficulty: Difficulty | null;
  category: QuestionCategory | null;
  status: StatusFilter | null;
  /** null = the order rows come in (catalog order, see `sortCatalog`). */
  sort: QuestionSort | null;
}

export const EMPTY_FILTERS: QuestionFilters = { q: "", difficulty: null, category: null, status: null, sort: null };

export type QuestionRow = QuestionSummary & {
  status: QuestionStatus;
  attempts: number;
  /** Tags give the approach away, so they show only once a finished attempt exists; search may still match them. */
  tagsShown: boolean;
  openAttempts: number;
  bestScore?: number;
  lastActivity?: string;
};

export function toQuestionRows(
  questions: QuestionSummary[],
  progress: Record<string, QuestionProgress>,
): QuestionRow[] {
  return questions.map((q) => {
    const p = progress[q.slug];
    return {
      ...q,
      status: p?.status ?? "not-started",
      attempts: p?.attempts ?? 0,
      tagsShown: (p?.finished ?? 0) > 0,
      openAttempts: p?.openAttempts ?? 0,
      ...(p?.bestScore !== undefined && { bestScore: p.bestScore }),
      ...(p?.lastActivity !== undefined && { lastActivity: p.lastActivity }),
    };
  });
}

function oneOf<T extends string>(values: readonly T[], value: string | null): T | null {
  return value !== null && (values as readonly string[]).includes(value) ? (value as T) : null;
}

export function parseFilters(params: { get(name: string): string | null }): QuestionFilters {
  const rawSort = params.get("sort") ?? "";
  const desc = rawSort.startsWith("-");
  const sortKey = oneOf(SORT_KEYS, desc ? rawSort.slice(1) : rawSort);
  return {
    q: (params.get("q") ?? "").trim(),
    difficulty: oneOf(DIFFICULTIES, params.get("difficulty")),
    category: oneOf(QUESTION_CATEGORIES, params.get("category")),
    status: oneOf(STATUS_FILTERS, params.get("status")),
    sort: sortKey ? { key: sortKey, desc } : null,
  };
}

/** "" when nothing is set, otherwise "?…" with only the parameters that are set. */
export function filtersToSearch(f: QuestionFilters): string {
  const params = new URLSearchParams();
  if (f.q.trim()) params.set("q", f.q.trim());
  if (f.difficulty) params.set("difficulty", f.difficulty);
  if (f.category) params.set("category", f.category);
  if (f.status) params.set("status", f.status);
  if (f.sort) params.set("sort", `${f.sort.desc ? "-" : ""}${f.sort.key}`);
  const search = params.toString();
  return search ? `?${search}` : "";
}

/** Whether rows are being hidden (sorting alone hides nothing). */
export function hasActiveFilters(f: QuestionFilters): boolean {
  return Boolean(f.q.trim() || f.difficulty || f.category || f.status);
}

/** Direction a column sorts in on its first click: newest activity and solved first, the rest ascending. */
const DESC_FIRST: ReadonlySet<SortKey> = new Set(["status", "activity"]);

export function nextSort(current: QuestionSort | null, key: SortKey): QuestionSort {
  if (current?.key === key) return { key, desc: !current.desc };
  return { key, desc: DESC_FIRST.has(key) };
}

/** Every title starts with "Design", "Design a" or "Design an"; sort by what is being designed. */
function titleSubject(title: string): string {
  return title.replace(/^design\s+(an?\s+)?/i, "");
}

const compareTitles = (a: string, b: string) => titleSubject(a).localeCompare(titleSubject(b), "en");

/** Catalog order shown by default: easiest first, then alphabetically by what is being designed. */
export function sortCatalog<T extends Pick<QuestionSummary, "difficulty" | "title">>(questions: T[]): T[] {
  return [...questions].sort(
    (a, b) => DIFFICULTIES.indexOf(a.difficulty) - DIFFICULTIES.indexOf(b.difficulty) || compareTitles(a.title, b.title),
  );
}

const STATUS_RANK: Record<QuestionStatus, number> = { "not-started": 0, "in-progress": 1, solved: 2 };

type Compare = (a: QuestionRow, b: QuestionRow) => number;

const COMPARE: Record<SortKey, Compare> = {
  title: (a, b) => compareTitles(a.title, b.title),
  category: (a, b) => categoryLabel(a.category).localeCompare(categoryLabel(b.category), "en"),
  difficulty: (a, b) => DIFFICULTIES.indexOf(a.difficulty) - DIFFICULTIES.indexOf(b.difficulty),
  time: (a, b) => a.timeLimitMinutes - b.timeLimitMinutes,
  status: (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || (a.bestScore ?? -1) - (b.bestScore ?? -1),
  activity: (a, b) => (a.lastActivity ?? "").localeCompare(b.lastActivity ?? ""),
};

/** Each term must start a word somewhere (so "ai" finds "AI" but not "email"). */
function searchTerms(q: string): RegExp[] {
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
}

function matchesSearch(row: QuestionRow, terms: RegExp[]): boolean {
  if (terms.length === 0) return true;
  const haystack = [row.title, row.summary, categoryLabel(row.category), ...row.tags].join(" ").toLowerCase();
  return terms.every((t) => t.test(haystack));
}

/** Filters, then sorts; ties (and no sort) keep the incoming catalog order. */
export function applyFilters(rows: QuestionRow[], f: QuestionFilters): QuestionRow[] {
  const terms = searchTerms(f.q);
  const out = rows.filter(
    (r) =>
      (!f.difficulty || r.difficulty === f.difficulty) &&
      (!f.category || r.category === f.category) &&
      (!f.status || (f.status === "open" ? r.openAttempts > 0 : r.status === f.status)) &&
      matchesSearch(r, terms),
  );
  if (!f.sort) return out;
  const { key, desc } = f.sort;
  const compare = COMPARE[key];
  return out.sort((a, b) => {
    // Never-touched questions have no activity: keep them last in both directions.
    if (key === "activity" && !a.lastActivity !== !b.lastActivity) return a.lastActivity ? -1 : 1;
    return desc ? compare(b, a) : compare(a, b);
  });
}
