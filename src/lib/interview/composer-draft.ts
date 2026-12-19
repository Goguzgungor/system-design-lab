import { readFollowUpDraft, writeFollowUpDraft } from "@/lib/review/follow-up-draft";
import type { Thread } from "./types";

/**
 * A message to the interviewer being typed, kept in the tab's sessionStorage so a reload doesn't lose it,
 * per attempt and thread. Stored like a follow-up answer's draft (best effort; blank text forgets it).
 */
export function composerDraftKey(slug: string, attemptId: string, thread: Thread): string {
  return `sdl:composer-draft:${slug}/${attemptId}/${thread}`;
}

export const readComposerDraft = readFollowUpDraft;
export const writeComposerDraft = writeFollowUpDraft;
