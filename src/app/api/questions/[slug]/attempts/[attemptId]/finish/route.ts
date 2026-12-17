import { finishAttempt } from "@/lib/attempts/store";
import { parseBody, resolveParams, withAttemptErrors } from "@/lib/api/http";
import { finishSchema } from "@/lib/api/schemas";

type Ctx = { params: Promise<{ slug: string; attemptId: string }> };

export function POST(request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const { elapsedSeconds } = await parseBody(request, finishSchema);
    return Response.json(await finishAttempt(slug, attemptId, elapsedSeconds));
  });
}
