import { jsonError, resolveParams, withAttemptErrors } from "@/lib/api/http";
import { ClaudeCliError } from "@/lib/evaluation/claude-cli";
import { GapsConflictError, findGaps } from "@/lib/interview/gaps";

type Ctx = { params: Promise<{ slug: string; attemptId: string }> };

/**
 * Find gaps: the interviewer reads the stored drawing, notes and interview (save first) and answers, once
 * it is done (usually within 30 s), with `{ markers: [{ anchorId, question }] }` to put on the canvas as
 * "?" notes. 409 while a run for the attempt is in progress or once it is finished (`code` says which);
 * 502 with the reason when the interviewer can't be reached.
 */
export function POST(_request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    try {
      return Response.json(await findGaps(slug, attemptId));
    } catch (err) {
      if (err instanceof GapsConflictError) return jsonError(409, err.message, err.code);
      if (err instanceof ClaudeCliError) return jsonError(502, err.message);
      throw err;
    }
  });
}
