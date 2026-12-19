import "server-only";
import { z } from "zod";
import { AttemptNotFoundError, getAttempt, getDataDir, getScene } from "@/lib/attempts/store";
import { extractGraph } from "@/lib/canvas/extract";
import { getQuestion } from "@/lib/content/load";
import { ClaudeCliError, resolveBin, runClaude } from "@/lib/evaluation/claude-cli";
import { getSettings } from "@/lib/settings";
import {
  GAP_MARKERS_MAX,
  GAP_QUESTION_MAX,
  buildGapsPrompt,
  buildInterviewerSystemPrompt,
  gapsJsonSchema,
  nodeRef,
} from "./prompt";
import { TURN_TIMEOUT_MS, interviewerCwd } from "./runner";
import { getConversation } from "./store";

export { GAP_MARKERS_MAX, GAP_QUESTION_MAX };

/** A forgotten thing, as a "?" note to put on the canvas: next to `anchorId`, or beside the drawing (null). */
export interface GapMarker {
  anchorId: string | null;
  question: string;
}

/** Find gaps can't run now (HTTP 409); `code` tells the cases apart. */
export class GapsConflictError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}
export class GapsBusyError extends GapsConflictError {
  constructor() {
    super("The interviewer is already looking for gaps", "gaps-busy");
  }
}
export class GapsClosedError extends GapsConflictError {
  constructor() {
    super("The interview is over: this attempt is finished", "gaps-closed");
  }
}

// Attempts with a run in progress. On globalThis, like the conversation runner's jobs, so every route
// bundle and dev hot reload share it.
const g = globalThis as typeof globalThis & { __sdlGapRuns?: Set<string> };
const running: Set<string> = (g.__sdlGapRuns ??= new Set());

const answerSchema = z.object({
  markers: z.array(z.object({ anchor: z.string().nullable().optional(), question: z.string() })),
});

/**
 * The longest question a "?" note shows. The model is asked for at most GAP_QUESTION_MAX (90)
 * characters; a somewhat longer one is still shown whole, wrapped into a taller note.
 */
export const GAP_QUESTION_SHOWN_MAX = 160;
/** A cut after a sentence keeps at least this much of the room; otherwise the cut is after a word. */
const SENTENCE_CUT_MIN = GAP_QUESTION_SHOWN_MAX / 2;

/**
 * A question as its note shows it: on one line, whole up to GAP_QUESTION_SHOWN_MAX characters. A longer
 * one (rare) is cut with an ellipsis after its last whole sentence that fits, when that keeps at least
 * half the room, else after its last whole word; a single overlong word is cut where it must be.
 */
export function shownQuestion(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= GAP_QUESTION_SHOWN_MAX) return line;
  // Room for " …" after a sentence.
  const sentences = line.slice(0, GAP_QUESTION_SHOWN_MAX - 1).match(/^.*[.?!](?= )/);
  if (sentences && sentences[0].length >= SENTENCE_CUT_MIN) return `${sentences[0]} …`;
  // Room for "…" after a word.
  const room = line.slice(0, GAP_QUESTION_SHOWN_MAX);
  const space = room.lastIndexOf(" ", GAP_QUESTION_SHOWN_MAX - 1);
  const kept = space > 0 ? room.slice(0, space) : room.slice(0, GAP_QUESTION_SHOWN_MAX - 1);
  return `${kept.replace(/[\s,;:]+$/, "")}…`;
}

/**
 * Asks the interviewer for the important things the attempt's design has forgotten so far, from the
 * stored drawing, notes and interview (the client saves first). Answers once the CLI is done (one-off
 * turn, no session kept). Anchors come back as element ids of the stored drawing; a name the drawing does
 * not have, or none, leaves the note unanchored. At most GAP_MARKERS_MAX; each question is asked for in
 * at most GAP_QUESTION_MAX characters and shown whole up to GAP_QUESTION_SHOWN_MAX (see shownQuestion).
 *
 * GapsBusyError while another run for the attempt is in progress, GapsClosedError once it is finished,
 * ClaudeCliError when the CLI fails.
 */
export async function findGaps(slug: string, id: string): Promise<{ markers: GapMarker[] }> {
  const key = `${slug}/${id}`;
  // Claimed before any await, so two requests can't both pass.
  if (running.has(key)) throw new GapsBusyError();
  running.add(key);
  try {
    const dataDir = getDataDir();
    const bin = resolveBin();
    const [attempt, question, settings, scene, messages] = await Promise.all([
      getAttempt(slug, id),
      getQuestion(slug),
      getSettings(),
      getScene(slug, id),
      getConversation(slug, id, "interview"),
    ]);
    if (!attempt || !question) throw new AttemptNotFoundError(slug, id);
    if (attempt.status === "finished") throw new GapsClosedError();

    const graph = extractGraph(scene?.elements ?? []);
    const anchors = new Map(graph.nodes.map((n, i) => [nodeRef(i), n.elementId]));
    const run = await runClaude({
      // A one-off turn, never resumed.
      persistSession: false,
      prompt: buildGapsPrompt({ question, notes: attempt.notes, graph, messages }),
      systemPrompt: buildInterviewerSystemPrompt(),
      jsonSchema: gapsJsonSchema([...anchors.keys()]),
      model: settings.interviewerModel,
      cwd: await interviewerCwd(dataDir),
      bin,
      timeoutMs: TURN_TIMEOUT_MS,
    });
    const parsed = answerSchema.safeParse(run.structured);
    if (!parsed.success) throw new ClaudeCliError("claude's answer does not match the expected format");
    const markers = parsed.data.markers
      .map((m) => ({ anchorId: (m.anchor && anchors.get(m.anchor.trim())) || null, question: shownQuestion(m.question) }))
      .filter((m) => m.question)
      .slice(0, GAP_MARKERS_MAX);
    return { markers };
  } finally {
    running.delete(key);
  }
}
