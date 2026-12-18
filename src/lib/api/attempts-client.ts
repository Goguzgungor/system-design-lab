import type { Attempt } from "@/lib/attempts/types";

/** Browser-side calls to the attempt API. Errors carry the server's message. */

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error) return body.error;
  } catch {
    // Not JSON; fall through to the status line.
  }
  return `${res.status} ${res.statusText}`.trim();
}

export async function createAttemptRequest(slug: string, fromAttemptId?: string): Promise<Attempt> {
  const res = await fetch(`/api/questions/${slug}/attempts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(fromAttemptId ? { fromAttemptId } : {}),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as Attempt;
}

/** An attempt that is already gone (deleted in another tab, say) counts as deleted. */
export async function deleteAttemptRequest(slug: string, attemptId: string): Promise<void> {
  const res = await fetch(`/api/questions/${slug}/attempts/${attemptId}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(await errorMessage(res));
}
