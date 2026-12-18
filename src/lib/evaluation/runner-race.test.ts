import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAttempt, finishAttempt, getAttempt, saveScene } from "@/lib/attempts/store";
import type { Attempt, EvaluationSummary } from "@/lib/attempts/types";
import { restoreSafeEnv } from "@/test/safe-env";
import { getEvaluationState, getFollowUps, startEvaluation, startFollowUpGrading } from "./runner";

/**
 * A poll of the evaluation state reads attempt.json and looks for the job in this process. These tests
 * hold the poll's read open while the job starts or ends, so the two can disagree for a moment.
 */
const gate = vi.hoisted(() => ({
  before: null as null | (() => Promise<void>),
  after: null as null | (() => Promise<void>),
  recorded: null as null | (() => Promise<void>),
}));

vi.mock("@/lib/attempts/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/attempts/store")>();
  return {
    ...actual,
    // The next read (only that one) waits for `before` and `after` around reading the file.
    getAttempt: async (...args: Parameters<typeof actual.getAttempt>) => {
      const { before, after } = gate;
      gate.before = gate.after = null;
      await before?.();
      const attempt = await actual.getAttempt(...args);
      await after?.();
      return attempt;
    },
    // A run's outcome is on disk (and seen) before the job hears its write is done: `recorded` widens that gap.
    setEvaluationSummary: async (...args: Parameters<typeof actual.setEvaluationSummary>) => {
      const attempt = await actual.setEvaluationSummary(...args);
      if (args[2].status !== "running") await gate.recorded?.();
      return attempt;
    },
  };
});

vi.mock("@/lib/fs/atomic", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fs/atomic")>();
  return {
    ...actual,
    // Likewise for a grading's outcome: followups.json with nothing being graded any more.
    writeFileAtomic: async (file: string, data: string) => {
      await actual.writeFileAtomic(file, data);
      if (file.endsWith("followups.json") && !data.includes('"running"')) await gate.recorded?.();
    },
  };
});

const SLUG = "url-shortener";
const fixtures = path.resolve(import.meta.dirname, "__fixtures__");
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-eval-race-"));
  process.env.DATA_DIR = dir;
  process.env.CONTENT_DIR = path.resolve(import.meta.dirname, "../content/__fixtures__/content");
  process.env.CLAUDE_BIN = path.join(fixtures, "fake-claude-ok.mjs");
  process.env.FAKE_CLAUDE_LOG = path.join(dir, "calls.jsonl");
});

afterEach(async () => {
  gate.before = gate.after = gate.recorded = null;
  restoreSafeEnv();
  for (const k of ["CONTENT_DIR", "FAKE_CLAUDE_LOG", "FAKE_CLAUDE_DELAY_MS"]) delete process.env[k];
  await fs.rm(dir, { recursive: true, force: true });
});

async function finishedAttempt(): Promise<Attempt> {
  const a = await createAttempt(SLUG);
  const box = { id: "api", type: "rectangle", x: 0, y: 0, width: 180, height: 72, customData: { componentId: "app-server" } };
  await saveScene(SLUG, a.id, { elements: [box], appState: {}, files: {} });
  return finishAttempt(SLUG, a.id, 600);
}

async function settled(id: string): Promise<EvaluationSummary> {
  return vi.waitFor(
    async () => {
      const summary = (await getAttempt(SLUG, id))?.evaluation;
      if (!summary || summary.status === "running") throw new Error("still running");
      return summary;
    },
    { timeout: 10_000, interval: 25 },
  );
}

const ticks = () => new Promise((resolve) => setTimeout(resolve, 30));

describe("getEvaluationState while a job starts or ends", () => {
  it("does not call a run dead when it finished between reading attempt.json and checking for the job", async () => {
    process.env.FAKE_CLAUDE_DELAY_MS = "150";
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    // The poll reads "running", then the run writes its result and leaves the registry.
    gate.after = async () => {
      await settled(a.id);
      await ticks();
    };
    expect((await getEvaluationState(SLUG, a.id)).summary).toMatchObject({ status: "running" });
    expect((await getEvaluationState(SLUG, a.id)).summary).toMatchObject({ status: "done" });
  });

  it("does not call a run dead when it started between checking for the job and reading attempt.json", async () => {
    process.env.FAKE_CLAUDE_DELAY_MS = "150";
    const a = await finishedAttempt();
    gate.before = async () => {
      await startEvaluation(SLUG, a.id);
    };
    expect((await getEvaluationState(SLUG, a.id)).summary).toMatchObject({ status: "running" });
    expect(await settled(a.id)).toMatchObject({ status: "done" });
  });
});

