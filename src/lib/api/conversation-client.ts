import { CONVERSATION_BUSY, type ConversationState, type Thread } from "@/lib/interview/types";
import { ApiError, ensureOk } from "./attempts-client";
import type { ConversationPost } from "./schemas";

/** Browser-side calls to the conversation API. Errors are `ApiError`s, with the HTTP status and the server's `code`. */

const conversationUrl = (slug: string, attemptId: string) => `/api/questions/${slug}/attempts/${attemptId}/conversation`;

export async function getConversationRequest(
  slug: string,
  attemptId: string,
  thread: Thread,
  signal?: AbortSignal,
): Promise<ConversationState> {
  const res = await fetch(`${conversationUrl(slug, attemptId)}?thread=${thread}`, { cache: "no-store", signal });
  await ensureOk(res);
  return (await res.json()) as ConversationState;
}

/**
 * Says something, picks a clarifying question, asks for a check-in or retries; resolves with the thread's
 * state (poll `getConversationRequest` while `pending`). A 409 means the thread takes no turn now: see
 * `isConversationBusy` for the interviewer still answering.
 */
export async function postConversationRequest(
  slug: string,
  attemptId: string,
  body: ConversationPost,
): Promise<ConversationState> {
  const res = await fetch(conversationUrl(slug, attemptId), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  await ensureOk(res);
  return (await res.json()) as ConversationState;
}

/** The 409 for a turn started while another is running (another tab, a double send). */
export function isConversationBusy(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.code === CONVERSATION_BUSY;
}
