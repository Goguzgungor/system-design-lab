import { z } from "zod";
import { createAttempt, listAttempts } from "@/lib/attempts/store";
import { parseBody, resolveParams, withAttemptErrors } from "@/lib/api/http";

type Ctx = { params: Promise<{ slug: string }> };

const createSchema = z.object({ fromAttemptId: z.string().optional() });

export function GET(_request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug } = await resolveParams(params);
    return Response.json(await listAttempts(slug));
  });
}

export function POST(request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug } = await resolveParams(params);
    const { fromAttemptId } = await parseBody(request, createSchema);
    return Response.json(await createAttempt(slug, { fromAttemptId }), { status: 201 });
  });
}
