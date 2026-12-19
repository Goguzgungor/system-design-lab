import "server-only";
import path from "node:path";
import { z } from "zod";
import { AttemptNotFoundError, attemptDir, getAttempt, withAttemptLock } from "@/lib/attempts/store";
import { CorruptFileError, readJson, writeFileAtomic } from "@/lib/fs/atomic";
import type { ChatMessage, Thread } from "./types";

const chatMessageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(["candidate", "interviewer"]),
  text: z.string(),
  at: z.string(),
  kind: z.enum(["checkin", "clarification"]).optional(),
  clarification: z.number().int().min(0).optional(),
});
const threadFileSchema = z.object({ messages: z.array(chatMessageSchema) });

/** `interview.json` or `debrief.json` in the attempt's folder; both are optional. */
const threadFile = (slug: string, id: string, thread: Thread) => path.join(attemptDir(slug, id), `${thread}.json`);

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
