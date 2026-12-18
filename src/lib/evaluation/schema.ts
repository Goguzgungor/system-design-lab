import { z } from "zod";
import {
  DIMENSIONS,
  GAP_SEVERITIES,
  KEY_POINT_STATUSES,
  VERDICTS,
  type EvaluationOutput,
} from "./types";

const DIMENSION_IDS = DIMENSIONS.map((d) => d.id);

const text = (description: string) => ({ type: "string", minLength: 1, description }) as const;
const rubricScore = (description: string) => ({ type: "integer", minimum: 1, maximum: 4, description }) as const;

function object<P extends Record<string, object>>(properties: P) {
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties } as const;
}

/** Written before the judgement it supports; empty is how the model says it found nothing. */
const evidence = (about: string) =>
  ({
    type: "string",
    description:
      `The candidate's own words or diagram element ${about}, quoted verbatim and short (a phrase or a line). ` +
      "An empty string only after searching every notes section and the whole diagram and finding nothing.",
  }) as const;

/**
 * JSON Schema passed to `claude --json-schema` for an evaluation of one question (fields computed in
 * code are left out). Key point ids are limited to the question's, one entry per key point.
 *
 * The model fills the fields in this order: evidence before each judgement, the verdict and the summary
 * last, so they rest on what was found rather than the other way round.
 */
export function evaluationJsonSchemaFor(keyPointIds: readonly string[]) {
  return object({
    keyPoints: {
      type: "array",
      minItems: keyPointIds.length,
      maxItems: keyPointIds.length,
      description: "Exactly one entry per key point of the reference, each id once.",
      items: object({
        id: { type: "string", enum: keyPointIds, description: "A key point id from the reference solution." },
        evidence: evidence("that bear on this key point"),
        status: { type: "string", enum: KEY_POINT_STATUSES },
        reason: text("Why this status, consistent with the evidence: what the candidate gave and what is missing."),
      }),
    },
    dimensions: {
      type: "array",
      minItems: 7,
      maxItems: 7,
      description: "Exactly one entry per rubric dimension, each id once.",
      items: object({
        id: { type: "string", enum: DIMENSION_IDS },
        score: rubricScore("1 = missing, 2 = weak, 3 = solid, 4 = excellent."),
        justification: text("One paragraph citing the candidate's specific components, connections or notes."),
      }),
    },
    strengths: {
      type: "array",
      minItems: 1,
      maxItems: 5,
      items: text("A specific strength, pointing at the part of the design that shows it."),
    },
    gaps: {
      type: "array",
      description:
        "What this interview expects at this level that is missing or wrong, most important first. Not reference-only depth: that goes in beyondTheBar.",
      items: object({
        title: text("Short name of the gap."),
        evidence: evidence("that this gap is about"),
        detail: text("What is missing or wrong and why it matters at scale, consistent with the evidence."),
        severity: { type: "string", enum: GAP_SEVERITIES },
      }),
    },
    beyondTheBar: {
      type: "array",
      description:
        "Depth from the reference that a strong candidate would not be expected to give in this interview's time at this level, and that this candidate did not give. Worth learning; it never lowers a score or the verdict. Empty when there is none.",
      items: object({
        title: text("The reference detail."),
        detail: text("What it adds, and why it is beyond what this interview expects."),
      }),
    },
    validAlternatives: {
      type: "array",
      description: "Choices that differ from the reference but are sound. Empty when there are none.",
      items: object({
        title: text("The alternative the candidate used."),
        detail: text("Why it is valid here and what it trades off against the reference approach."),
      }),
    },
    followUpQuestions: {
      type: "array",
      minItems: 3,
      maxItems: 5,
      items: text("A follow-up question you would ask next, probing the weakest or most interesting part of this design."),
    },
    verdict: {
      type: "string",
      enum: VERDICTS,
      description:
        "Hiring signal for a candidate at the level this question's difficulty targets, judged against what this interview expects.",
    },
    summary: text("2-4 sentences: the overall assessment, as you would tell the hiring committee."),
  });
}

/** JSON Schema passed to `claude --json-schema` when grading an answer to a follow-up question. */
export const followUpGradeJsonSchema = object({
  score: rubricScore("1 = missing or wrong, 2 = weak, 3 = solid, 4 = excellent."),
  feedback: text("Direct feedback on the answer: what was right, what was missing or wrong."),
  idealAnswer: text("A concise answer a strong candidate would give."),
});

const nonEmpty = z.string().min(1);
const scoreSchema = z.literal([1, 2, 3, 4]);

