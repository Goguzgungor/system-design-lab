import { finishAttempt } from "@/lib/attempts/store";
import { parseBody, resolveParams, withAttemptErrors } from "@/lib/api/http";
import { finishSchema } from "@/lib/api/schemas";
import { stopCheckIn } from "@/lib/interview/runner";

type Ctx = { params: Promise<{ slug: string; attemptId: string }> };

/** Finishes the attempt; a check-in still running is stopped (the interview is over), a reply is not. */
export function POST(request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const { elapsedSeconds } = await parseBody(request, finishSchema);
    const attempt = await finishAttempt(slug, attemptId, elapsedSeconds);
    stopCheckIn(slug, attemptId);
    return Response.json(attempt);
  });
}
