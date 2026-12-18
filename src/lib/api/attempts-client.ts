import type { Attempt, NoteSection, StoredScene } from "@/lib/attempts/types";

/** Browser-side calls to the attempt API. Errors carry the server's message and the HTTP status. */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error) return body.error;
  } catch {
    // Not JSON; fall through to the status line.
  }
  return `${res.status} ${res.statusText}`.trim();
}

/** Throws an `ApiError` with the server's message unless the response is 2xx. */
export async function ensureOk(res: Response): Promise<Response> {
  if (!res.ok) throw new ApiError(await errorMessage(res), res.status);
  return res;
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
  if (!res.ok && res.status !== 404) throw new ApiError(await errorMessage(res), res.status);
}

export async function saveSceneRequest(slug: string, attemptId: string, scene: StoredScene): Promise<void> {
  await ensureOk(
    await fetch(sceneUrl(slug, attemptId), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(scene),
    }),
  );
}

/**
 * Hands the scene to the browser to deliver even if the page is closing (a text/plain POST, which the
 * scene route accepts). False when refused, e.g. over the size limit.
 */
export function sendSceneBeacon(slug: string, attemptId: string, scene: StoredScene): boolean {
  return navigator.sendBeacon(sceneUrl(slug, attemptId), JSON.stringify(scene));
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
