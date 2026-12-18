import { jsonError, parseBody, resolveParams, withAttemptErrors } from "@/lib/api/http";
import { followUpAnswerSchema } from "@/lib/api/schemas";
import { ClaudeCliError } from "@/lib/evaluation/claude-cli";
import {
  EvaluationConflictError,
  FollowUpNotFoundError,
  answerFollowUp,
  getFollowUps,
} from "@/lib/evaluation/runner";

type Ctx = { params: Promise<{ slug: string; attemptId: string }> };

export function GET(_request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    return Response.json(await getFollowUps(slug, attemptId));
  });
}

/** Grades `{ index, answer }` in the evaluation's CLI session and returns the graded follow-up. */
export function POST(request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const { index, answer } = await parseBody(request, followUpAnswerSchema);
    try {
      return Response.json(await answerFollowUp(slug, attemptId, index, answer));
    } catch (err) {
      if (err instanceof EvaluationConflictError) return jsonError(409, err.message);
      if (err instanceof FollowUpNotFoundError) return jsonError(400, err.message);
      if (err instanceof ClaudeCliError) return jsonError(502, err.message);
      throw err;
    }
  });
}
