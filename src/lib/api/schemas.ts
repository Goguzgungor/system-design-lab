import { z } from "zod";
import { MAX_ELAPSED_SECONDS, NOTE_MAX_LENGTH } from "@/lib/attempts/types";
import { CANDIDATE_MESSAGE_MAX, THREADS } from "@/lib/interview/types";

export const elapsedSecondsSchema = z.number().int().min(0).max(MAX_ELAPSED_SECONDS);

const noteText = z.string().max(NOTE_MAX_LENGTH);

export const patchAttemptSchema = z.strictObject({
  notes: z
    .strictObject({
      requirements: noteText.optional(),
      estimation: noteText.optional(),
      api: noteText.optional(),
      dataModel: noteText.optional(),
      deepDives: noteText.optional(),
    })
    .optional(),
  elapsedSeconds: elapsedSecondsSchema.optional(),
  revealedClarifications: z.array(z.number().int().min(0)).optional(),
  selfCheck: z.record(z.string(), z.boolean()).optional(),
});

export const sceneSchema = z.object({
  elements: z.array(z.unknown()),
  appState: z.record(z.string(), z.unknown()),
  files: z.record(z.string(), z.unknown()),
});

/**
 * A scene save: the drawing plus, from current pages, what it is based on (see `SceneSaveBase`). Pages
 * that send no base are served as before.
 */
export const sceneSaveSchema = sceneSchema.extend({
  baseSceneSavedAt: z.iso.datetime().nullable().optional(),
  tabId: z.string().min(1).max(64).optional(),
});

export const finishSchema = z.object({ elapsedSeconds: elapsedSecondsSchema });

export const followUpAnswerSchema = z.strictObject({
  index: z.number().int().min(0),
  answer: z.string().trim().min(1).max(20_000),
});

/** The `thread` query parameter of `GET …/conversation`. */
export const threadSchema = z.enum(THREADS);

/** Body of `POST …/conversation`: what the candidate does in a thread. Clarifying questions and check-ins belong to the interview. */
export const conversationPostSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("say"), thread: threadSchema, text: z.string().trim().min(1).max(CANDIDATE_MESSAGE_MAX) }),
  z.strictObject({ action: z.literal("clarify"), thread: z.literal("interview"), index: z.number().int().min(0) }),
  z.strictObject({ action: z.literal("checkin"), thread: z.literal("interview") }),
  z.strictObject({ action: z.literal("retry"), thread: threadSchema }),
]);
export type ConversationPost = z.input<typeof conversationPostSchema>;
