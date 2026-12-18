#!/usr/bin/env node
// Test double for `claude -p --output-format json --json-schema <schema> ...`: reads the prompt from
// stdin and prints one JSON result object, like the real CLI.
//   FAKE_CLAUDE_MODE      "ok" (default) | "error" (is_error + exit 1, like a logged-out CLI)
//                         | "no-structured" | "invalid" (structured output that breaks the schema)
//   FAKE_CLAUDE_DELAY_MS  wait this long before answering
//   FAKE_CLAUDE_LOG       append { args, cwd, prompt } as one JSON line per call
import fs from "node:fs";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("9.9.9 (Fake Claude)\n");
  process.exit(0);
}

const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

let prompt = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) prompt += chunk;

if (process.env.FAKE_CLAUDE_LOG) {
  fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, cwd: process.cwd(), prompt }) + "\n");
}
const delay = Number(process.env.FAKE_CLAUDE_DELAY_MS ?? 0);
if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));

const schema = JSON.parse(flag("--json-schema") ?? "{}");
const sessionId = flag("--resume") ?? "fake-session-1";
const mode = process.env.FAKE_CLAUDE_MODE ?? "ok";

function evaluation() {
  // Key points are listed in the prompt as "- `id` (weight N) ...".
  const keyPointIds = [...prompt.matchAll(/^- `([a-z0-9-]+)` \(weight \d\)/gm)].map((m) => m[1]);
  const statuses = ["covered", "partial", "missing"];
  return {
    summary: "A reasonable design with gaps in reliability.",
    verdict: "hire",
    dimensions: schema.properties.dimensions.items.properties.id.enum.map((id, i) => ({
      id,
      score: (i % 4) + 1,
      justification: `Justification for ${id}.`,
    })),
    keyPoints: keyPointIds.map((id, i) => ({ id, status: statuses[i % 3], reason: `Reason for ${id}.` })),
    strengths: ["Clear separation of the read and write paths."],
    gaps: [{ title: "No replication", detail: "The database is a single point of failure.", severity: "major" }],
    validAlternatives: [{ title: "Hash-based codes", detail: "Valid instead of a counter." }],
    followUpQuestions: [
      "How would you handle a hot key?",
      "What happens when the cache fails?",
      "How do you expire links?",
    ],
  };
}

function structuredOutput() {
  if (mode === "invalid") return { summary: "Missing every other field." };
  if (schema.properties?.dimensions) return evaluation();
  if (schema.properties?.idealAnswer) {
    return { score: 3, feedback: `Graded: ${prompt.slice(0, 60)}`, idealAnswer: "Shard the hot key and cache it." };
  }
  return { prompt, args };
}

const base = { type: "result", subtype: "success", duration_ms: 5, session_id: sessionId };
if (mode === "error") {
  process.stdout.write(JSON.stringify({ ...base, is_error: true, result: "Invalid API key · Please run /login" }));
  process.exit(1);
}
if (mode === "no-structured") {
  process.stdout.write(JSON.stringify({ ...base, is_error: false, result: "I cannot answer in that format." }));
  process.exit(0);
}
process.stdout.write(JSON.stringify({ ...base, is_error: false, result: prompt, structured_output: structuredOutput() }));
