import { describe, expect, it } from "vitest";
import type { QuestionProgress } from "@/lib/attempts/progress";
import type { QuestionSummary } from "@/lib/content/load";
import {
  EMPTY_FILTERS,
  applyFilters,
  filtersToSearch,
  hasActiveFilters,
  nextSort,
  parseFilters,
  sortCatalog,
  toQuestionRows,
  type QuestionFilters,
} from "./filters";

const q = (
  slug: string,
  title: string,
  difficulty: QuestionSummary["difficulty"],
  category: QuestionSummary["category"],
  tags: string[],
  timeLimitMinutes: number,
): QuestionSummary => ({ slug, title, difficulty, category, tags, summary: `About ${title}.`, timeLimitMinutes });

// Catalog order: difficulty, then title.
const questions = [
  q("pastebin", "Design Pastebin", "easy", "fundamentals", ["storage"], 35),
  q("url-shortener", "Design a URL Shortener", "easy", "fundamentals", ["hashing", "caching"], 35),
  q("chat-system", "Design a Chat System", "medium", "messaging", ["websocket", "fan-out"], 45),
  q("rate-limiter", "Design a Rate Limiter", "medium", "infrastructure", ["token-bucket"], 40),
  q("llm-inference-platform", "Design an LLM Inference Platform", "hard", "ai", ["gpu", "batching"], 60),
];

const progress: Record<string, QuestionProgress> = {
  "url-shortener": {
    slug: "url-shortener",
    status: "solved",
    attempts: 2,
    finished: 1,
    openAttempts: 1,
    bestScore: 74,
    lastActivity: "2026-12-17T10:00:00.000Z",
  },
  "rate-limiter": {
    slug: "rate-limiter",
    status: "solved",
    attempts: 1,
    finished: 1,
    openAttempts: 0,
    bestScore: 88,
    lastActivity: "2026-12-15T10:00:00.000Z",
  },
  "chat-system": {
    slug: "chat-system",
    status: "in-progress",
    attempts: 1,
    finished: 0,
    openAttempts: 1,
    lastActivity: "2026-12-18T09:00:00.000Z",
  },
};

const rows = toQuestionRows(questions, progress);
const slugs = (f: Partial<QuestionFilters>) => applyFilters(rows, { ...EMPTY_FILTERS, ...f }).map((r) => r.slug);

describe("sortCatalog", () => {
  it("orders by difficulty, then by what is designed rather than by “Design a/an”", () => {
    const shuffled = [questions[4], questions[1], questions[3], questions[0], questions[2]];
    expect(sortCatalog(shuffled).map((x) => x.slug)).toEqual(questions.map((x) => x.slug));
    const easy = [
      q("url-shortener", "Design a URL Shortener", "easy", "fundamentals", ["x"], 35),
      q("leaderboard", "Design a Real-Time Gaming Leaderboard", "easy", "data", ["x"], 35),
      q("pastebin", "Design Pastebin", "easy", "fundamentals", ["x"], 35),
    ];
    expect(sortCatalog(easy).map((x) => x.slug)).toEqual(["pastebin", "leaderboard", "url-shortener"]);
  });
});

describe("toQuestionRows", () => {
  it("attaches progress and defaults to not started", () => {
    expect(rows[0]).toMatchObject({ slug: "pastebin", status: "not-started", attempts: 0, openAttempts: 0 });
    expect(rows[1]).toMatchObject({ slug: "url-shortener", status: "solved", attempts: 2, openAttempts: 1, bestScore: 74 });
  });
});

describe("tag reveal", () => {
  it("shows a question's tags only once it has a finished attempt", () => {
    const by = Object.fromEntries(rows.map((r) => [r.slug, r.tagsShown]));
    expect(by).toEqual({
      pastebin: false,
      "url-shortener": true,
      "chat-system": false,
      "rate-limiter": true,
      "llm-inference-platform": false,
    });
  });
});

