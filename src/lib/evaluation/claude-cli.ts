import "server-only";
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { createStatusCache } from "./status-cache";
import type { EvaluatorStatus } from "./types";

export class ClaudeCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaudeCliError";
  }
}

/** 10 minutes: an opus evaluation (the default model) takes about 4-5 minutes. */
export const DEFAULT_TIMEOUT_MS = 600_000;
const VERSION_TIMEOUT_MS = 15_000;
const SNIPPET_CHARS = 300;
/** stdout and stderr together; a real result is a few tens of KB. */
const MAX_OUTPUT_BYTES = 5 * 1024 * 1024;
/** After SIGTERM, how long the process group gets before SIGKILL. */
const KILL_GRACE_MS = 5_000;
/** After the CLI exits, how long to wait for its pipes to close before giving up on stragglers holding them. */
const EXIT_DRAIN_MS = 500;

export interface RunClaudeOptions {
  prompt: string;
  systemPrompt?: string;
  jsonSchema: object;
  model: string;
  resumeSessionId?: string;
  /**
   * Whether the CLI saves the session to disk so it can be resumed (default true: evaluations and their
   * follow-up grading resume it). False for one-off turns: `--no-session-persistence`, and no session id needed.
   */
  persistSession?: boolean;
  /** Defaults to `CLAUDE_TIMEOUT_MS` from the environment, else 10 minutes. */
  timeoutMs?: number;
  cwd: string;
  bin?: string;
  /** Aborting it stops the CLI (its whole process group) and rejects with "cancelled". */
  signal?: AbortSignal;
}

export interface RunClaudeResult {
  structured: unknown;
  /** Empty when the session is not persisted and the CLI names none. */
  sessionId: string;
  durationMs: number;
}

/** The CLI to run: `bin`, else `CLAUDE_BIN`, else `claude` on the PATH. */
export const resolveBin = (bin?: string) => bin ?? process.env.CLAUDE_BIN ?? "claude";
const snippet = (s: string) => s.trim().slice(0, SNIPPET_CHARS);

/** How long one CLI run may take: `CLAUDE_TIMEOUT_MS` from the environment, else 10 minutes. */
export function claudeTimeoutMs(): number {
  const fromEnv = Number(process.env.CLAUDE_TIMEOUT_MS);
  return Number.isInteger(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_TIMEOUT_MS;
}

function describeDuration(ms: number): string {
  if (ms % 60_000 === 0) return `${ms / 60_000} minute${ms === 60_000 ? "" : "s"}`;
  return `${ms / 1000} seconds`;
}

/** What went wrong only; the pages add how to fix it (see `cliErrorHint`). */
function notFound(bin: string): ClaudeCliError {
  return new ClaudeCliError(`claude CLI not found (tried "${bin}")`);
}

function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

// Process groups of CLIs still running. They are detached from the server's group, so a Ctrl-C in the
// terminal does not reach them; when the server exits, take them down too. Process-wide via globalThis.
const g = globalThis as typeof globalThis & {
  __sdlClaudeGroups?: Set<number>;
  __sdlClaudeStatus?: ReturnType<typeof createStatusCache>;
};
const liveGroups = (g.__sdlClaudeGroups ??= (() => {
  const groups = new Set<number>();
  process.once("exit", () => groups.forEach((pid) => killGroup(pid, "SIGTERM")));
  return groups;
})());

interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  aborted: "timeout" | "overflow" | "cancelled" | null;
}

/**
 * Spawns the CLI without a shell, writes `input` to stdin and collects its output. The CLI leads its
 * own process group, so a timeout or runaway output kills it with anything it started. Settles on
 * `close` normally, or shortly after `exit` when a stray process keeps the pipes open. `onStdout` gets
 * stdout as it arrives, decoded (a character split across chunks arrives whole), until the run settles
 * or is aborted. Aborting `signal` stops the CLI like a timeout does.
 */
