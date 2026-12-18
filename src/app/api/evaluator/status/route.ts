import { withAttemptErrors } from "@/lib/api/http";
import { checkClaude } from "@/lib/evaluation/claude-cli";

/** `{ available, version?, error? }` from `claude --version`, checked on every request. */
export function GET() {
  return withAttemptErrors(async () => Response.json(await checkClaude()));
}
