#!/usr/bin/env node
// Test double for the interviewer's CLI calls. Reads the prompt from stdin, then:
//   --output-format stream-json  prints a `system` init line, one `stream_event` text_delta line per
//                                chunk of the reply (with small delays), then the `result` line;
//   --json-schema                prints one JSON result whose structured_output is a check-in answer.
// Environment:
//   FAKE_REPLY       the reply text (default: a short interviewer reply)
//   FAKE_DELTA_MS    delay between text deltas (default 40)
//   FAKE_CHECKIN     "pass" → { interject: false, message: "" }; default → interjects with a question
//   FAKE_STRUCTURED  JSON printed as the structured_output of a --json-schema call instead (e.g. gap markers)
//   FAKE_FAIL=1      exits 1 with an error result, like a logged-out CLI
//   FAKE_NO_RESULT=1 streams the deltas but never prints a result line
//   FAKE_SPLIT_UTF8=1 writes every line in two pieces, split inside a multi-byte character when it has one
//   FAKE_SLOW_MS     waits this long before the result
//   FAKE_NO_SESSION=1 leaves session_id out of the check-in result
//   FAKE_RECORD      writes { args, stdin, cwd } of the call to this file
//   FAKE_KILLED      on SIGTERM, appends "reply" or "checkin" (which call was stopped) to this file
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const streaming = flag("--output-format") === "stream-json";
process.on("SIGTERM", () => {
  if (process.env.FAKE_KILLED) fs.appendFileSync(process.env.FAKE_KILLED, `${streaming ? "reply" : "checkin"}\n`);
  process.exit(143);
});

let stdin = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) stdin += chunk;
if (process.env.FAKE_RECORD) {
  fs.writeFileSync(process.env.FAKE_RECORD, JSON.stringify({ args, stdin, cwd: process.cwd() }));
}

/** Writes one line; with FAKE_SPLIT_UTF8, in two pieces with a pause, cut inside a multi-byte character. */
async function line(obj) {
  const bytes = Buffer.from(JSON.stringify(obj) + "\n", "utf8");
  if (process.env.FAKE_SPLIT_UTF8 !== "1") {
    process.stdout.write(bytes);
    return;
  }
  // A continuation byte (10xxxxxx) is inside a character; cut before it, else in the middle.
  let cut = bytes.findIndex((b) => (b & 0xc0) === 0x80);
  if (cut <= 0) cut = Math.floor(bytes.length / 2);
  process.stdout.write(bytes.subarray(0, cut));
  await sleep(15);
  process.stdout.write(bytes.subarray(cut));
}

const slow = Number(process.env.FAKE_SLOW_MS ?? 0);
const fail = process.env.FAKE_FAIL === "1";
const base = { type: "result", subtype: "success", duration_ms: 5, session_id: "s" };

if (streaming) {
  await line({ type: "system", subtype: "init", session_id: "s", model: flag("--model") });
  if (fail) {
    await line({ ...base, subtype: "error", is_error: true, result: "Invalid API key · Please run /login" });
    process.exit(1);
  }
  await line({ type: "stream_event", event: { type: "message_start", message: { id: "m" } } });
  const reply = process.env.FAKE_REPLY ?? "Good question. Let's say 10 million daily users. What does that mean for storage?";
  const words = reply.split(/(?<= )/);
  const per = Math.ceil(words.length / 4);
  const delta = Number(process.env.FAKE_DELTA_MS ?? 40);
  for (let i = 0; i < words.length; i += per) {
    const text = words.slice(i, i + per).join("");
    await line({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
    await sleep(delta);
  }
  await line({ type: "assistant", message: { content: [{ type: "text", text: reply }] } });
  if (slow > 0) await sleep(slow);
  if (process.env.FAKE_NO_RESULT !== "1") await line({ ...base, is_error: false, result: reply });
} else {
  if (slow > 0) await sleep(slow);
  if (fail) {
    process.stdout.write(JSON.stringify({ ...base, is_error: true, result: "Invalid API key · Please run /login" }));
    process.exit(1);
  }
  const structured = process.env.FAKE_STRUCTURED
    ? JSON.parse(process.env.FAKE_STRUCTURED)
    : process.env.FAKE_CHECKIN === "pass"
      ? { interject: false, message: "" }
      : { interject: true, message: "What are the functional requirements?" };
  const { session_id, ...noSession } = base;
  const result = process.env.FAKE_NO_SESSION === "1" ? noSession : { ...base, session_id };
  process.stdout.write(JSON.stringify({ ...result, is_error: false, result: "", structured_output: structured }));
}
