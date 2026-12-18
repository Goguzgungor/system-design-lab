import { SCENE_CHANGED, type Attempt, type NoteSection, type SceneSaveBase, type StoredScene } from "@/lib/attempts/types";

/**
 * Browser-side calls to the attempt API. Errors carry the server's message, the HTTP status, and the
 * server's error `code` when it sends one.
 */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function apiError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: unknown; code?: unknown };
    if (typeof body.error === "string" && body.error) {
      return new ApiError(body.error, res.status, typeof body.code === "string" ? body.code : undefined);
    }
  } catch {
    // Not JSON; fall through to the status line.
  }
  return new ApiError(`${res.status} ${res.statusText}`.trim(), res.status);
}

/** Throws an `ApiError` with the server's message unless the response is 2xx. */
export async function ensureOk(res: Response): Promise<Response> {
  if (!res.ok) throw await apiError(res);
  return res;
}

/** The 409 a scene save gets when another tab saved a newer drawing (see `saveScene` on the server). */
export function isSceneChanged(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.message === SCENE_CHANGED;
}

const attemptUrl = (slug: string, attemptId: string) => `/api/questions/${slug}/attempts/${attemptId}`;
const sceneUrl = (slug: string, attemptId: string) => `${attemptUrl(slug, attemptId)}/scene`;

/** Browsers cap the body of requests that outlive the page (sendBeacon, keepalive) at 64 KiB in total. */
const UNLOAD_BODY_LIMIT = 60_000;

export interface AttemptPatch {
  notes?: Partial<Record<NoteSection, string>>;
  elapsedSeconds?: number;
  revealedClarifications?: number[];
  selfCheck?: Record<string, boolean>;
}

export async function createAttemptRequest(slug: string, fromAttemptId?: string): Promise<Attempt> {
  const res = await fetch(`/api/questions/${slug}/attempts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(fromAttemptId ? { fromAttemptId } : {}),
  });
  await ensureOk(res);
  return (await res.json()) as Attempt;
}

/** An attempt that is already gone (deleted in another tab, say) counts as deleted. */
export async function deleteAttemptRequest(slug: string, attemptId: string): Promise<void> {
  const res = await fetch(attemptUrl(slug, attemptId), { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw await apiError(res);
}

export async function getAttemptRequest(slug: string, attemptId: string): Promise<Attempt> {
  const res = await fetch(attemptUrl(slug, attemptId), { cache: "no-store" });
  await ensureOk(res);
  return (await res.json()) as Attempt;
}

const sceneBody = (scene: StoredScene, base: SceneSaveBase) => JSON.stringify({ ...scene, ...base });

/**
 * Stores the drawing; resolves to its new `sceneSavedAt`. Rejects with a 409 "scene-changed" (see
 * `isSceneChanged`) when another tab saved a newer drawing than `base`.
 */
export async function saveSceneRequest(
  slug: string,
  attemptId: string,
  scene: StoredScene,
  base: SceneSaveBase,
): Promise<string> {
  const res = await fetch(sceneUrl(slug, attemptId), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: sceneBody(scene, base),
  });
  await ensureOk(res);
  return ((await res.json()) as { sceneSavedAt: string }).sceneSavedAt;
}

/**
 * Hands the scene to the browser to deliver even if the page is closing (a text/plain POST, which the
 * scene route accepts). False when refused, e.g. over the size limit.
 */
export function sendSceneBeacon(slug: string, attemptId: string, scene: StoredScene, base: SceneSaveBase): boolean {
  return navigator.sendBeacon(sceneUrl(slug, attemptId), sceneBody(scene, base));
}

export async function patchAttemptRequest(slug: string, attemptId: string, patch: AttemptPatch): Promise<Attempt> {
  const res = await fetch(attemptUrl(slug, attemptId), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  await ensureOk(res);
  return (await res.json()) as Attempt;
}

/**
 * PATCH that survives the page closing (sendBeacon can only POST). False when the body is too large to
 * outlive the page; the caller then saves normally.
 */
export function patchAttemptKeepalive(slug: string, attemptId: string, patch: AttemptPatch): boolean {
  const body = JSON.stringify(patch);
  if (new Blob([body]).size > UNLOAD_BODY_LIMIT) return false;
  fetch(attemptUrl(slug, attemptId), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {
    // The page is going away; nothing left to report to.
  });
  return true;
}

export async function finishAttemptRequest(slug: string, attemptId: string, elapsedSeconds: number): Promise<Attempt> {
  const res = await fetch(`${attemptUrl(slug, attemptId)}/finish`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ elapsedSeconds }),
  });
  await ensureOk(res);
  return (await res.json()) as Attempt;
}
