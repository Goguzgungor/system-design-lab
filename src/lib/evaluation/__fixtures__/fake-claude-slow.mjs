#!/usr/bin/env node
// Test double for a CLI that hangs: answers only after FAKE_CLAUDE_SLEEP_MS (default 60 s).
setTimeout(
  () => {
    process.stdout.write(JSON.stringify({ type: "result", is_error: false, session_id: "slow", structured_output: {} }));
  },
  Number(process.env.FAKE_CLAUDE_SLEEP_MS ?? 60_000),
);