function exec(
  bin: string,
  args: string[],
  opts: { input: string; cwd?: string; timeoutMs: number; onStdout?: (chunk: string) => void; signal?: AbortSignal },
): Promise<Exit> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: opts.cwd, stdio: ["pipe", "pipe", "pipe"], detached: true });
    const pid = child.pid;
    if (pid !== undefined) liveGroups.add(pid);

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let bytes = 0;
    let aborted: Exit["aborted"] = null;
    let exit: Pick<Exit, "code" | "signal"> | null = null;
    let closed = false;
    let settled = false;
    let graceTimer: NodeJS.Timeout | undefined;
    let drainTimer: NodeJS.Timeout | undefined;
    const decoder = opts.onStdout ? new StringDecoder("utf8") : null;

    const finish = () => {
      settled = true;
      opts.signal?.removeEventListener("abort", cancel);
      clearTimeout(timer);
      clearTimeout(graceTimer);
      clearTimeout(drainTimer);
      if (pid !== undefined) {
        // Whatever is left in the group (a straggler holding the pipes, or a CLI ignoring SIGTERM) goes now.
        if (aborted || !closed) killGroup(pid, "SIGKILL");
        liveGroups.delete(pid);
      }
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const settle = () => {
      if (settled) return;
      finish();
      const rest = aborted ? "" : decoder?.end();
      if (rest) opts.onStdout?.(rest);
      resolve({
        code: exit?.code ?? null,
        signal: exit?.signal ?? null,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
        aborted,
      });
    };
    const abort = (reason: NonNullable<Exit["aborted"]>) => {
      if (aborted || settled) return;
      aborted = reason;
      if (pid !== undefined) killGroup(pid, "SIGTERM");
      graceTimer = setTimeout(settle, KILL_GRACE_MS);
      if (exit) settle();
    };
    const timer = setTimeout(() => abort("timeout"), opts.timeoutMs);
    const cancel = () => abort("cancelled");
    if (opts.signal?.aborted) cancel();
    else opts.signal?.addEventListener("abort", cancel, { once: true });

    const collect = (into: Buffer[], onChunk?: (chunk: Buffer) => void) => (chunk: Buffer) => {
      if (aborted || settled) return;
      bytes += chunk.length;
      if (bytes > MAX_OUTPUT_BYTES) abort("overflow");
      else {
        into.push(chunk);
        onChunk?.(chunk);
      }
    };
    child.stdout.on("data", collect(stdout, decoder ? (chunk) => opts.onStdout?.(decoder.write(chunk)) : undefined));
    child.stderr.on("data", collect(stderr));
    child.on("error", (err: NodeJS.ErrnoException) => {
      if (settled) return;
      finish();
      reject(err.code === "ENOENT" ? notFound(bin) : new ClaudeCliError(`could not start claude: ${err.message}`));
    });
    child.on("exit", (code, signal) => {
      exit = { code, signal };
      if (aborted) settle();
      else drainTimer = setTimeout(settle, EXIT_DRAIN_MS);
    });
    child.on("close", () => {
      closed = true;
      settle();
    });
    // The CLI may exit before reading its input (e.g. on a usage error); its exit status says why.
    child.stdin.on("error", () => {});
    child.stdin.end(opts.input);
  });
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseResult(exit: Exit, requireSession: boolean): { structured: unknown; sessionId: string } {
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
    // The JSON result says why (e.g. "Please run /login"); stderr is often unrelated noise.
    throw new ClaudeCliError(`claude ${how}: ${snippet(resultText || exit.stderr || exit.stdout) || "no output"}`);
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
  const sessionId = typeof result.session_id === "string" ? result.session_id : "";
  if (requireSession && !sessionId) throw new ClaudeCliError("claude returned no session id");
  return { structured: result.structured_output, sessionId };
}

export function buildClaudeArgs(opts: RunClaudeOptions): string[] {
  const args = ["-p", "--safe-mode", "--tools", "", "--output-format", "json", "--model", opts.model];
  args.push("--json-schema", JSON.stringify(opts.jsonSchema));
  if (opts.persistSession === false) args.push("--no-session-persistence");
  if (opts.resumeSessionId) args.push("--resume", opts.resumeSessionId);
  if (opts.systemPrompt) {
    args.push("--system-prompt", opts.systemPrompt);
    // The CLI records a session's system prompt on its first request and, by default, sends that record
    // on every resume even when new text is passed: "off" sends this one (e.g. a changed feedback language).
    if (opts.resumeSessionId) args.push("--system-prompt-snapshot", "off");
  }
  return args;
}

/**
 * One `claude -p` turn with no tools and a JSON-schema answer. The prompt goes on stdin;
 * `resumeSessionId` continues an earlier session, and `systemPrompt` is sent whenever given; on a
 * resumed turn it replaces the session's recorded one (`--system-prompt-snapshot off`), so the current
 * persona and feedback language apply to follow-up grading. `persistSession: false` runs a one-off turn
 * that leaves no session on disk. Any failure is a `ClaudeCliError`.
 */
export async function runClaude(opts: RunClaudeOptions): Promise<RunClaudeResult> {
  const timeoutMs = opts.timeoutMs ?? claudeTimeoutMs();
  const started = Date.now();
  throwIfCancelled(opts.signal);
  const exit = await exec(resolveBin(opts.bin), buildClaudeArgs(opts), {
    input: opts.prompt,
    cwd: opts.cwd,
    timeoutMs,
    signal: opts.signal,
  });
  throwIfAborted(exit, timeoutMs);
  return { ...parseResult(exit, opts.persistSession !== false), durationMs: Date.now() - started };
}

const CANCELLED = "cancelled";

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new ClaudeCliError(CANCELLED);
}

function throwIfAborted(exit: Exit, timeoutMs: number): void {
  if (exit.aborted === "cancelled") throw new ClaudeCliError(CANCELLED);
  if (exit.aborted === "timeout") throw new ClaudeCliError(`timed out after ${describeDuration(timeoutMs)}`);
  if (exit.aborted === "overflow") {
    throw new ClaudeCliError(`claude printed more than ${MAX_OUTPUT_BYTES / 1024 / 1024} MB of output and was stopped`);
  }
}

