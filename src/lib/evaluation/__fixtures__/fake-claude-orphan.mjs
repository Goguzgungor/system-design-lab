#!/usr/bin/env node
// Test double for a CLI that starts a long-lived grandchild which inherits its stdio (so it holds the
// output pipes open) and ignores SIGTERM. The grandchild's pid is written to FAKE_CLAUDE_PIDFILE.
//   FAKE_CLAUDE_ORPHAN_EXIT=1  print a valid result and exit at once, leaving the grandchild behind;
//                              otherwise hang until killed.
import { spawn } from "node:child_process";
import fs from "node:fs";

const grandchild = spawn(
  process.execPath,
  ["-e", 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);'],
  { stdio: "inherit" },
);
fs.writeFileSync(process.env.FAKE_CLAUDE_PIDFILE, String(grandchild.pid));
grandchild.unref();

if (process.env.FAKE_CLAUDE_ORPHAN_EXIT === "1") {
  process.stdout.write(JSON.stringify({ type: "result", is_error: false, session_id: "orphan", structured_output: { ok: true } }));
} else {
  setInterval(() => {}, 1000);
}
