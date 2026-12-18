import "server-only";
import { spawn } from "node:child_process";
import type { EvaluatorStatus } from "./types";

export class ClaudeCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaudeCliError";
  }
}

export const DEFAULT_TIMEOUT_MS = 300_000;
const VERSION_TIMEOUT_MS = 15_000;
const SNIPPET_CHARS = 300;

export interface RunClaudeOptions {
  prompt: string;
  systemPrompt?: string;
  jsonSchema: object;
  model: string;
  resumeSessionId?: string;
  timeoutMs?: number;
  cwd: string;
  bin?: string;
}

export interface RunClaudeResult {
  structured: unknown;
  sessionId: string;
  durationMs: number;
}

const resolveBin = (bin?: string) => bin ?? process.env.CLAUDE_BIN ?? "claude";
const snippet = (s: string) => s.trim().slice(0, SNIPPET_CHARS);

function describeDuration(ms: number): string {
  if (ms % 60_000 === 0) return `${ms / 60_000} minute${ms === 60_000 ? "" : "s"}`;
  return `${ms / 1000} seconds`;
}

function notFound(bin: string): ClaudeCliError {
  return new ClaudeCliError(
    `claude CLI not found (tried "${bin}"). Install Claude Code and make sure \`claude\` is on the PATH, or set CLAUDE_BIN.`,
  );
}

interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Spawns the CLI without a shell, writes `input` to stdin and collects its output; kills it after `timeoutMs`. */
function exec(bin: string, args: string[], opts: { input: string; cwd?: string; timeoutMs: number }): Promise<Exit> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: opts.cwd, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5_000).unref();
    }, opts.timeoutMs);

    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(err.code === "ENOENT" ? notFound(bin) : new ClaudeCliError(`could not start claude: ${err.message}`));
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut });
    });
    // The CLI may exit before reading its input (e.g. on a usage error); its exit status says why.
    child.stdin.on("error", () => {});
    child.stdin.end(opts.input);
  });
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseResult(exit: Exit): { structured: unknown; sessionId: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(exit.stdout);
  } catch {
    parsed = undefined;
  }
  const result = isRecord(parsed) ? parsed : null;
  const resultText = typeof result?.result === "string" ? result.result : "";

  if (exit.code !== 0) {
    const how = exit.code === null ? `was killed by ${exit.signal}` : `exited with code ${exit.code}`;
    throw new ClaudeCliError(`claude ${how}: ${snippet(exit.stderr || resultText || exit.stdout) || "no output"}`);
  }
  if (!result) {
    throw new ClaudeCliError(`claude returned non-JSON output: ${snippet(exit.stdout || exit.stderr) || "(empty)"}`);
  }
  if (result.is_error === true) {
    throw new ClaudeCliError(`claude reported an error: ${snippet(resultText || exit.stderr) || "no details"}`);
  }
  if (result.structured_output === undefined || result.structured_output === null) {
    throw new ClaudeCliError(`claude returned no structured output: ${snippet(resultText || exit.stderr) || "no details"}`);
  }
  if (typeof result.session_id !== "string" || !result.session_id) {
    throw new ClaudeCliError("claude returned no session id");
  }
  return { structured: result.structured_output, sessionId: result.session_id };
}

export function buildClaudeArgs(opts: RunClaudeOptions): string[] {
  const args = ["-p", "--safe-mode", "--tools", "", "--output-format", "json", "--model", opts.model];
  args.push("--json-schema", JSON.stringify(opts.jsonSchema));
  if (opts.resumeSessionId) args.push("--resume", opts.resumeSessionId);
  if (opts.systemPrompt) args.push("--system-prompt", opts.systemPrompt);
  return args;
}

/**
 * One `claude -p` turn with no tools and a JSON-schema answer. The prompt goes on stdin;
 * `resumeSessionId` continues an earlier session, and `systemPrompt` is sent whenever given (also on
 * resumed turns, so the persona and feedback language always apply). Any failure is a `ClaudeCliError`.
 */
export async function runClaude(opts: RunClaudeOptions): Promise<RunClaudeResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const started = Date.now();
  const exit = await exec(resolveBin(opts.bin), buildClaudeArgs(opts), { input: opts.prompt, cwd: opts.cwd, timeoutMs });
  if (exit.timedOut) throw new ClaudeCliError(`timed out after ${describeDuration(timeoutMs)}`);
  return { ...parseResult(exit), durationMs: Date.now() - started };
}

/** Whether the CLI can be started, via `claude --version`. Never throws. */
export async function checkClaude(bin?: string): Promise<EvaluatorStatus> {
  try {
    const exit = await exec(resolveBin(bin), ["--version"], { input: "", timeoutMs: VERSION_TIMEOUT_MS });
    if (exit.timedOut) return { available: false, error: "claude --version timed out" };
    if (exit.code !== 0) {
      return { available: false, error: `claude --version failed: ${snippet(exit.stderr || exit.stdout) || "no output"}` };
    }
    return { available: true, version: exit.stdout.trim() };
  } catch (err) {
    return { available: false, error: (err as Error).message };
  }
}
