import { jsonError, resolveParams, withAttemptErrors } from "@/lib/api/http";
import { EvaluationConflictError, getEvaluationState, startEvaluation } from "@/lib/evaluation/runner";

type Ctx = { params: Promise<{ slug: string; attemptId: string }> };

/** `{ summary, result? }`: the evaluation's status and, once one has succeeded, the latest result. */
export function GET(_request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    return Response.json(await getEvaluationState(slug, attemptId));
  });
}

/** Starts an evaluation in the background: 202 with the running summary; 409 if unfinished or already running. */
export function POST(_request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    try {
      return Response.json(await startEvaluation(slug, attemptId), { status: 202 });
    } catch (err) {
      if (err instanceof EvaluationConflictError) return jsonError(409, err.message);
      throw err;
    }
  });
}