describe("getFollowUps while a grading starts", () => {
  it("does not call a grading dead when it started between checking for the job and reading followups.json", async () => {
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    await settled(a.id);
    process.env.FAKE_CLAUDE_DELAY_MS = "150";
    gate.before = async () => {
      await startFollowUpGrading(SLUG, a.id, 0, "An answer.");
    };
    expect((await getFollowUps(SLUG, a.id))[0].grading).toMatchObject({ status: "running" });
    await vi.waitFor(
      async () => {
        const [followUp] = await getFollowUps(SLUG, a.id);
        if (!followUp.grade) throw new Error("still grading");
      },
      { timeout: 10_000, interval: 25 },
    );
  });
});

describe("starting right after an evaluation's outcome is seen", () => {
  // The job hears 150 ms late that its outcome is written, and only then leaves the registry.
  const recordedLate = () => {
    gate.recorded = () => new Promise((resolve) => setTimeout(resolve, 150));
  };

  it("grades a follow-up answer instead of refusing it as if the evaluation still ran", async () => {
    const a = await finishedAttempt();
    recordedLate();
    await startEvaluation(SLUG, a.id);
    expect(await settled(a.id)).toMatchObject({ status: "done" });
    gate.recorded = null;

    expect(await startFollowUpGrading(SLUG, a.id, 0, "An answer.")).toMatchObject({ grading: { status: "running" } });
    await vi.waitFor(
      async () => {
        const [followUp] = await getFollowUps(SLUG, a.id);
        if (!followUp.grade) throw new Error("still grading");
      },
      { timeout: 10_000, interval: 25 },
    );
  });

  it("starts a re-evaluation instead of refusing it, and keeps the outcome just recorded as the last one", async () => {
    const a = await finishedAttempt();
    recordedLate();
    await startEvaluation(SLUG, a.id);
    const done = await settled(a.id);
    expect(done).toMatchObject({ status: "done" });
    gate.recorded = null;

    expect(await startEvaluation(SLUG, a.id)).toMatchObject({ status: "running", last: { score: done.score } });
    expect(await settled(a.id)).toMatchObject({ status: "done" });
  });
});

describe("starting right after a grading's outcome is seen", () => {
  /** An evaluated attempt whose answer to follow-up 0 is graded, seen while the job still holds on 150 ms. */
  async function gradedLate(): Promise<Attempt> {
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    await settled(a.id);
    gate.recorded = () => new Promise((resolve) => setTimeout(resolve, 150));
    await startFollowUpGrading(SLUG, a.id, 0, "First.");
    await vi.waitFor(
      async () => {
        const [followUp] = await getFollowUps(SLUG, a.id);
        if (!followUp.grade) throw new Error("still grading");
      },
      { timeout: 10_000, interval: 25 },
    );
    gate.recorded = null;
    return a;
  }

  it("grades the same follow-up again instead of refusing it as still being graded", async () => {
    const a = await gradedLate();
    expect(await startFollowUpGrading(SLUG, a.id, 0, "Second.")).toMatchObject({ grading: { status: "running" } });
    await vi.waitFor(
      async () => {
        const [followUp] = await getFollowUps(SLUG, a.id);
        if (followUp.answer !== "Second.") throw new Error("still grading");
      },
      { timeout: 10_000, interval: 25 },
    );
  });

  it("starts a re-evaluation instead of refusing it while an answer is graded", async () => {
    const a = await gradedLate();
    expect(await startEvaluation(SLUG, a.id)).toMatchObject({ status: "running" });
    expect(await settled(a.id)).toMatchObject({ status: "done" });
  });
});
