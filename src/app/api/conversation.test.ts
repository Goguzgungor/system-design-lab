import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAttempt, finishAttempt } from "@/lib/attempts/store";
import { turnDone } from "@/lib/interview/runner";
import type { ConversationState, Thread } from "@/lib/interview/types";
import { setTestRequestHeaders } from "@/test/next-headers";
import { restoreSafeEnv } from "@/test/safe-env";
import * as conversation from "./questions/[slug]/attempts/[attemptId]/conversation/route";
import * as finish from "./questions/[slug]/attempts/[attemptId]/finish/route";

vi.mock("next/server", () => ({ connection: async () => {} }));

const SLUG = "url-shortener";
const FAKE = path.resolve(import.meta.dirname, "../../lib/evaluation/__fixtures__/fake-claude-interviewer.mjs");
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-conversation-api-"));
  process.env.DATA_DIR = dir;
  process.env.CONTENT_DIR = path.resolve(import.meta.dirname, "../../lib/content/__fixtures__/content");
  process.env.CLAUDE_BIN = FAKE;
});

afterEach(async () => {
  restoreSafeEnv();
  for (const k of ["CONTENT_DIR", "FAKE_SLOW_MS", "FAKE_KILLED", "FAKE_RECORD"]) delete process.env[k];
  await fs.rm(dir, { recursive: true, force: true });
});

const ctx = (slug: string, attemptId: string) => ({ params: Promise.resolve({ slug, attemptId }) });
const get = (thread?: string) =>
  new Request(`http://localhost/api/conversation${thread === undefined ? "" : `?thread=${thread}`}`);
const post = (body: unknown) => new Request("http://localhost/api/conversation", { method: "POST", body: JSON.stringify(body) });

async function attempt(): Promise<string> {
  return (await createAttempt(SLUG)).id;
}

async function stateOf(id: string, thread: Thread = "interview"): Promise<ConversationState> {
  const res = await conversation.GET(get(thread), ctx(SLUG, id));
  expect(res.status).toBe(200);
  return res.json();
}

