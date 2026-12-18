import { z } from "zod";

export const elapsedSecondsSchema = z.number().int().min(0).max(86_400);

const noteText = z.string().max(20_000);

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

export const finishSchema = z.object({ elapsedSeconds: elapsedSecondsSchema });

export const followUpAnswerSchema = z.strictObject({
  index: z.number().int().min(0),
  answer: z.string().trim().min(1).max(20_000),
});
