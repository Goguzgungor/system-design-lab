import { z } from "zod";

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
