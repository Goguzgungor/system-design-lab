import { AttemptNotFoundError, getScene, saveScene } from "@/lib/attempts/store";
import { parseBody, resolveParams, withAttemptErrors } from "@/lib/api/http";
import { sceneSchema } from "@/lib/api/schemas";
import type { StoredScene } from "@/lib/attempts/types";

type Ctx = { params: Promise<{ slug: string; attemptId: string }> };

export function GET(_request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const scene = await getScene(slug, attemptId);
    if (!scene) throw new AttemptNotFoundError(slug, attemptId);
    return Response.json(scene);
  });
}

function save(request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const scene = (await parseBody(request, sceneSchema)) as StoredScene;
    await saveScene(slug, attemptId, scene);
    return new Response(null, { status: 204 });
  });
}

export const PUT = save;
/** navigator.sendBeacon can only POST. */
export const POST = save;