describe("conversation API", () => {
  it("GET returns the thread's state", async () => {
    const id = await attempt();
    expect(await stateOf(id)).toEqual({ messages: [], pending: null, error: null });
    expect(await stateOf(id, "debrief")).toEqual({ messages: [], pending: null, error: null });
  });

  it("GET needs a known thread", async () => {
    const id = await attempt();
    expect((await conversation.GET(get(), ctx(SLUG, id))).status).toBe(400);
    expect((await conversation.GET(get("notes"), ctx(SLUG, id))).status).toBe(400);
  });

  it("POST say starts a reply (202); GET then shows it stored", async () => {
    const id = await attempt();
    const res = await conversation.POST(post({ thread: "interview", action: "say", text: "What scale?" }), ctx(SLUG, id));
    expect(res.status).toBe(202);
    const started: ConversationState = await res.json();
    expect(started.messages.map((m) => m.text)).toEqual(["What scale?"]);
    expect(started.pending?.kind).toBe("reply");

    await turnDone(SLUG, id, "interview");
    const done = await stateOf(id);
    expect(done.pending).toBeNull();
    expect(done.messages.map((m) => m.role)).toEqual(["candidate", "interviewer"]);
  });

  it("a second POST while a turn is pending is 409, with a code that says so", async () => {
    process.env.FAKE_SLOW_MS = "300";
    const id = await attempt();
    expect((await conversation.POST(post({ thread: "interview", action: "say", text: "One" }), ctx(SLUG, id))).status).toBe(202);
    for (const body of [
      { thread: "interview", action: "say", text: "Two" },
      { thread: "interview", action: "checkin" },
      { thread: "interview", action: "clarify", index: 0 },
    ]) {
      const res = await conversation.POST(post(body), ctx(SLUG, id));
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "The interviewer is still answering", code: "conversation-busy" });
    }
    await turnDone(SLUG, id, "interview");
    expect((await stateOf(id)).messages.map((m) => m.text)).toEqual(["One", expect.any(String)]);
  });

  it("a message sent during a silent check-in is accepted (202): the check-in gives way", async () => {
    process.env.FAKE_SLOW_MS = "300";
    const id = await attempt();
    expect((await conversation.POST(post({ thread: "interview", action: "checkin" }), ctx(SLUG, id))).status).toBe(202);
    const res = await conversation.POST(post({ thread: "interview", action: "say", text: "Can I shard by link?" }), ctx(SLUG, id));
    expect(res.status).toBe(202);
    expect(((await res.json()) as ConversationState).pending?.kind).toBe("reply");
    await turnDone(SLUG, id, "interview");
    expect((await stateOf(id)).messages.map((m) => [m.role, m.kind])).toEqual([
      ["candidate", undefined],
      ["interviewer", undefined],
    ]);
  });

  it("finishing the attempt stops a check-in still running: its CLI ends and nothing is added", async () => {
    process.env.FAKE_SLOW_MS = "600";
    process.env.FAKE_KILLED = path.join(dir, "killed.txt");
    process.env.FAKE_RECORD = path.join(dir, "record.json");
    const id = await attempt();
    expect((await conversation.POST(post({ thread: "interview", action: "checkin" }), ctx(SLUG, id))).status).toBe(202);
    await vi.waitFor(() => fs.stat(process.env.FAKE_RECORD!), { timeout: 3_000, interval: 20 });
    const finishing = new Request("http://localhost/api/finish", { method: "POST", body: JSON.stringify({ elapsedSeconds: 600 }) });
    expect((await finish.POST(finishing, ctx(SLUG, id))).status).toBe(200);
    await turnDone(SLUG, id, "interview");
    expect(await fs.readFile(process.env.FAKE_KILLED, "utf8")).toBe("checkin\n");
    expect(await stateOf(id)).toEqual({ messages: [], pending: null, error: null });
  });

  it("refuses an empty or over-long message with 400", async () => {
    const id = await attempt();
    for (const text of ["", "   \n ", "x".repeat(4001)]) {
      const res = await conversation.POST(post({ thread: "interview", action: "say", text }), ctx(SLUG, id));
      expect(res.status).toBe(400);
    }
    expect((await stateOf(id)).messages).toEqual([]);
    const res = await conversation.POST(post({ thread: "interview", action: "say", text: "x".repeat(4000) }), ctx(SLUG, id));
    expect(res.status).toBe(202);
    await turnDone(SLUG, id, "interview");
  });

  it("refuses malformed bodies with 400", async () => {
    const id = await attempt();
    for (const body of [
      {},
      { thread: "interview", action: "shout", text: "x" },
      { thread: "review", action: "say", text: "x" },
      { thread: "interview", action: "say", text: "x", extra: 1 },
      { thread: "debrief", action: "clarify", index: 0 },
      { thread: "debrief", action: "checkin" },
      { thread: "interview", action: "clarify", index: -1 },
      { thread: "interview", action: "clarify", index: 1.5 },
    ]) {
      expect((await conversation.POST(post(body), ctx(SLUG, id))).status).toBe(400);
    }
    const raw = new Request("http://localhost/api/conversation", { method: "POST", body: "{nope" });
    expect((await conversation.POST(raw, ctx(SLUG, id))).status).toBe(400);
  });

  it("POST clarify adds the authored question and answer (200); an unknown index is 400", async () => {
    const id = await attempt();
    const res = await conversation.POST(post({ thread: "interview", action: "clarify", index: 2 }), ctx(SLUG, id));
    expect(res.status).toBe(200);
    const state: ConversationState = await res.json();
    expect(state.messages.map((m) => [m.role, m.text, m.kind, m.clarification])).toEqual([
      ["candidate", "Question 2?", "clarification", 2],
      ["interviewer", "Answer 2.", "clarification", 2],
    ]);
    expect(state.pending).toBeNull();
    const bad = await conversation.POST(post({ thread: "interview", action: "clarify", index: 5 }), ctx(SLUG, id));
    expect(bad.status).toBe(400);
  });

  it("POST checkin starts a check-in (202); retry with nothing unanswered is 409", async () => {
    const id = await attempt();
    const res = await conversation.POST(post({ thread: "interview", action: "checkin" }), ctx(SLUG, id));
    expect(res.status).toBe(202);
    expect(((await res.json()) as ConversationState).pending?.kind).toBe("checkin");
    await turnDone(SLUG, id, "interview");
    expect((await stateOf(id)).messages.map((m) => m.kind)).toEqual(["checkin"]);

    const again = await conversation.POST(post({ thread: "interview", action: "retry" }), ctx(SLUG, id));
    expect(again.status).toBe(409);
    expect((await again.json()).code).toBe("nothing-to-retry");
  });

  it("is 409 on a closed thread: the interview of a finished attempt, the debrief before an evaluation", async () => {
    const id = await attempt();
    await finishAttempt(SLUG, id, 60);
    for (const body of [
      { thread: "interview", action: "say", text: "Hello" },
      { thread: "debrief", action: "say", text: "Why?" },
    ]) {
      const res = await conversation.POST(post(body), ctx(SLUG, id));
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe("conversation-closed");
    }
  });

  it("is 404 for an unknown attempt or question", async () => {
    const id = await attempt();
    expect((await conversation.GET(get("interview"), ctx(SLUG, "20260101-000000-abcd"))).status).toBe(404);
    expect((await conversation.GET(get("interview"), ctx("nope", id))).status).toBe(404);
    expect((await conversation.GET(get("interview"), ctx(SLUG, "../x"))).status).toBe(404);
    const res = await conversation.POST(post({ thread: "interview", action: "say", text: "Hi" }), ctx(SLUG, "20260101-000000-abcd"));
    expect(res.status).toBe(404);
  });
});

describe("conversation API from outside the app", () => {
  afterEach(() => setTestRequestHeaders({ host: "localhost:3000" }));

  it("refuses a foreign Host or another site with 403", async () => {
    const id = await attempt();
    setTestRequestHeaders({ host: "attacker.example:3000" });
    expect((await conversation.GET(get("interview"), ctx(SLUG, id))).status).toBe(403);
    expect((await conversation.POST(post({ thread: "interview", action: "say", text: "Hi" }), ctx(SLUG, id))).status).toBe(403);
    setTestRequestHeaders({ host: "localhost:3000", origin: "https://evil.example", "sec-fetch-site": "cross-site" });
    expect((await conversation.POST(post({ thread: "interview", action: "checkin" }), ctx(SLUG, id))).status).toBe(403);
    setTestRequestHeaders({ host: "localhost:3000" });
    expect((await stateOf(id)).messages).toEqual([]);
  });
});
