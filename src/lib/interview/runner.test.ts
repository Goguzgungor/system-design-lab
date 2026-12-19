import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attemptDir,
  createAttempt,
  finishAttempt,
  saveScene,
  setEvaluationSummary,
  updateAttempt,
  withAttemptLock,
} from "@/lib/attempts/store";
import { evaluationResult } from "@/lib/evaluation/__fixtures__/evaluation-result";
import { saveSettings } from "@/lib/settings";
import { restoreSafeEnv } from "@/test/safe-env";
import {
  ClarificationNotFoundError,
  ConversationBusyError,
  ConversationClosedError,
  ConversationConflictError,
  NothingToRetryError,
  REPLY_INTERRUPTED,
  clarify,
  getConversationState,
  retry,
  say,
  startCheckIn,
  stopCheckIn,
  turnDone,
} from "./runner";
import { appendMessages, getConversation } from "./store";
import type { ConversationState, Thread } from "./types";

const SLUG = "url-shortener";
const FAKE = path.resolve(import.meta.dirname, "../evaluation/__fixtures__/fake-claude-interviewer.mjs");
const REPLY = "Good question. Let's say 10 million daily users. What does that mean for storage?";
const FAKE_ENV = [
  "CONTENT_DIR",
  "FAKE_RECORD",
  "FAKE_FAIL",
  "FAKE_CHECKIN",
  "FAKE_DELTA_MS",
  "FAKE_SLOW_MS",
  "FAKE_REPLY",
  "FAKE_KILLED",
];
let dir: string;
let record: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-interview-"));
  record = path.join(dir, "record.json");
  process.env.DATA_DIR = dir;
  process.env.CONTENT_DIR = path.resolve(import.meta.dirname, "../content/__fixtures__/content");
  process.env.CLAUDE_BIN = FAKE;
  process.env.FAKE_RECORD = record;
});

afterEach(async () => {
  restoreSafeEnv();
  for (const k of FAKE_ENV) delete process.env[k];
  await fs.rm(dir, { recursive: true, force: true });
});

const recorded = async () =>
  JSON.parse(await fs.readFile(record, "utf8")) as { args: string[]; stdin: string; cwd: string };
const wasCalled = () =>
  fs.stat(record).then(
    () => true,
    () => false,
  );

/** The state once no turn is pending. */
async function settled(id: string, thread: Thread = "interview"): Promise<ConversationState> {
  await turnDone(SLUG, id, thread);
  const state = await getConversationState(SLUG, id, thread);
  expect(state.pending).toBeNull();
  return state;
}

const component = (id: string, componentId: string, label: string) => [
  { id, type: "rectangle", x: 0, y: 0, width: 180, height: 72, customData: { componentId } },
  { id: `${id}-label`, type: "text", containerId: id, text: label, originalText: label },
];

async function openAttempt(): Promise<string> {
  return (await createAttempt(SLUG)).id;
}

/** A finished attempt whose evaluation is done (written as the evaluation runner writes it); `setup` runs before it is finished. */
async function evaluatedAttempt(setup?: (id: string) => Promise<unknown>): Promise<string> {
  const id = await openAttempt();
  await setup?.(id);
  await finishAttempt(SLUG, id, 900);
  const result = evaluationResult({
    summary: "Solid read path; no replication.",
    score: 64,
    followUpQuestions: ["How do you handle a hot key?", "What if the cache fails?", "How do links expire?"],
  });
  await fs.writeFile(path.join(attemptDir(SLUG, id), "evaluation.json"), JSON.stringify(result));
  await setEvaluationSummary(SLUG, id, {
    status: "done",
    startedAt: "2026-12-18T10:00:00.000Z",
    finishedAt: result.createdAt,
    score: result.score,
    verdict: result.verdict,
    model: result.model,
  });
  return id;
}

