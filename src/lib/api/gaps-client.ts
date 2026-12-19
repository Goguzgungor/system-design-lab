import { ensureOk } from "./attempts-client";

/** A "?" note to put on the canvas: next to the element `anchorId`, or beside the drawing (null). */
export interface GapMarkerResponse {
  anchorId: string | null;
  question: string;
}

/**
 * Asks the interviewer for what the attempt's stored design has forgotten (save first); resolves once it
 * has answered. Errors are `ApiError`s with the server's reason: 409 while a run is in progress or once the
 * attempt is finished, 502 when the interviewer can't be reached.
 */
export async function findGapsRequest(slug: string, attemptId: string): Promise<{ markers: GapMarkerResponse[] }> {
  const res = await fetch(`/api/questions/${slug}/attempts/${attemptId}/gaps`, { method: "POST" });
  await ensureOk(res);
  return (await res.json()) as { markers: GapMarkerResponse[] };
}
