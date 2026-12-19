import { z } from "zod";
import { NOTE_SECTIONS } from "@/lib/attempts/types";

/** A stored `ChatMessage` (see types.ts). */
export const chatMessageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(["candidate", "interviewer"]),
  text: z.string(),
  at: z.string(),
  kind: z.enum(["checkin", "clarification"]).optional(),
  clarification: z.number().int().min(0).optional(),
});

/** Shape of `interview.json` and `debrief.json`, checked on read. */
export const threadFileSchema = z.object({ messages: z.array(chatMessageSchema) });

/** Shape of `interview-seen.json`: the work as the interviewer read it for its last message (see store.ts). */
export const seenWorkFileSchema = z.object({
  messageId: z.string().min(1),
  work: z.object({ notes: z.record(z.enum(NOTE_SECTIONS), z.string()), diagram: z.string() }),
});