describe("say", () => {
  it("stores the candidate's message, streams the reply into the state, then stores the reply", async () => {
    process.env.FAKE_DELTA_MS = "80";
    const id = await openAttempt();
    const started = await say(SLUG, id, "interview", "  What scale should I design for?  ");
    expect(started.messages).toEqual([
      expect.objectContaining({ role: "candidate", text: "What scale should I design for?", id: expect.any(String) }),
    ]);
    expect(started.pending).toEqual({ kind: "reply", partial: "" });
    expect(started.error).toBeNull();

    const partials: string[] = [];
    await vi.waitFor(
      async () => {
        const s = await getConversationState(SLUG, id, "interview");
        if (s.pending?.partial && s.pending.partial !== partials.at(-1)) partials.push(s.pending.partial);
        expect(s.pending).toBeNull();
      },
      { timeout: 10_000, interval: 10 },
    );
    expect(partials.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < partials.length; i++) {
      expect(REPLY.startsWith(partials[i])).toBe(true);
      if (i > 0) expect(partials[i].length).toBeGreaterThan(partials[i - 1].length);
    }

    const done = await getConversationState(SLUG, id, "interview");
    expect(done.error).toBeNull();
    expect(done.messages.map((m) => [m.role, m.text])).toEqual([
      ["candidate", "What scale should I design for?"],
      ["interviewer", REPLY],
    ]);
    expect(done.messages[1].kind).toBeUndefined();
  });

  it("stores the reply even when nobody polls", async () => {
    const id = await openAttempt();
    await say(SLUG, id, "interview", "What scale should I design for?");
    await turnDone(SLUG, id, "interview");
    const file = JSON.parse(await fs.readFile(path.join(attemptDir(SLUG, id), "interview.json"), "utf8"));
    expect(file.messages.map((m: { role: string; text: string }) => [m.role, m.text])).toEqual([
      ["candidate", "What scale should I design for?"],
      ["interviewer", REPLY],
    ]);
  });

  it("refuses a second turn while one is pending, in either form, without another CLI call", async () => {
    process.env.FAKE_SLOW_MS = "300";
    const id = await openAttempt();
    await say(SLUG, id, "interview", "First question");
    await expect(say(SLUG, id, "interview", "Second question")).rejects.toBeInstanceOf(ConversationBusyError);
    await expect(startCheckIn(SLUG, id)).rejects.toBeInstanceOf(ConversationBusyError);
    await expect(retry(SLUG, id, "interview")).rejects.toBeInstanceOf(ConversationBusyError);
    await expect(clarify(SLUG, id, 0)).rejects.toBeInstanceOf(ConversationBusyError);
    const err = await say(SLUG, id, "interview", "x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConversationConflictError);
    expect((err as ConversationConflictError).code).toBe("conversation-busy");

    const done = await settled(id);
    expect(done.messages.map((m) => m.text)).toEqual(["First question", REPLY]);
  });

  it("sends the current stored notes and diagram, with the interviewer model from the settings", async () => {
    const id = await openAttempt();
    await updateAttempt(SLUG, id, { notes: { requirements: "Shorten links; redirect in under 50 ms." }, elapsedSeconds: 600 });
    await saveScene(SLUG, id, { elements: component("redis", "cache", "Link Cache"), appState: {}, files: {} });
    await say(SLUG, id, "interview", "Is a cache enough?");
    await settled(id);
    const first = await recorded();
    expect(first.stdin).toContain("Shorten links; redirect in under 50 ms.");
    expect(first.stdin).toContain("Link Cache");
    expect(first.stdin).toContain("<candidate_message>\nIs a cache enough?\n</candidate_message>");
    expect(first.stdin).toContain("10 min of the 35 min limit");
    expect(first.args.slice(first.args.indexOf("--model"), first.args.indexOf("--model") + 2)).toEqual(["--model", "sonnet"]);
    expect(first.args).toContain("--include-partial-messages");
    // Turns are stateless: no session is left on disk.
    expect(first.args).toContain("--no-session-persistence");
    expect(first.args[first.args.indexOf("--system-prompt") + 1]).toMatch(/interviewer in a live system design interview/);
    // The CLI runs in an empty folder of its own under the data folder, never in the repo.
    expect(first.cwd).toBe(await fs.realpath(path.join(dir, ".interviewer")));

    await saveSettings({ interviewerModel: "haiku" });
    await updateAttempt(SLUG, id, { notes: { estimation: "100M links a month" } });
    await say(SLUG, id, "interview", "And for storage?");
    await settled(id);
    const second = await recorded();
    expect(second.args.slice(second.args.indexOf("--model"), second.args.indexOf("--model") + 2)).toEqual(["--model", "haiku"]);
    expect(second.stdin).toContain("100M links a month");
    // The whole transcript goes with every turn.
    expect(second.stdin).toContain(REPLY);
  });
});

describe("a failed reply", () => {
  it("keeps the candidate's message, shows why, and a retry then answers it", async () => {
    process.env.FAKE_FAIL = "1";
    const id = await openAttempt();
    await say(SLUG, id, "interview", "What scale should I design for?");
    const failed = await settled(id);
    expect(failed.error).toMatch(/Please run \/login/);
    expect(failed.messages.map((m) => [m.role, m.text])).toEqual([["candidate", "What scale should I design for?"]]);

    delete process.env.FAKE_FAIL;
    const retried = await retry(SLUG, id, "interview");
    expect(retried.pending).toEqual({ kind: "reply", partial: "" });
    expect(retried.error).toBeNull();
    const done = await settled(id);
    expect(done.error).toBeNull();
    expect(done.messages.map((m) => [m.role, m.text])).toEqual([
      ["candidate", "What scale should I design for?"],
      ["interviewer", REPLY],
    ]);
  });

  it("shows a reply that never came (the server restarted meanwhile) as interrupted, and retry answers it", async () => {
    const id = await openAttempt();
    await appendMessages(SLUG, id, "interview", [
      { id: "lost", role: "candidate", text: "Should I shard?", at: "2026-12-19T10:00:00.000Z" },
    ]);
    const state = await getConversationState(SLUG, id, "interview");
    expect(state).toMatchObject({ pending: null, error: REPLY_INTERRUPTED });
    expect(REPLY_INTERRUPTED).not.toMatch(/claude|cli|model/i);

    await retry(SLUG, id, "interview");
    expect((await settled(id)).messages.map((m) => m.role)).toEqual(["candidate", "interviewer"]);
  });

  it("retry with nothing unanswered is refused", async () => {
    const id = await openAttempt();
    await expect(retry(SLUG, id, "interview")).rejects.toBeInstanceOf(NothingToRetryError);
    await say(SLUG, id, "interview", "Hello");
    await settled(id);
    await expect(retry(SLUG, id, "interview")).rejects.toBeInstanceOf(NothingToRetryError);
  });
});

describe("clarify", () => {
  it("adds the authored question and answer at once, without the CLI", async () => {
    const id = await openAttempt();
    const state = await clarify(SLUG, id, 0);
    expect(state.pending).toBeNull();
    expect(state.error).toBeNull();
    expect(state.messages).toEqual([
      expect.objectContaining({ role: "candidate", text: "Question 0?", kind: "clarification", clarification: 0 }),
      expect.objectContaining({ role: "interviewer", text: "Answer 0.", kind: "clarification", clarification: 0 }),
    ]);
    expect(await getConversation(SLUG, id, "interview")).toEqual(state.messages);
    expect(await wasCalled()).toBe(false);
  });

  it("refuses an index the question does not have", async () => {
    const id = await openAttempt();
    await expect(clarify(SLUG, id, 5)).rejects.toBeInstanceOf(ClarificationNotFoundError);
    expect(new ClarificationNotFoundError(5)).not.toBeInstanceOf(ConversationConflictError);
    expect(await getConversation(SLUG, id, "interview")).toEqual([]);
  });

  it("still works when the interviewer cannot answer, and clears the failed reply's error", async () => {
    process.env.FAKE_FAIL = "1";
    const id = await openAttempt();
    await say(SLUG, id, "interview", "What scale?");
    expect((await settled(id)).error).toMatch(/login/);
    const state = await clarify(SLUG, id, 1);
    expect(state.error).toBeNull();
    expect(state.messages.map((m) => m.text)).toEqual(["What scale?", "Question 1?", "Answer 1."]);
  });
});

describe("startCheckIn", () => {
  it("adds nothing when the interviewer passes", async () => {
    process.env.FAKE_CHECKIN = "pass";
    const id = await openAttempt();
    const started = await startCheckIn(SLUG, id);
    expect(started.pending).toEqual({ kind: "checkin", partial: "" });
    const done = await settled(id);
    expect(done).toEqual({ messages: [], pending: null, error: null });
    const { args } = await recorded();
    expect(args).toContain("--json-schema");
    expect(args).toContain("--no-session-persistence");
    expect(args).not.toContain("--include-partial-messages");
  });

  it("adds the interviewer's message, marked as a check-in, when it interjects", async () => {
    const id = await openAttempt();
    await startCheckIn(SLUG, id);
    const done = await settled(id);
    expect(done.error).toBeNull();
    expect(done.messages).toEqual([
      expect.objectContaining({ role: "interviewer", text: "What are the functional requirements?", kind: "checkin" }),
    ]);
    const { stdin } = await recorded();
    expect(stdin).toMatch(/check-in/i);
  });

  it("never talks over an unanswered message: it ends at once without calling the CLI", async () => {
    const id = await openAttempt();
    await appendMessages(SLUG, id, "interview", [
      { id: "q", role: "candidate", text: "Should I shard?", at: "2026-12-19T10:00:00.000Z" },
    ]);
    const state = await startCheckIn(SLUG, id);
    expect(state.pending).toBeNull();
    expect(await wasCalled()).toBe(false);
  });

  it("shows a failed check-in's reason, and retry runs the check-in again", async () => {
    process.env.FAKE_FAIL = "1";
    const id = await openAttempt();
    await startCheckIn(SLUG, id);
    expect((await settled(id)).error).toMatch(/Please run \/login/);

    delete process.env.FAKE_FAIL;
    const retried = await retry(SLUG, id, "interview");
    expect(retried.pending).toEqual({ kind: "checkin", partial: "" });
    const done = await settled(id);
    expect(done.error).toBeNull();
    expect(done.messages.map((m) => m.kind)).toEqual(["checkin"]);
  });
});

describe("a check-in after the interviewer's last message", () => {
  /** The interviewer has asked something (a reply that read the work as it was) and the candidate hasn't answered. */
  async function askedAQuestion(): Promise<string> {
    const id = await openAttempt();
    await updateAttempt(SLUG, id, { notes: { requirements: "Shorten links" } });
    await saveScene(SLUG, id, { elements: component("api", "app-server", "Shortener API"), appState: {}, files: {} });
    await say(SLUG, id, "interview", "What scale should I design for?");
    await settled(id);
    await fs.rm(record);
    return id;
  }

  it("speaks about the work changed since then, which the prompt lists, even with the question unanswered", async () => {
    const id = await askedAQuestion();
    await updateAttempt(SLUG, id, { notes: { dataModel: "links(code PK, url)" } });
    await saveScene(SLUG, id, {
      elements: [...component("api", "app-server", "Shortener API"), ...component("db", "sql-db", "Links DB")],
      appState: {},
      files: {},
    });
    await startCheckIn(SLUG, id);
    const done = await settled(id);
    expect(done.messages.at(-1)).toEqual(expect.objectContaining({ kind: "checkin", text: "What are the functional requirements?" }));
    const { stdin } = await recorded();
    expect(stdin).toMatch(/your last message has no answer yet/i);
    const changed = stdin.slice(stdin.indexOf("# What changed since your last message"), stdin.indexOf("# Your turn"));
    expect(changed).toContain('<candidate_notes section="dataModel">\nlinks(code PK, url)\n</candidate_notes>');
    expect(changed).toContain("- [Relational Database] Links DB");
    expect(changed).not.toContain("Shortener API");
    expect(changed).not.toContain("Shorten links");
  });

  it("stays silent without asking the interviewer when nothing changed since then", async () => {
    const id = await askedAQuestion();
    // Moving a box is no new work.
    const moved = component("api", "app-server", "Shortener API").map((el) => ({ ...el, x: 400 }));
    await saveScene(SLUG, id, { elements: moved, appState: {}, files: {} });
    expect((await startCheckIn(SLUG, id)).pending?.kind).toBe("checkin");
    const done = await settled(id);
    expect(done.messages.map((m) => m.role)).toEqual(["candidate", "interviewer"]);
    expect(done.error).toBeNull();
    expect(await wasCalled()).toBe(false);
  });

  it("counts from the interviewer's last message, not from a check-in that passed", async () => {
    const id = await askedAQuestion();
    await updateAttempt(SLUG, id, { notes: { estimation: "100M links a month" } });
    process.env.FAKE_CHECKIN = "pass";
    await startCheckIn(SLUG, id);
    expect((await settled(id)).messages).toHaveLength(2);
    delete process.env.FAKE_CHECKIN;
    await updateAttempt(SLUG, id, { notes: { api: "POST /v1/links" } });
    await startCheckIn(SLUG, id);
    await settled(id);
    const changed = (await recorded()).stdin.split("# What changed since your last message")[1];
    expect(changed).toContain("100M links a month");
    expect(changed).toContain("POST /v1/links");
  });

  it("counts from a check-in that spoke: with nothing new since, the next one stays silent", async () => {
    const id = await askedAQuestion();
    await updateAttempt(SLUG, id, { notes: { estimation: "100M links a month" } });
    await startCheckIn(SLUG, id);
    expect((await settled(id)).messages.at(-1)?.kind).toBe("checkin");
    await fs.rm(record);
    await startCheckIn(SLUG, id);
    expect((await settled(id)).messages).toHaveLength(3);
    expect(await wasCalled()).toBe(false);
  });

  it("asks the interviewer as before when it can't tell what changed (a conversation from before this was kept)", async () => {
    const id = await openAttempt();
    await appendMessages(SLUG, id, "interview", [
      { id: "q", role: "candidate", text: "What scale?", at: "2026-12-19T10:00:00.000Z" },
      { id: "a", role: "interviewer", text: "Let's say 100M links a month. How would you store them?", at: "2026-12-19T10:00:05.000Z" },
    ]);
    await startCheckIn(SLUG, id);
    await settled(id);
    const { stdin } = await recorded();
    expect(stdin).toMatch(/your last message has no answer yet/i);
    expect(stdin).not.toContain("# What changed since your last message");
  });
});

describe("what the interviewer knows the candidate has been told", () => {
  it("marks the clarifying answers revealed with the attempt or asked in the thread, and gives the \"?\" notes on the canvas", async () => {
    const id = await openAttempt();
    await updateAttempt(SLUG, id, { revealedClarifications: [2] });
    await clarify(SLUG, id, 4);
    const marker = [
      { id: "m1", type: "rectangle", customData: { sdlMarker: true } },
      { id: "m1-label", type: "text", containerId: "m1", text: "? How do links\nexpire?", originalText: "? How do links expire?", customData: { sdlMarker: true } },
    ];
    await saveScene(SLUG, id, { elements: [...component("api", "app-server", "Shortener API"), ...marker], appState: {}, files: {} });
    await say(SLUG, id, "interview", "Where should I start?");
    await settled(id);
    const { stdin } = await recorded();
    const given = stdin.slice(stdin.indexOf("### Given to the candidate"), stdin.indexOf("### Not given yet"));
    expect(given).toContain("Question 2?");
    expect(given).toContain("Question 4?");
    expect(given).not.toContain("Question 0?");
    expect(stdin).toContain("<candidate_canvas_notes>\n- How do links expire?\n</candidate_canvas_notes>");
    // A "?" note is never part of the design.
    expect(stdin.slice(stdin.indexOf("<candidate_diagram>"), stdin.indexOf("</candidate_diagram>"))).not.toContain("expire");
  });
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Whether something holds the thread right now: a running turn, or a clarification being added. */
const holding = (id: string) =>
  Promise.race([turnDone(SLUG, id, "interview").then(() => false), sleep(25).then(() => true)]);

describe("a silent check-in never blocks the candidate", () => {
  it("gives way to a message sent while it runs: no conflict, the reply is stored, the check-in never speaks", async () => {
    process.env.FAKE_SLOW_MS = "600";
    const id = await openAttempt();
    expect((await startCheckIn(SLUG, id)).pending?.kind).toBe("checkin");
    const started = await say(SLUG, id, "interview", "Can I use Cassandra for the links?");
    expect(started.pending).toEqual({ kind: "reply", partial: "" });

    const done = await settled(id);
    // Long enough for the check-in to have ended, had it been left to run.
    await sleep(400);
    const after = await getConversationState(SLUG, id, "interview");
    expect(after).toEqual(done);
    expect(after.error).toBeNull();
    expect(after.messages.map((m) => [m.role, m.kind])).toEqual([
      ["candidate", undefined],
      ["interviewer", undefined],
    ]);
  });

  it("stops the check-in's CLI when it gives way", async () => {
    process.env.FAKE_SLOW_MS = "600";
    process.env.FAKE_KILLED = path.join(dir, "killed.txt");
    const id = await openAttempt();
    await startCheckIn(SLUG, id);
    await vi.waitFor(() => fs.stat(record), { timeout: 3_000, interval: 20 });
    await say(SLUG, id, "interview", "Can I use Cassandra for the links?");
    const done = await settled(id);
    expect(await fs.readFile(process.env.FAKE_KILLED, "utf8")).toBe("checkin\n");
    expect(done.messages.map((m) => m.kind)).not.toContain("checkin");
    expect(done.error).toBeNull();
  });

  it("gives way to an authored clarifying question too", async () => {
    process.env.FAKE_SLOW_MS = "400";
    const id = await openAttempt();
    await startCheckIn(SLUG, id);
    const state = await clarify(SLUG, id, 0);
    expect(state.pending).toBeNull();
    expect(state.messages.map((m) => m.text)).toEqual(["Question 0?", "Answer 0."]);
    await sleep(700);
    expect((await getConversation(SLUG, id, "interview")).map((m) => m.text)).toEqual(["Question 0?", "Answer 0."]);
    expect((await getConversationState(SLUG, id, "interview")).error).toBeNull();
  });

  it("does not give way to another check-in", async () => {
    process.env.FAKE_SLOW_MS = "300";
    const id = await openAttempt();
    await startCheckIn(SLUG, id);
    await expect(startCheckIn(SLUG, id)).rejects.toBeInstanceOf(ConversationBusyError);
    await settled(id);
  });
});

describe("finishing the attempt while a check-in runs", () => {
  it("never stores the check-in: the interview is over", async () => {
    process.env.FAKE_SLOW_MS = "400";
    const id = await openAttempt();
    expect((await startCheckIn(SLUG, id)).pending?.kind).toBe("checkin");
    await finishAttempt(SLUG, id, 600);
    await turnDone(SLUG, id, "interview");
    expect(await getConversation(SLUG, id, "interview")).toEqual([]);
    const state = await getConversationState(SLUG, id, "interview");
    expect(state).toEqual({ messages: [], pending: null, error: null });
  });

  it("stops the check-in's CLI, with nothing to show for it", async () => {
    process.env.FAKE_SLOW_MS = "600";
    process.env.FAKE_KILLED = path.join(dir, "killed.txt");
    const id = await openAttempt();
    await startCheckIn(SLUG, id);
    await vi.waitFor(() => fs.stat(record), { timeout: 3_000, interval: 20 });
    await finishAttempt(SLUG, id, 600);
    stopCheckIn(SLUG, id);
    await turnDone(SLUG, id, "interview");
    expect(await fs.readFile(process.env.FAKE_KILLED, "utf8")).toBe("checkin\n");
    expect(await getConversationState(SLUG, id, "interview")).toEqual({ messages: [], pending: null, error: null });
  });

  it("still stores the reply to the candidate's message: they asked for it", async () => {
    process.env.FAKE_SLOW_MS = "300";
    const id = await openAttempt();
    await say(SLUG, id, "interview", "Is a cache enough?");
    await finishAttempt(SLUG, id, 600);
    stopCheckIn(SLUG, id);
    await turnDone(SLUG, id, "interview");
    expect((await getConversation(SLUG, id, "interview")).map((m) => [m.role, m.text])).toEqual([
      ["candidate", "Is a cache enough?"],
      ["interviewer", REPLY],
    ]);
  });
});

describe("clarify holds the thread", () => {
  it("while it adds the question and answer, so a message sent meanwhile is refused", async () => {
    const id = await openAttempt();
    // Hold the attempt's file lock, so the clarification stays in the middle of being added.
    let unlock!: () => void;
    const locked = withAttemptLock(SLUG, id, () => new Promise<void>((resolve) => (unlock = resolve)));
    const clarifying = clarify(SLUG, id, 3);
    await vi.waitFor(async () => expect(await holding(id)).toBe(true), { timeout: 3_000, interval: 10 });

    await expect(say(SLUG, id, "interview", "What about scale?")).rejects.toBeInstanceOf(ConversationBusyError);
    await expect(startCheckIn(SLUG, id)).rejects.toBeInstanceOf(ConversationBusyError);
    await expect(clarify(SLUG, id, 4)).rejects.toBeInstanceOf(ConversationBusyError);

    unlock();
    await locked;
    expect((await clarifying).messages.map((m) => m.text)).toEqual(["Question 3?", "Answer 3."]);
    expect(await holding(id)).toBe(false);
    // Then the thread is free again.
    await say(SLUG, id, "interview", "What about scale?");
    expect((await settled(id)).messages.map((m) => m.text)).toEqual(["Question 3?", "Answer 3.", "What about scale?", REPLY]);
  });
});

describe("closed threads", () => {
  it("closes the interview thread once the attempt is finished, and hides its errors", async () => {
    process.env.FAKE_FAIL = "1";
    const id = await openAttempt();
    await say(SLUG, id, "interview", "What scale?");
    expect((await settled(id)).error).toMatch(/login/);
    await finishAttempt(SLUG, id, 600);

    for (const start of [
      () => say(SLUG, id, "interview", "Hello"),
      () => clarify(SLUG, id, 0),
      () => startCheckIn(SLUG, id),
      () => retry(SLUG, id, "interview"),
    ]) {
      const err = await start().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConversationClosedError);
      expect(err).toBeInstanceOf(ConversationConflictError);
    }
    const state = await getConversationState(SLUG, id, "interview");
    expect(state).toMatchObject({ pending: null, error: null });
    expect(state.messages).toHaveLength(1);
  });

  it("opens the debrief only once the attempt is finished and its evaluation is done", async () => {
    const id = await openAttempt();
    await expect(say(SLUG, id, "debrief", "Why 2/4?")).rejects.toBeInstanceOf(ConversationClosedError);
    await finishAttempt(SLUG, id, 600);
    await expect(say(SLUG, id, "debrief", "Why 2/4?")).rejects.toBeInstanceOf(ConversationClosedError);
    await setEvaluationSummary(SLUG, id, { status: "running", startedAt: new Date().toISOString(), model: "opus" });
    await expect(say(SLUG, id, "debrief", "Why 2/4?")).rejects.toBeInstanceOf(ConversationClosedError);
    expect(await getConversation(SLUG, id, "debrief")).toEqual([]);
    expect(await wasCalled()).toBe(false);
  });
});

describe("the debrief", () => {
  it("answers with the evaluation, the design and the interview in front of the interviewer", async () => {
    const id = await evaluatedAttempt(async (attemptId) => {
      await updateAttempt(SLUG, attemptId, { notes: { deepDives: "Replicate the link table to two followers." } });
      await appendMessages(SLUG, attemptId, "interview", [
        { id: "i1", role: "candidate", text: "Can I assume reads dominate?", at: "2026-12-19T10:00:00.000Z" },
        { id: "i2", role: "interviewer", text: "Yes, 100 to 1.", at: "2026-12-19T10:00:05.000Z" },
      ]);
    });

    const started = await say(SLUG, id, "debrief", "I did cover replication in my deep dives.");
    expect(started.pending?.kind).toBe("reply");
    const done = await settled(id, "debrief");
    expect(done.messages.map((m) => [m.role, m.text])).toEqual([
      ["candidate", "I did cover replication in my deep dives."],
      ["interviewer", REPLY],
    ]);
    // The interview thread is left as it was.
    expect(await getConversation(SLUG, id, "interview")).toHaveLength(2);

    const { stdin } = await recorded();
    expect(stdin).toContain("# Evaluation: Design a URL Shortener");
    expect(stdin).toContain("Solid read path; no replication.");
    expect(stdin).toContain("Replicate the link table to two followers.");
    expect(stdin).toContain("<candidate_message>\nCan I assume reads dominate?\n</candidate_message>");
    expect(stdin).toContain("Yes, 100 to 1.");
    expect(stdin).toContain("<candidate_message>\nI did cover replication in my deep dives.\n</candidate_message>");
    expect(stdin).toMatch(/new design ideas raised only in this debrief are not part of the design/i);
  });

  it("stays open after a failed re-evaluation, which keeps the earlier result", async () => {
    const id = await evaluatedAttempt();
    await setEvaluationSummary(SLUG, id, {
      status: "error",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      error: "timed out",
      last: { score: 64, finishedAt: "2026-12-18T10:02:00.000Z" },
    });
    await say(SLUG, id, "debrief", "Why was replication a gap?");
    expect((await settled(id, "debrief")).messages).toHaveLength(2);
  });
});

describe("getConversationState", () => {
  it("answers 404-style for an unknown attempt", async () => {
    await expect(getConversationState(SLUG, "20260101-000000-abcd", "interview")).rejects.toThrow(/Attempt not found/);
  });
});
