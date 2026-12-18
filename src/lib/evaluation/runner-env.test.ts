import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attemptDir, createAttempt, finishAttempt, saveScene } from "@/lib/attempts/store";
import type { Attempt, EvaluationSummary } from "@/lib/attempts/types";
import { restoreSafeEnv } from "@/test/safe-env";
import { startEvaluation, startFollowUpGrading } from "./runner";
import type { FollowUp } from "./types";

/**
 * A background job resolves its data folder and CLI once, when it starts: a later change to `DATA_DIR`
 * or `CLAUDE_BIN` (a test's teardown while a job still runs) must not send its writes, or its CLI call,
 * anywhere else.
 */
const SLUG = "url-shortener";
const fixtures = path.resolve(import.meta.dirname, "__fixtures__");
const FAKE_CLAUDE = path.join(fixtures, "fake-claude-ok.mjs");
let scratch: string;
let dir: string;
let decoy: string;
let log: string;

beforeEach(async () => {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-job-env-"));
  dir = path.join(scratch, "data");
  decoy = path.join(scratch, "decoy");
  log = path.join(scratch, "calls.jsonl");
  process.env.DATA_DIR = dir;
  process.env.CONTENT_DIR = path.resolve(import.meta.dirname, "../content/__fixtures__/content");
  process.env.CLAUDE_BIN = FAKE_CLAUDE;
  process.env.FAKE_CLAUDE_LOG = log;
  // The CLI answers after the environment has changed under the job.
  process.env.FAKE_CLAUDE_DELAY_MS = "300";
});

afterEach(async () => {
  restoreSafeEnv();
  for (const k of ["CONTENT_DIR", "FAKE_CLAUDE_LOG", "FAKE_CLAUDE_DELAY_MS"]) delete process.env[k];
  await fs.rm(scratch, { recursive: true, force: true });
});

/** What changes under a running job: another data folder and a CLI that does not exist. */
function changeEnv(): void {
  process.env.DATA_DIR = decoy;
  process.env.CLAUDE_BIN = path.join(fixtures, "no-such-claude");
}

async function finishedAttempt(): Promise<Attempt> {
  const a = await createAttempt(SLUG);
  const box = { id: "api", type: "rectangle", x: 0, y: 0, width: 180, height: 72, customData: { componentId: "app-server" } };
  await saveScene(SLUG, a.id, { elements: [box], appState: {}, files: {} });
  return finishAttempt(SLUG, a.id, 600);
}

const readJson = async <T>(file: string): Promise<T> => JSON.parse(await fs.readFile(file, "utf8"));

/** The summary in the original folder once the run has ended (read from the file: DATA_DIR may point elsewhere). */
async function evaluationEnded(folder: string): Promise<EvaluationSummary> {
  return vi.waitFor(
    async () => {
      const summary = (await readJson<Attempt>(path.join(folder, "attempt.json"))).evaluation;
      if (!summary || summary.status === "running") throw new Error("still running");
      return summary;
    },
    { timeout: 10_000, interval: 25 },
  );
}

async function calls(): Promise<{ cwd: string }[]> {
  return (await fs.readFile(log, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

async function expectMissing(file: string): Promise<void> {
  await expect(fs.access(file)).rejects.toMatchObject({ code: "ENOENT" });
}

it("an evaluation keeps the data folder and CLI it started with", async () => {
  const a = await finishedAttempt();
  const folder = attemptDir(SLUG, a.id);
  await startEvaluation(SLUG, a.id);
  changeEnv();

  const summary = await evaluationEnded(folder);
  expect(summary).toMatchObject({ status: "done" });
  await expect(fs.access(path.join(folder, "evaluation.json"))).resolves.toBeUndefined();
  await expect(fs.access(path.join(folder, "followups.json"))).resolves.toBeUndefined();
  // The fake CLI ran (not the missing one), in the original folder's .evaluator/.
  expect((await calls()).map((c) => c.cwd)).toEqual([await fs.realpath(path.join(dir, ".evaluator"))]);
  await expectMissing(decoy);
});

it("a follow-up grading keeps the data folder and CLI it started with", async () => {
  const a = await finishedAttempt();
  const folder = attemptDir(SLUG, a.id);
  await startEvaluation(SLUG, a.id);
  expect((await evaluationEnded(folder)).status).toBe("done");

  await startFollowUpGrading(SLUG, a.id, 0, "Shard the counter by key range.");
  changeEnv();

  const graded = await vi.waitFor(
    async () => {
      const { followUps } = await readJson<{ followUps: FollowUp[] }>(path.join(folder, "followups.json"));
      const followUp = followUps.find((f) => f.index === 0);
      if (followUp?.grading?.status === "running") throw new Error("still grading");
      return followUp;
    },
    { timeout: 10_000, interval: 25 },
  );
  expect(graded?.grading).toBeUndefined();
  expect(graded?.grade).toBeDefined();
  expect(graded?.answer).toBe("Shard the counter by key range.");
  const cwd = await fs.realpath(path.join(dir, ".evaluator"));
  expect((await calls()).map((c) => c.cwd)).toEqual([cwd, cwd]);
  await expectMissing(decoy);
});
