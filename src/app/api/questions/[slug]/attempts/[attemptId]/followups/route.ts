import { jsonError, parseBody, resolveParams, withAttemptErrors } from "@/lib/api/http";
import { followUpAnswerSchema } from "@/lib/api/schemas";
import {
  EvaluationConflictError,
  FollowUpNotFoundError,
  getFollowUps,
  startFollowUpGrading,
} from "@/lib/evaluation/runner";

type Ctx = { params: Promise<{ slug: string; attemptId: string }> };

/** The follow-ups, each with its grade and, while one is being graded or after that failed, its `grading`. */
export function GET(_request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    return Response.json(await getFollowUps(slug, attemptId));
  });
}

/**
 * Starts grading `{ index, answer }` in the evaluation's CLI session, in the background: 202 with the
 * follow-up and its running `grading`; poll GET for the grade. 409 while that follow-up is being graded
 * already, while an evaluation runs, or without an evaluation.
 */
export function POST(request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const { index, answer } = await parseBody(request, followUpAnswerSchema);
    try {
      return Response.json(await startFollowUpGrading(slug, attemptId, index, answer), { status: 202 });
    } catch (err) {
      if (err instanceof EvaluationConflictError) return jsonError(409, err.message);
      if (err instanceof FollowUpNotFoundError) return jsonError(400, err.message);
      throw err;
    }
  });
}
