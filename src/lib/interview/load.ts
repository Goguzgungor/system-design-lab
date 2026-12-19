import "server-only";
import { CorruptFileError } from "@/lib/fs/atomic";
import { getConversationState } from "./runner";
import { CONVERSATION_UNREADABLE, type ConversationState, type Thread } from "./types";

/**
 * A thread's state for a page, with the turn running for it (after a reload mid-reply). An unreadable
 * thread doesn't keep the page from showing: a saved file that can't be read says so
 * (`CONVERSATION_UNREADABLE`, and no more messages are taken); any other failure starts it empty. Either
 * way the owner finds the reason in the server log.
 */
export async function loadConversationState(slug: string, attemptId: string, thread: Thread): Promise<ConversationState> {
  try {
    return await getConversationState(slug, attemptId, thread);
  } catch (err) {
    console.error(`attempt ${slug}/${attemptId}: could not read the ${thread}: ${(err as Error).message}`);
    return { messages: [], pending: null, error: err instanceof CorruptFileError ? CONVERSATION_UNREADABLE : null };
  }
}
