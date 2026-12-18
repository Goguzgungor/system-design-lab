import { AttemptNotFoundError, getScene, saveScene } from "@/lib/attempts/store";
import { parseBody, resolveParams, withAttemptErrors } from "@/lib/api/http";
import { sceneSaveSchema } from "@/lib/api/schemas";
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

/**
 * Stores `{ elements, appState, files, baseSceneSavedAt?, tabId? }` and answers `{ sceneSavedAt }`; 409
 * `{ error: "scene-changed" }` when another tab saved a newer drawing than the base (see `saveScene`).
 */
function save(request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const { baseSceneSavedAt, tabId, ...scene } = await parseBody(request, sceneSaveSchema);
    const base = baseSceneSavedAt !== undefined && tabId !== undefined ? { baseSceneSavedAt, tabId } : undefined;
    const sceneSavedAt = await saveScene(slug, attemptId, scene as StoredScene, base);
    return Response.json({ sceneSavedAt });
  });
}

export const PUT = save;
/** navigator.sendBeacon can only POST. */
export const POST = save;
