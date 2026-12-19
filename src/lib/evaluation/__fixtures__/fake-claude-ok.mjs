#!/usr/bin/env node
// Test double for `claude -p --output-format json --json-schema <schema> ...`: reads the prompt from
// stdin and prints one JSON result object, like the real CLI.
//   FAKE_CLAUDE_MODE      "ok" (default)
//                         | "error"          is_error + stderr noise + exit 1, like a logged-out CLI
//                         | "no-structured"  a result without structured_output
//                         | "invalid"        structured output that breaks the schema
//                         | "extra"          a valid evaluation plus score/model/sessionId keys
//                         | "flood"          6 MB of output
//   FAKE_CLAUDE_DELAY_MS  wait this long before answering
//   FAKE_CLAUDE_LOG       append { args, cwd, prompt } as one JSON line per call
//   FAKE_CLAUDE_GAP_EVIDENCE  the evaluation's first gap quotes this instead of the notes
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
  const keyPointIds = schema.properties.keyPoints.items.properties.id.enum;
  const statuses = ["covered", "partial", "missing"];
  return {
    summary: "A reasonable design with gaps in reliability.",
    verdict: "hire",
    // The first dimension's shortcomings rest on a key point id, a gap title (in other case) and, last,
    // on nothing the evaluation has (a beyond-the-bar title).
    dimensions: schema.properties.dimensions.items.properties.id.enum.map((id, i) => ({
      id,
      shortcomings:
        i === 0
          ? [
              { what: "No read replicas", basis: keyPointIds[1] },
              { what: "Single database", basis: "no replication" },
              { what: "No shard sizing", basis: "Shard sizing" },
            ]
          : [],
      score: (i % 4) + 1,
      justification: `Justification for ${id}.`,
    })),
    // Covered points quote "Redis" (word for word in a diagram with a Redis node), partial ones paraphrase.
    // Asked whether each came after the interviewer's prompt (only with an interview): the first did.
    keyPoints: keyPointIds.map((id, i) => ({
      id,
      evidence: { covered: "Redis", partial: `Notes on ${id}`, missing: "" }[statuses[i % 3]],
      status: statuses[i % 3],
      ...(schema.properties.keyPoints.items.properties.prompted && { prompted: i === 0 }),
      reason: `Reason for ${id}.`,
    })),
    strengths: ["Clear separation of the read and write paths."],
    gaps: [
      {
        keyPoint: keyPointIds[1],
        title: "No replication",
        evidence: process.env.FAKE_CLAUDE_GAP_EVIDENCE ?? "shorten urls and redirect",
        detail: "The database is a single point of failure.",
        severity: "major",
      },
    ],
    beyondTheBar: [{ title: "Shard sizing", detail: "Reference-only arithmetic." }],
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
  if (schema.properties?.dimensions) {
    const result = evaluation();
    return mode === "extra" ? { ...result, score: 999, model: "evil", sessionId: "forged" } : result;
  }
  if (schema.properties?.idealAnswer) {
    return { score: 3, feedback: `Graded: ${prompt.slice(0, 60)}`, idealAnswer: "Shard the hot key and cache it." };
  }
  return { prompt, args };
}

const base = { type: "result", subtype: "success", duration_ms: 5, session_id: sessionId };
if (mode === "error") {
  process.stderr.write("Warning: something noisy happened while starting up\n");
  process.stdout.write(JSON.stringify({ ...base, is_error: true, result: "Invalid API key · Please run /login" }));
  process.exitCode = 1;
} else if (mode === "no-structured") {
  process.stdout.write(JSON.stringify({ ...base, is_error: false, result: "I cannot answer in that format." }));
} else if (mode === "flood") {
  process.stdout.write("x".repeat(6 * 1024 * 1024));
} else {
  process.stdout.write(JSON.stringify({ ...base, is_error: false, result: prompt, structured_output: structuredOutput() }));
}
