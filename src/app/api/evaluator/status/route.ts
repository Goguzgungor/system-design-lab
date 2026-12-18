import { withAttemptErrors } from "@/lib/api/http";
import { cachedClaudeStatus } from "@/lib/evaluation/claude-cli";

/**
 * `{ available, version?, error? }` from `claude --version`. Pages ask each time they are shown, so the
 * answer is cached: for a minute, or 10 seconds while the CLI is unavailable.
 */
export function GET() {
  return withAttemptErrors(async () => Response.json(await cachedClaudeStatus()));
}
