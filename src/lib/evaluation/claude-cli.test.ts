import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeCliError, DEFAULT_TIMEOUT_MS, checkClaude, claudeTimeoutMs, runClaude, streamClaude } from "./claude-cli";
import { deadRunError } from "./stale";
import { restoreSafeEnv } from "@/test/safe-env";

const fixtures = path.resolve(import.meta.dirname, "__fixtures__");
const OK = path.join(fixtures, "fake-claude-ok.mjs");
const BAD = path.join(fixtures, "fake-claude-bad.mjs");
const SLOW = path.join(fixtures, "fake-claude-slow.mjs");
const ORPHAN = path.join(fixtures, "fake-claude-orphan.mjs");
const INTERVIEWER = path.join(fixtures, "fake-claude-interviewer.mjs");
const MISSING = path.join(fixtures, "no-such-claude");

const base = { prompt: "Grade this design.", jsonSchema: { type: "object" }, model: "sonnet", cwd: os.tmpdir() };
let scratch: string;

beforeEach(async () => {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-cli-"));
});

afterEach(async () => {
  restoreSafeEnv();
  for (const k of [
    "FAKE_CLAUDE_MODE",
    "CLAUDE_TIMEOUT_MS",
    "FAKE_CLAUDE_PIDFILE",
    "FAKE_CLAUDE_ORPHAN_EXIT",
    "FAKE_FAIL",
    "FAKE_SLOW_MS",
    "FAKE_REPLY",
    "FAKE_RECORD",
    "FAKE_NO_RESULT",
    "FAKE_SPLIT_UTF8",
    "FAKE_NO_SESSION",
    "FAKE_KILLED",
  ]) {
    delete process.env[k];
  }
  await fs.rm(scratch, { recursive: true, force: true });
});

/** Waits until no process has this pid (signal 0 only checks existence). */
async function expectDead(pid: number): Promise<void> {
  await vi.waitFor(
    () => {
      expect(() => process.kill(pid, 0)).toThrow();
    },
    { timeout: 3_000, interval: 50 },
  );
}

/** The grandchild's pid, once the fake CLI has written it (it does so after it has started). */
async function grandchildPid(pidFile: string): Promise<number> {
  return vi.waitFor(
    async () => {
      // The file can exist but still be empty (open-with-truncate, then write): keep polling until a real pid.
      const pid = Number(await fs.readFile(pidFile, "utf8"));
      if (!Number.isInteger(pid) || pid <= 0) throw new Error(`no pid yet in ${pidFile}`);
      return pid;
    },
    { timeout: 3_000, interval: 50 },
  );
}

