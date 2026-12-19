import "server-only";
import { AttemptNotFoundError, getAttempt, threadFile, withAttemptLock } from "@/lib/attempts/store";
import { CorruptFileError, readJson, writeFileAtomic } from "@/lib/fs/atomic";
import { threadFileSchema } from "./schema";
import type { ChatMessage, Thread } from "./types";

/** The thread's messages, oldest first; none when it has no file. Throws CorruptFileError when the file isn't a thread. */
export async function getConversation(slug: string, id: string, thread: Thread): Promise<ChatMessage[]> {
  const file = threadFile(slug, id, thread);
  const raw = await readJson<unknown>(file);
  if (raw === null) return [];
  const parsed = threadFileSchema.safeParse(raw);
  if (!parsed.success) throw new CorruptFileError(file, parsed.error);
  return parsed.data.messages;
}

/**
 * Adds `messages` to the end of the thread and returns all of its messages. Runs under the attempt's
 * lock, so concurrent appends land one after the other, and never recreates a deleted attempt.
 *
 * With `ifOpen`, only while the attempt is open: once it is finished nothing is added (checked under the
 * same lock as finishing), and the thread's messages come back as they are.
 */
export async function appendMessages(
  slug: string,
  id: string,
  thread: Thread,
  messages: ChatMessage[],
  { ifOpen = false }: { ifOpen?: boolean } = {},
): Promise<ChatMessage[]> {
  return withAttemptLock(slug, id, async () => {
    const attempt = await getAttempt(slug, id);
    if (!attempt) throw new AttemptNotFoundError(slug, id);
    if (ifOpen && attempt.status === "finished") return getConversation(slug, id, thread);
    const next = [...(await getConversation(slug, id, thread)), ...messages];
    await writeFileAtomic(threadFile(slug, id, thread), JSON.stringify({ messages: next }, null, 2));
    return next;
  });
}
