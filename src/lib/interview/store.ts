import "server-only";
import path from "node:path";
import { AttemptNotFoundError, attemptDir, getAttempt, threadFile, withAttemptLock } from "@/lib/attempts/store";
import { CorruptFileError, readJson, writeFileAtomic } from "@/lib/fs/atomic";
import { seenWorkFileSchema, threadFileSchema } from "./schema";
import type { ChatMessage, Thread } from "./types";
import type { WorkSnapshot } from "./work-changes";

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

/** The work as the interviewer read it for one of its interview messages (`messageId`). */
export interface SeenWork {
  messageId: string;
  work: WorkSnapshot;
}

/** `interview-seen.json` in the attempt's folder: optional, and only ever a hint (see `getSeenWork`). */
const seenWorkFile = (slug: string, id: string) => path.join(attemptDir(slug, id), "interview-seen.json");

/**
 * The work as the interviewer read it for the last interview message it was kept for (see
 * `saveSeenWork`). Null when there is none, or when the file can't be read: it only tells a check-in
 * what changed since, so a lost one just means not knowing.
 */
export async function getSeenWork(slug: string, id: string): Promise<SeenWork | null> {
  try {
    const parsed = seenWorkFileSchema.safeParse(await readJson<unknown>(seenWorkFile(slug, id)));
    return parsed.success ? parsed.data : null;
  } catch (err) {
    if (err instanceof CorruptFileError) return null;
    throw err;
  }
}

/**
 * Keeps `seen` as the work the interviewer read for its latest interview message, in place of the one
 * before. Under the attempt's lock; never recreates a deleted attempt.
 */
export async function saveSeenWork(slug: string, id: string, seen: SeenWork): Promise<void> {
  await withAttemptLock(slug, id, async () => {
    if (!(await getAttempt(slug, id))) return;
    await writeFileAtomic(seenWorkFile(slug, id), JSON.stringify(seen, null, 2));
  });
}
