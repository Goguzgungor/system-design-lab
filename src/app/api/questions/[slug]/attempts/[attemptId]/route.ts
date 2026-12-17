import { AttemptNotFoundError, deleteAttempt, getAttempt, updateAttempt } from "@/lib/attempts/store";
import { patchAttemptSchema } from "@/lib/api/schemas";
import { parseBody, resolveParams, withAttemptErrors } from "@/lib/api/http";

type Ctx = { params: Promise<{ slug: string; attemptId: string }> };

export function GET(_request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const attempt = await getAttempt(slug, attemptId);
    if (!attempt) throw new AttemptNotFoundError(slug, attemptId);
    return Response.json(attempt);
  });
}

export function PATCH(request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const body = await parseBody(request, patchAttemptSchema);
    const { notes, ...rest } = body;
    const current = await getAttempt(slug, attemptId);
    if (!current) throw new AttemptNotFoundError(slug, attemptId);
    const patch = { ...rest, ...(notes ? { notes: { ...current.notes, ...notes } } : {}) };
    return Response.json(await updateAttempt(slug, attemptId, patch));
  });
}

export function DELETE(_request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    await deleteAttempt(slug, attemptId);
    return new Response(null, { status: 204 });
  });
}
