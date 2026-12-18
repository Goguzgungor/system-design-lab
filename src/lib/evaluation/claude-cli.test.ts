import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeCliError, DEFAULT_TIMEOUT_MS, checkClaude, claudeTimeoutMs, runClaude } from "./claude-cli";
import { deadRunError } from "./stale";
import { restoreSafeEnv } from "@/test/safe-env";

const fixtures = path.resolve(import.meta.dirname, "__fixtures__");
const OK = path.join(fixtures, "fake-claude-ok.mjs");
const BAD = path.join(fixtures, "fake-claude-bad.mjs");
const SLOW = path.join(fixtures, "fake-claude-slow.mjs");
const ORPHAN = path.join(fixtures, "fake-claude-orphan.mjs");
const MISSING = path.join(fixtures, "no-such-claude");

const base = { prompt: "Grade this design.", jsonSchema: { type: "object" }, model: "sonnet", cwd: os.tmpdir() };
let scratch: string;

beforeEach(async () => {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-cli-"));
});

afterEach(async () => {
  restoreSafeEnv();
  for (const k of ["FAKE_CLAUDE_MODE", "CLAUDE_TIMEOUT_MS", "FAKE_CLAUDE_PIDFILE", "FAKE_CLAUDE_ORPHAN_EXIT"]) {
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
    expect(r.sessionId).toBe("fake-session-1");
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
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