export interface StreamClaudeOptions {
  prompt: string;
  systemPrompt?: string;
  model: string;
  cwd: string;
  /** Defaults to `CLAUDE_TIMEOUT_MS` from the environment, else 10 minutes. */
  timeoutMs?: number;
  bin?: string;
  /** Called with the reply so far each time more of it arrives. */
  onText?: (textSoFar: string) => void;
  /** Aborting it stops the CLI (its whole process group) and rejects with "cancelled". */
  signal?: AbortSignal;
}

function buildStreamArgs(opts: StreamClaudeOptions): string[] {
  const args = ["-p", "--safe-mode", "--tools", "", "--output-format", "stream-json", "--verbose"];
  args.push("--include-partial-messages", "--no-session-persistence", "--model", opts.model);
  if (opts.systemPrompt) args.push("--system-prompt", opts.systemPrompt);
  return args;
}

/**
 * One `claude -p` turn with no tools and a plain-text answer, streamed: the CLI prints one JSON event
 * per line, and the text of each `content_block_delta` is passed on through `onText` as it arrives. The
 * prompt goes on stdin. A streamed turn is never resumed, so it leaves no session on disk
 * (`--no-session-persistence`). Resolves with the final `result` event's text. Any failure (a non-zero
 * exit, an error result, no result at all, a timeout, runaway output, a cancel) is a `ClaudeCliError`.
 */
export async function streamClaude(opts: StreamClaudeOptions): Promise<{ text: string; durationMs: number }> {
  const timeoutMs = opts.timeoutMs ?? claudeTimeoutMs();
  const started = Date.now();
  let partial = "";
  let result: Record<string, unknown> | null = null;
  let buffered = "";

  const onLine = (line: string) => {
    if (!line.trim()) return;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      return; // Not an event (a stray warning line).
    }
    if (!isRecord(event)) return;
    if (event.type === "result") {
      result = event;
      return;
    }
    const inner = event.type === "stream_event" && isRecord(event.event) ? event.event : null;
    const delta = inner?.type === "content_block_delta" && isRecord(inner.delta) ? inner.delta : null;
    if (delta?.type !== "text_delta" || typeof delta.text !== "string" || !delta.text) return;
    partial += delta.text;
    try {
      opts.onText?.(partial);
    } catch (err) {
      // It runs inside a stream event handler, where a throw would take the server down.
      console.error("claude: onText failed:", err);
    }
  };
  const onStdout = (chunk: string) => {
    buffered += chunk;
    for (let nl = buffered.indexOf("\n"); nl !== -1; nl = buffered.indexOf("\n")) {
      onLine(buffered.slice(0, nl));
      buffered = buffered.slice(nl + 1);
    }
  };

  throwIfCancelled(opts.signal);
  const exit = await exec(resolveBin(opts.bin), buildStreamArgs(opts), {
    input: opts.prompt,
    cwd: opts.cwd,
    timeoutMs,
    onStdout,
    signal: opts.signal,
  });
  throwIfAborted(exit, timeoutMs);
  onLine(buffered);

  // Re-read through a typed local: TypeScript cannot see the assignment made in the callback.
  const final = result as Record<string, unknown> | null;
  const resultText = typeof final?.result === "string" ? final.result : "";
  if (exit.code !== 0) {
    const how = exit.code === null ? `was killed by ${exit.signal}` : `exited with code ${exit.code}`;
    throw new ClaudeCliError(`claude ${how}: ${snippet(resultText || exit.stderr || exit.stdout) || "no output"}`);
  }
  if (!final) {
    throw new ClaudeCliError(`claude finished with no result: ${snippet(exit.stderr || exit.stdout) || "(empty)"}`);
  }
  if (final.is_error === true) {
    throw new ClaudeCliError(`claude reported an error: ${snippet(resultText || exit.stderr) || "no details"}`);
  }
  return { text: typeof final.result === "string" ? final.result : partial, durationMs: Date.now() - started };
}

/** Whether the CLI can be started, via `claude --version`. Never throws. */
export async function checkClaude(bin?: string): Promise<EvaluatorStatus> {
  try {
    const exit = await exec(resolveBin(bin), ["--version"], { input: "", timeoutMs: VERSION_TIMEOUT_MS });
    if (exit.aborted) return { available: false, error: "claude --version did not finish" };
    if (exit.code !== 0) {
      return { available: false, error: `claude --version failed: ${snippet(exit.stderr || exit.stdout) || "no output"}` };
    }
    return { available: true, version: exit.stdout.trim() };
  } catch (err) {
    return { available: false, error: (err as Error).message };
  }
}

// Process-wide, like the CLI groups above, so every route bundle and dev hot reload share it.
const statusCache = (g.__sdlClaudeStatus ??= createStatusCache((bin) => checkClaude(bin)));

/** `checkClaude` for the configured CLI, remembered for a minute (10 seconds while it is unavailable). */
export function cachedClaudeStatus(): Promise<EvaluatorStatus> {
  return statusCache.get(resolveBin());
}
