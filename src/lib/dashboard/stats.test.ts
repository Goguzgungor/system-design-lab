import { describe, expect, it } from "vitest";
import type { Attempt, EvaluationSummary } from "@/lib/attempts/types";
import type { QuestionSummary } from "@/lib/content/load";
import { computeDashboardStats } from "./stats";

function question(slug: string, difficulty: QuestionSummary["difficulty"], category: QuestionSummary["category"]) {
  return {
    slug,
    title: `Design ${slug}`,
    difficulty,
    category,
    tags: ["t"],
    summary: `Summary of ${slug}`,
    timeLimitMinutes: 45,
  } satisfies QuestionSummary;
}

let seq = 0;
function attempt(slug: string, over: Partial<Attempt> = {}): Attempt {
  seq += 1;
  const created = `2026-12-1${seq % 10}T10:00:00.000Z`;
  return {
    id: `20261218-1000${String(seq).padStart(2, "0")}-abcd`,
    slug,
    status: "in-progress",
    createdAt: created,
    updatedAt: created,
    elapsedSeconds: 0,
    notes: { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" },
    revealedClarifications: [],
    selfCheck: {},
    ...over,
  };
}

const done = (score: number, finishedAt: string, over: Partial<EvaluationSummary> = {}): EvaluationSummary => ({
  status: "done",
  startedAt: finishedAt,
  finishedAt,
  score,
  verdict: "hire",
  ...over,
});

const questions = [
  question("url-shortener", "easy", "fundamentals"),
  question("pastebin", "easy", "fundamentals"),
  question("chat-system", "medium", "messaging"),
  question("rate-limiter", "medium", "infrastructure"),
  question("payment-system", "hard", "commerce"),
];

const finished = (slug: string, over: Partial<Attempt> = {}) => attempt(slug, { status: "finished", ...over });

describe("computeDashboardStats", () => {
  it("reports an empty start honestly", () => {
    const s = computeDashboardStats(questions, []);
    expect(s).toMatchObject({
      total: 5,
      solved: 0,
      openQuestions: 0,
      attempts: 0,
      finishedAttempts: 0,
      averageScore: null,
      evaluated: 0,
      continueAttempt: null,
      openAttempts: 0,
      recentEvaluations: [],
    });
    expect(s.upNext?.slug).toBe("url-shortener");
  });

  it("counts solved questions and questions with open attempts", () => {
    const s = computeDashboardStats(questions, [
      finished("url-shortener"),
      attempt("chat-system"),
      finished("rate-limiter"),
    ]);
    expect(s.solved).toBe(2);
    expect(s.openQuestions).toBe(1);
    expect(s.upNext?.slug).toBe("pastebin");
  });

  it("counts an open attempt on a solved question as open work", () => {
    const reopened = attempt("url-shortener", { updatedAt: "2026-12-18T12:00:00.000Z" });
    const s = computeDashboardStats(questions, [
      finished("url-shortener", { evaluation: done(74, "2026-12-17T10:00:00.000Z") }),
      reopened,
      attempt("chat-system", { updatedAt: "2026-12-18T08:00:00.000Z" }),
      attempt("chat-system", { updatedAt: "2026-12-18T07:00:00.000Z" }),
    ]);
    expect(s.solved).toBe(1);
    expect(s.openQuestions).toBe(2);
    expect(s.openAttempts).toBe(3);
    expect(s.continueAttempt?.attempt.id).toBe(reopened.id);
    expect(s.byDifficulty[0].questions[0]).toMatchObject({
      slug: "url-shortener",
      title: "Design url-shortener",
      status: "solved",
      openAttempts: 1,
    });
    expect(s.byDifficulty[1].questions[0]).toMatchObject({ slug: "chat-system", status: "in-progress", openAttempts: 2 });
  });

  it("groups questions by difficulty and by category in catalog order, skipping empty groups", () => {
    const s = computeDashboardStats(questions, [finished("url-shortener"), attempt("chat-system")]);
    expect(s.byDifficulty.map((g) => [g.key, g.solved, g.total])).toEqual([
      ["easy", 1, 2],
      ["medium", 0, 2],
      ["hard", 0, 1],
    ]);
    expect(s.byDifficulty[1].questions.map((q) => [q.slug, q.status])).toEqual([
      ["chat-system", "in-progress"],
      ["rate-limiter", "not-started"],
    ]);
    expect(s.byCategory.map((g) => g.key)).toEqual(["fundamentals", "messaging", "commerce", "infrastructure"]);
    expect(s.byCategory[0]).toMatchObject({ solved: 1, total: 2 });
  });

  it("averages scores of finished evaluations only", () => {
    const attempts = [
      attempt("url-shortener", { status: "finished", evaluation: done(60, "2026-12-18T09:00:00.000Z") }),
      attempt("pastebin", { status: "finished", evaluation: done(81, "2026-12-18T10:00:00.000Z") }),
      attempt("chat-system", {
        status: "finished",
        evaluation: { status: "running", startedAt: "2026-12-18T11:00:00.000Z" },
      }),
      attempt("rate-limiter", {
        status: "finished",
        evaluation: { status: "error", startedAt: "2026-12-18T11:00:00.000Z", error: "timeout" },
      }),
    ];
    const s = computeDashboardStats(questions, attempts);
    expect(s.averageScore).toBe(70.5);
    expect(s.evaluated).toBe(2);
    expect(s.attempts).toBe(4);
    expect(s.finishedAttempts).toBe(4);
  });

  it("keeps a re-run's previous score while it runs and after it failed", () => {
    const first = done(72, "2026-12-18T09:00:00.000Z", { model: "opus" });
    const last = { score: 72, verdict: "hire" as const, model: "opus", finishedAt: "2026-12-18T09:00:00.000Z" };
    const failedRerun = attempt("url-shortener", {
      status: "finished",
      evaluation: { status: "error", startedAt: "2026-12-18T12:00:00.000Z", error: "timed out after 5 minutes", last },
    });
    const runningRerun = attempt("pastebin", {
      status: "finished",
      evaluation: { status: "running", startedAt: "2026-12-18T13:00:00.000Z", last: { ...last, score: 60 } },
    });
    const before = computeDashboardStats(questions, [attempt("url-shortener", { status: "finished", evaluation: first })]);
    const after = computeDashboardStats(questions, [failedRerun, runningRerun]);

    expect(before).toMatchObject({ averageScore: 72, evaluated: 1 });
    expect(after).toMatchObject({ averageScore: 66, evaluated: 2 });
    expect(after.recentEvaluations.map((r) => [r.question.slug, r.outcome.score])).toEqual([
      ["url-shortener", 72],
      ["pastebin", 60],
    ]);
  });

  it("does not count a question as solved by an empty finished attempt", () => {
    const s = computeDashboardStats(questions, [finished("url-shortener", { finishedEmpty: true }), finished("pastebin")]);
    expect(s.solved).toBe(1);
    expect(s.byDifficulty[0].questions.map((q) => [q.slug, q.status])).toEqual([
      ["url-shortener", "in-progress"],
      ["pastebin", "solved"],
    ]);
    // Attempted, so it isn't the next question to try either.
    expect(s.upNext?.slug).toBe("chat-system");
  });

  it("continues the most recently updated in-progress attempt", () => {
    const older = attempt("chat-system", { updatedAt: "2026-12-18T08:00:00.000Z" });
    const newer = attempt("payment-system", { updatedAt: "2026-12-18T12:00:00.000Z" });
    const closed = finished("url-shortener", { updatedAt: "2026-12-18T13:00:00.000Z" });
    const s = computeDashboardStats(questions, [older, closed, newer]);
    expect(s.continueAttempt?.attempt.id).toBe(newer.id);
    expect(s.continueAttempt?.question.slug).toBe("payment-system");
    expect(s.openAttempts).toBe(2);
  });

  it("lists the five latest finished evaluations, newest first", () => {
    const attempts = Array.from({ length: 7 }, (_, i) =>
      attempt(questions[i % questions.length].slug, {
        status: "finished",
        evaluation: done(50 + i, `2026-12-1${i}T10:00:00.000Z`),
      }),
    );
    const s = computeDashboardStats(questions, attempts);
    expect(s.recentEvaluations.map((r) => r.attempt.evaluation?.score)).toEqual([56, 55, 54, 53, 52]);
    expect(s.recentEvaluations[0].question.slug).toBe(questions[6 % questions.length].slug);
  });

  it("ignores attempts for questions that are no longer in the catalog", () => {
    const attempts = [
      attempt("removed-question", { status: "finished", evaluation: done(99, "2026-12-18T10:00:00.000Z") }),
      attempt("removed-question"),
    ];
    const s = computeDashboardStats(questions, attempts);
    expect(s).toMatchObject({
      solved: 0,
      openQuestions: 0,
      openAttempts: 0,
      attempts: 0,
      averageScore: null,
      continueAttempt: null,
      recentEvaluations: [],
    });
  });

  it("carries each question's best evaluation, and keeps Solved meaning a finished attempt", () => {
    const slug = questions[0].slug;
    const attempts = [
      attempt(slug, { status: "finished", notes: { requirements: "x", estimation: "", api: "", dataModel: "", deepDives: "" }, evaluation: done(52, "2026-12-11T10:00:00.000Z", { verdict: "no-hire" }) }),
    ];
    const s = computeDashboardStats(questions, attempts);
    expect(s.quality[slug]).toEqual({ bestScore: 52, bestVerdict: "no-hire" });
    expect(s.solved).toBe(1);
    expect(s.byDifficulty.flatMap((g) => g.questions).find((q) => q.slug === slug)).toMatchObject({
      status: "solved",
      quality: { bestScore: 52, bestVerdict: "no-hire" },
    });
  });
});
