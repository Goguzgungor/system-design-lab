import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ClaudeCliError, checkClaude, runClaude } from "./claude-cli";

const fixtures = path.resolve(import.meta.dirname, "__fixtures__");
const OK = path.join(fixtures, "fake-claude-ok.mjs");
const BAD = path.join(fixtures, "fake-claude-bad.mjs");
const SLOW = path.join(fixtures, "fake-claude-slow.mjs");
const MISSING = path.join(fixtures, "no-such-claude");

const base = { prompt: "Grade this design.", jsonSchema: { type: "object" }, model: "sonnet", cwd: os.tmpdir() };

afterEach(() => {
  delete process.env.FAKE_CLAUDE_MODE;
  delete process.env.CLAUDE_BIN;
});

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

  it("explains when the CLI is not installed", async () => {
    const err = await runClaude({ ...base, bin: MISSING }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeCliError);
    expect((err as Error).message).toMatch(/claude CLI not found/);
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