/** Code spans, inline or fenced (an unclosed fence runs to the end): their text is never changed. */
const CODE_SPANS = /(```[\s\S]*?(?:```|$)|`[^`]*`)/;
/** A literal `\n` that is not part of `\r\n` (a protocol's line ending) or of an escaped `\\n`. */
const ESCAPED_NEWLINE = /(?<!\\r|\\)\\n/g;
/** A literal `\n` that starts a paragraph, list item, heading or quote: escaped Markdown. */
const ESCAPED_MARKDOWN_BREAK = /(?<!\\r|\\)\\n(?:\\n|[-*+] |\d+[.)] |#{1,6} |> )/;

/**
 * The model sometimes escapes line breaks twice, so its Markdown arrives as one line with literal
 * `\n` in it. Only text with no real line break is fixed (a `\n` beside real ones is meant), only
 * when it reads as escaped Markdown (a paragraph or list break, or two or more `\n`), and never
 * inside code spans or in a `\r\n`: "lines end in `\n`" or `split("\n")` stay as written.
 */
export function unescapeNewlines(text: string): string {
  if (text.includes("\n") || !text.includes("\\n")) return text;
  // split() with a capture group: even indexes are prose, odd ones are code spans.
  const parts = text.split(CODE_SPANS);
  const prose = parts.filter((_, i) => i % 2 === 0);
  const count = prose.reduce((n, part) => n + (part.match(ESCAPED_NEWLINE)?.length ?? 0), 0);
  if (count < 2 && !prose.some((part) => ESCAPED_MARKDOWN_BREAK.test(part))) return text;
  return parts.map((part, i) => (i % 2 === 0 ? part.replace(ESCAPED_NEWLINE, "\n") : part)).join("");
}

/** A free-text field written by the model (also when read back from a saved file). */
const modelText = nonEmpty.transform(unescapeNewlines);
/** A quote of the candidate's words: kept as quoted, without surrounding space; may be empty. */
const evidenceText = z.string().transform((s) => s.trim());
const titledText = z.object({ title: modelText, detail: modelText });

/**
 * The fields added after evaluations were first saved: required of the model (as in the JSON schema),
 * optional when reading a saved file, so older evaluations stay readable.
 */
const LATER_FIELDS = {
  model: { evidence: evidenceText, beyondTheBar: z.array(titledText) },
  stored: { evidence: evidenceText.optional(), beyondTheBar: z.array(titledText).optional() },
} as const;
type LaterFields = (typeof LATER_FIELDS)[keyof typeof LATER_FIELDS];

/** The model's fields. Unknown keys (e.g. a `score` the model made up) are stripped by zod. */
function outputShape(keyPointId: z.ZodType<string>, later: LaterFields) {
  return {
    summary: modelText,
    verdict: z.enum(VERDICTS),
    dimensions: z
      .array(z.object({ id: z.enum(DIMENSION_IDS), score: scoreSchema, justification: modelText }))
      .length(7),
    keyPoints: z.array(
      z.object({ id: keyPointId, evidence: later.evidence, status: z.enum(KEY_POINT_STATUSES), reason: modelText }),
    ),
    strengths: z.array(modelText).min(1).max(5),
    gaps: z.array(
      z.object({ title: modelText, evidence: later.evidence, detail: modelText, severity: z.enum(GAP_SEVERITIES) }),
    ),
    beyondTheBar: later.beyondTheBar,
    validAlternatives: z.array(titledText),
    followUpQuestions: z.array(modelText).min(3).max(5),
  };
}

function everyDimensionOnce(out: { dimensions: { id: string }[] }, ctx: z.RefinementCtx): void {
  const seen = new Set(out.dimensions.map((d) => d.id));
  const missing = DIMENSION_IDS.filter((id) => !seen.has(id));
  if (missing.length) {
    ctx.addIssue({ code: "custom", path: ["dimensions"], message: `missing dimension(s): ${missing.join(", ")}` });
  }
}

/** Zod mirror of `evaluationJsonSchemaFor`, used to validate `structured_output`. */
export function evaluationOutputSchemaFor(keyPointIds: readonly string[]) {
  const shape = outputShape(z.enum(keyPointIds as [string, ...string[]]), LATER_FIELDS.model);
  return z.object({ ...shape, keyPoints: shape.keyPoints.length(keyPointIds.length) }).superRefine(everyDimensionOnce);
}

export const followUpGradeSchema = z.object({ score: scoreSchema, feedback: modelText, idealAnswer: modelText });

/** Shape of a saved `evaluation.json`, checked on read so a hand-edited file never reaches the UI. */
export const storedEvaluationSchema = z
  .object({
    ...outputShape(z.string(), LATER_FIELDS.stored),
    score: z.number().min(0).max(100),
    model: nonEmpty,
    sessionId: nonEmpty,
    createdAt: nonEmpty,
    durationMs: z.number().min(0),
  })
  .superRefine(everyDimensionOnce);

const followUpSchema = z.object({
  index: z.number().int().min(0),
  question: modelText,
  answer: z.string().optional(),
  grade: followUpGradeSchema.optional(),
  answeredAt: z.string().optional(),
});

/** Shape of a saved `followups.json`: the follow-ups of the evaluation session they belong to. */
export const storedFollowUpsSchema = z.object({ sessionId: nonEmpty, followUps: z.array(followUpSchema) });

/**
 * Validates the model's structured output for a question (throws a ZodError) and normalises it:
 * dimensions in rubric order; key points in the question's order, the first of a repeated id kept.
 * Key points left unassessed after that (only possible through repeats) are logged.
 */
export function parseEvaluationOutput(structured: unknown, keyPointIds: readonly string[]): EvaluationOutput {
  const out = evaluationOutputSchemaFor(keyPointIds).parse(structured);
  const byId = new Map<string, EvaluationOutput["keyPoints"][number]>();
  for (const kp of out.keyPoints) if (!byId.has(kp.id)) byId.set(kp.id, kp);
  const unassessed = keyPointIds.filter((id) => !byId.has(id));
  if (unassessed.length) {
    console.warn(`evaluation: the model did not assess key point(s) ${unassessed.join(", ")}; they score as missing`);
  }
  return {
    ...out,
    dimensions: DIMENSION_IDS.map((id) => out.dimensions.find((d) => d.id === id)!),
    keyPoints: keyPointIds.flatMap((id) => byId.get(id) ?? []),
  };
}