describe("runClaude", () => {
  it("passes the prompt on stdin and returns the structured output and session id", async () => {
    const r = await runClaude({ ...base, bin: OK, systemPrompt: "You are an interviewer." });
    const structured = r.structured as { prompt: string; args: string[] };
    expect(structured.prompt).toBe("Grade this design.");
    expect(structured.args).toEqual([
      "-p",
      "--safe-mode",
      "--tools",
      "",
      "--output-format",
      "json",
      "--model",
      "sonnet",
      "--json-schema",
      '{"type":"object"}',
      "--system-prompt",
      "You are an interviewer.",
    ]);
    // Evaluations are resumed by follow-up grading: their sessions are kept.
    expect(structured.args).not.toContain("--no-session-persistence");
    expect(r.sessionId).toBe("fake-session-1");
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("with persistSession false, leaves no session on disk and needs no session id", async () => {
    const record = path.join(scratch, "record.json");
    process.env.FAKE_RECORD = record;
    process.env.FAKE_NO_SESSION = "1";
    const checkIn = { ...base, bin: INTERVIEWER, jsonSchema: { type: "object" } };
    const r = await runClaude({ ...checkIn, persistSession: false });
    expect(r).toMatchObject({ structured: { interject: true }, sessionId: "" });
    const { args } = JSON.parse(await fs.readFile(record, "utf8")) as { args: string[] };
    expect(args).toContain("--no-session-persistence");
    expect(args).not.toContain("--resume");
    // A persisted session still needs its id, to be resumed.
    await expect(runClaude(checkIn)).rejects.toThrow(/no session id/);
  });

  it("stops the CLI and rejects with \"cancelled\" when its signal is aborted", async () => {
    const killed = path.join(scratch, "killed.txt");
    const record = path.join(scratch, "record.json");
    process.env.FAKE_KILLED = killed;
    process.env.FAKE_RECORD = record;
    process.env.FAKE_SLOW_MS = "5000";
    const controller = new AbortController();
    const started = Date.now();
    const run = runClaude({ ...base, bin: INTERVIEWER, persistSession: false, signal: controller.signal });
    // Once the CLI has started (it records its call first).
    await vi.waitFor(() => fs.stat(record), { timeout: 3_000, interval: 20 });
    controller.abort();
    const err = await run.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeCliError);
    expect((err as Error).message).toBe("cancelled");
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(await fs.readFile(killed, "utf8")).toBe("checkin\n");
  });

  it("never starts the CLI when its signal is already aborted", async () => {
    const record = path.join(scratch, "record.json");
    process.env.FAKE_RECORD = record;
    await expect(runClaude({ ...base, bin: INTERVIEWER, signal: AbortSignal.abort() })).rejects.toThrow("cancelled");
    await expect(streamClaude({ prompt: "x", model: "haiku", cwd: os.tmpdir(), bin: INTERVIEWER, signal: AbortSignal.abort() })).rejects.toThrow("cancelled");
    await expect(fs.stat(record)).rejects.toThrow(/ENOENT/);
  });

  it("resumes a session by id", async () => {
    const r = await runClaude({ ...base, bin: OK, resumeSessionId: "abc-123" });
    const { args } = r.structured as { args: string[] };
    expect(args.slice(-2)).toEqual(["--resume", "abc-123"]);
    expect(r.sessionId).toBe("abc-123");
  });

  it("sends the current system prompt on a resumed turn instead of the session's recorded one", async () => {
    // By default the CLI reuses the prompt recorded on the session's first request (--system-prompt-snapshot).
    const r = await runClaude({ ...base, bin: OK, resumeSessionId: "abc-123", systemPrompt: "Answer in Turkish." });
    const { args } = r.structured as { args: string[] };
    expect(args.slice(-6)).toEqual([
      "--resume",
      "abc-123",
      "--system-prompt",
      "Answer in Turkish.",
      "--system-prompt-snapshot",
      "off",
    ]);
  });

  it("uses CLAUDE_BIN when no bin is given", async () => {
    process.env.CLAUDE_BIN = OK;
    expect((await runClaude(base)).sessionId).toBe("fake-session-1");
  });

  it("rejects non-JSON output with the start of what was printed", async () => {
    const err = await runClaude({ ...base, bin: BAD }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeCliError);
    expect((err as Error).message).toMatch(/non-JSON[\s\S]*Welcome to Claude Code/);
  });

  it("rejects an error result (e.g. logged out) with its message", async () => {
    process.env.FAKE_CLAUDE_MODE = "error";
    await expect(runClaude({ ...base, bin: OK })).rejects.toThrow(/Please run \/login/);
  });

  it("rejects a result without structured output", async () => {
    process.env.FAKE_CLAUDE_MODE = "no-structured";
    await expect(runClaude({ ...base, bin: OK })).rejects.toThrow(/no structured output[\s\S]*cannot answer/);
  });

  it("kills the CLI and rejects when it times out", async () => {
    const started = Date.now();
    const err = await runClaude({ ...base, bin: SLOW, timeoutMs: 200 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeCliError);
    expect((err as Error).message).toMatch(/timed out/);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("uses CLAUDE_TIMEOUT_MS as the default timeout", async () => {
    process.env.CLAUDE_TIMEOUT_MS = "200";
    await expect(runClaude({ ...base, bin: SLOW })).rejects.toThrow(/timed out/);
  });

  it("on timeout, kills the CLI's whole process group, including a grandchild holding the pipes", async () => {
    const pidFile = path.join(scratch, "grandchild.pid");
    process.env.FAKE_CLAUDE_PIDFILE = pidFile;
    // The timeout also covers the fake CLI's own start (node boot, spawning the grandchild, writing the pid
    // file), which a loaded machine stretches: it is long enough for that, and the kill is judged by how
    // much later than the timeout the run ends, not by an absolute time.
    const timeoutMs = 1_500;
    const started = Date.now();
    await expect(runClaude({ ...base, bin: ORPHAN, timeoutMs })).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(timeoutMs + 2_000);
    await expectDead(await grandchildPid(pidFile));
  });

  it("settles soon after the CLI exits even if a grandchild keeps the pipes open, and kills it", async () => {
    const pidFile = path.join(scratch, "grandchild.pid");
    process.env.FAKE_CLAUDE_PIDFILE = pidFile;
    process.env.FAKE_CLAUDE_ORPHAN_EXIT = "1";
    const started = Date.now();
    const r = await runClaude({ ...base, bin: ORPHAN });
    expect(r).toMatchObject({ structured: { ok: true }, sessionId: "orphan" });
    expect(Date.now() - started).toBeLessThan(3_000);
    await expectDead(await grandchildPid(pidFile));
  });

  it("stops reading and rejects when the CLI prints more than 5 MB", async () => {
    process.env.FAKE_CLAUDE_MODE = "flood";
    await expect(runClaude({ ...base, bin: OK })).rejects.toThrow(/more than 5 MB/);
  });

  it("on a non-zero exit, reports the JSON result rather than stderr noise", async () => {
    process.env.FAKE_CLAUDE_MODE = "error";
    const err = await runClaude({ ...base, bin: OK }).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/exited with code 1: Invalid API key · Please run \/login/);
    expect((err as Error).message).not.toMatch(/noisy/);
  });

  it("explains when the CLI is not installed", async () => {
    const err = await runClaude({ ...base, bin: MISSING }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeCliError);
    expect((err as Error).message).toMatch(/claude CLI not found/);
  });
});

describe("streamClaude", () => {
  const turn = { prompt: "The candidate asks about scale.", model: "haiku", cwd: os.tmpdir(), bin: INTERVIEWER };
  const REPLY = "Good question. Let's say 10 million daily users. What does that mean for storage?";

  it("calls onText with the reply growing as it streams, and resolves with the result's text", async () => {
    const seen: string[] = [];
    const r = await streamClaude({ ...turn, onText: (t) => seen.push(t) });
    expect(r.text).toBe(REPLY);
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
    expect(seen.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i].length).toBeGreaterThan(seen[i - 1].length);
      expect(seen[i].startsWith(seen[i - 1])).toBe(true);
    }
    expect(seen.at(-1)).toBe(REPLY);
  });

  it("streams with partial messages and no saved session, the prompt on stdin and the system prompt as an argument, never a schema", async () => {
    const record = path.join(scratch, "record.json");
    process.env.FAKE_RECORD = record;
    await streamClaude({ ...turn, systemPrompt: "You are the interviewer." });
    const { args, stdin } = JSON.parse(await fs.readFile(record, "utf8")) as { args: string[]; stdin: string };
    expect(stdin).toBe("The candidate asks about scale.");
    expect(args).toEqual([
      "-p",
      "--safe-mode",
      "--tools",
      "",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--no-session-persistence",
      "--model",
      "haiku",
      "--system-prompt",
      "You are the interviewer.",
    ]);
    expect(args).not.toContain("--json-schema");
  });

  it("decodes text whose characters are split across output chunks", async () => {
    process.env.FAKE_REPLY = "Güzel soru: ölçeği şöyle düşünelim, günde 10 milyon kullanıcı. Depolama için bu ne demek?";
    process.env.FAKE_SPLIT_UTF8 = "1";
    const seen: string[] = [];
    const r = await streamClaude({ ...turn, onText: (t) => seen.push(t) });
    expect(r.text).toBe(process.env.FAKE_REPLY);
    expect(seen.join("")).not.toContain("\uFFFD");
    expect(seen.at(-1)).toBe(process.env.FAKE_REPLY);
  });

  it("rejects a failed run (e.g. logged out) with the CLI's message", async () => {
    process.env.FAKE_FAIL = "1";
    const err = await streamClaude(turn).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeCliError);
    expect((err as Error).message).toMatch(/exited with code 1: .*Please run \/login/);
  });

  it("rejects a run that ends without a result", async () => {
    process.env.FAKE_NO_RESULT = "1";
    const err = await streamClaude(turn).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeCliError);
    expect((err as Error).message).toMatch(/no result/);
  });

  it("kills the CLI and rejects when it times out", async () => {
    process.env.FAKE_SLOW_MS = "5000";
    const started = Date.now();
    const err = await streamClaude({ ...turn, timeoutMs: 200 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeCliError);
    expect((err as Error).message).toMatch(/timed out/);
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it("explains when the CLI is not installed", async () => {
    await expect(streamClaude({ ...turn, bin: MISSING })).rejects.toThrow(/claude CLI not found/);
  });

  it("stops the CLI and rejects with \"cancelled\" when its signal is aborted", async () => {
    const killed = path.join(scratch, "killed.txt");
    process.env.FAKE_KILLED = killed;
    process.env.FAKE_SLOW_MS = "5000";
    const controller = new AbortController();
    let streamed = "";
    const run = streamClaude({ ...turn, signal: controller.signal, onText: (t) => (streamed = t) });
    await vi.waitFor(() => expect(streamed).toBe(REPLY), { timeout: 3_000, interval: 20 });
    controller.abort();
    await expect(run).rejects.toThrow(/^cancelled$/);
    expect(await fs.readFile(killed, "utf8")).toBe("reply\n");
  });
});

describe("claudeTimeoutMs", () => {
  it("defaults to 10 minutes, room for an opus evaluation (about 4-5 minutes)", () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(10 * 60_000);
    expect(claudeTimeoutMs()).toBe(10 * 60_000);
  });

  it("takes CLAUDE_TIMEOUT_MS when it is a positive integer", () => {
    process.env.CLAUDE_TIMEOUT_MS = "900000";
    expect(claudeTimeoutMs()).toBe(900_000);
    for (const bad of ["0", "-5", "1.5", "ten"]) {
      process.env.CLAUDE_TIMEOUT_MS = bad;
      expect(claudeTimeoutMs()).toBe(DEFAULT_TIMEOUT_MS);
    }
  });

  it("moves the stale-run cutoff with it: a 9-minute run is still live under the default", () => {
    const startedAt = "2026-12-18T10:00:00.000Z";
    const running = { status: "running", startedAt, bootId: "b" } as const;
    const ctx = { bootId: "b", now: Date.parse(startedAt) + 9 * 60_000, timeoutMs: claudeTimeoutMs() };
    expect(deadRunError(running, ctx)).toBeNull();
  });
});

describe("checkClaude", () => {
  it("reports the version when the CLI runs", async () => {
    expect(await checkClaude(OK)).toEqual({ available: true, version: "9.9.9 (Fake Claude)" });
  });

  it("reports unavailable when the CLI is missing", async () => {
    const status = await checkClaude(MISSING);
    expect(status.available).toBe(false);
    expect(status.error).toMatch(/not found/);
  });
});