describe("URL state", () => {
  it("parses known values and ignores unknown ones", () => {
    const f = parseFilters(
      new URLSearchParams("q=%20cache%20&difficulty=hard&category=nope&status=solved&sort=-activity"),
    );
    expect(f).toEqual({
      q: "cache",
      difficulty: "hard",
      category: null,
      status: "solved",
      sort: { key: "activity", desc: true },
    });
    expect(parseFilters(new URLSearchParams("sort=bogus&difficulty=EASY&status=done"))).toEqual(EMPTY_FILTERS);
    expect(parseFilters(new URLSearchParams("status=open")).status).toBe("open");
  });

  it("serialises only what is set and round-trips", () => {
    expect(filtersToSearch(EMPTY_FILTERS)).toBe("");
    const f: QuestionFilters = {
      q: "rate limit",
      difficulty: "medium",
      category: "infrastructure",
      status: "in-progress",
      sort: { key: "title", desc: false },
    };
    const search = filtersToSearch(f);
    expect(search).toBe("?q=rate+limit&difficulty=medium&category=infrastructure&status=in-progress&sort=title");
    expect(parseFilters(new URLSearchParams(search))).toEqual(f);
  });

  it("treats search and the three filters, not sorting, as active filters", () => {
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, sort: { key: "time", desc: false } })).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, q: "x" })).toBe(true);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, status: "solved" })).toBe(true);
  });
});

describe("applyFilters", () => {
  it("keeps catalog order without filters", () => {
    expect(slugs({})).toEqual(questions.map((x) => x.slug));
  });

  it("filters by difficulty, category and status together", () => {
    expect(slugs({ difficulty: "easy" })).toEqual(["pastebin", "url-shortener"]);
    expect(slugs({ category: "fundamentals", status: "solved" })).toEqual(["url-shortener"]);
    expect(slugs({ status: "not-started" })).toEqual(["pastebin", "llm-inference-platform"]);
  });

  it("filters to questions with an open attempt, solved or not", () => {
    expect(slugs({ status: "open" })).toEqual(["url-shortener", "chat-system"]);
    expect(slugs({ status: "in-progress" })).toEqual(["chat-system"]);
  });

  it("searches title, summary, tags and category name; every word must match", () => {
    expect(slugs({ q: "url" })).toEqual(["url-shortener"]);
    expect(slugs({ q: "WEBSOCKET" })).toEqual(["chat-system"]);
    expect(slugs({ q: "infrastructure" })).toEqual(["rate-limiter"]);
    expect(slugs({ q: "AI" })).toEqual(["llm-inference-platform"]);
    expect(slugs({ q: "short" })).toEqual(["url-shortener"]);
    expect(slugs({ q: "hortener" })).toEqual([]);
    expect(slugs({ q: "fan-out" })).toEqual(["chat-system"]);
    expect(slugs({ q: "(" })).toEqual([]);
    expect(slugs({ q: "design caching" })).toEqual(["url-shortener"]);
    expect(slugs({ q: "caching gpu" })).toEqual([]);
  });

  it("sorts by title in both directions, ignoring the leading “Design a/an”", () => {
    expect(slugs({ sort: { key: "title", desc: false } })).toEqual([
      "chat-system",
      "llm-inference-platform",
      "pastebin",
      "rate-limiter",
      "url-shortener",
    ]);
    expect(slugs({ sort: { key: "title", desc: true } })[0]).toBe("url-shortener");
  });

  it("sorts by time limit, keeping catalog order for ties", () => {
    expect(slugs({ sort: { key: "time", desc: false } })).toEqual([
      "pastebin",
      "url-shortener",
      "rate-limiter",
      "chat-system",
      "llm-inference-platform",
    ]);
  });

  it("sorts solved first by best score when sorting status descending", () => {
    expect(slugs({ sort: { key: "status", desc: true } })).toEqual([
      "rate-limiter",
      "url-shortener",
      "chat-system",
      "pastebin",
      "llm-inference-platform",
    ]);
  });

  it("sorts by last activity, untouched questions always last", () => {
    expect(slugs({ sort: { key: "activity", desc: true } })).toEqual([
      "chat-system",
      "url-shortener",
      "rate-limiter",
      "pastebin",
      "llm-inference-platform",
    ]);
    expect(slugs({ sort: { key: "activity", desc: false } }).slice(0, 3)).toEqual([
      "rate-limiter",
      "url-shortener",
      "chat-system",
    ]);
  });
});

describe("nextSort", () => {
  it("starts each column in its natural direction, then toggles", () => {
    expect(nextSort(null, "title")).toEqual({ key: "title", desc: false });
    expect(nextSort(null, "activity")).toEqual({ key: "activity", desc: true });
    expect(nextSort({ key: "title", desc: false }, "title")).toEqual({ key: "title", desc: true });
    expect(nextSort({ key: "title", desc: true }, "status")).toEqual({ key: "status", desc: true });
  });
});
