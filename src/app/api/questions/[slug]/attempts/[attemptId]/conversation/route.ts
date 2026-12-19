import { jsonError, parseBody, resolveParams, withAttemptErrors } from "@/lib/api/http";
import { conversationPostSchema, threadSchema } from "@/lib/api/schemas";
import {
  ClarificationNotFoundError,
  ConversationConflictError,
  clarify,
  getConversationState,
  retry,
  say,
  startCheckIn,
} from "@/lib/interview/runner";

type Ctx = { params: Promise<{ slug: string; attemptId: string }> };

/** `?thread=interview|debrief`: the thread's messages, the turn running for it and why the last turn failed. */
export function GET(request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const thread = threadSchema.parse(new URL(request.url).searchParams.get("thread"));
    return Response.json(await getConversationState(slug, attemptId, thread));
  });
}

/**
 * `{ thread, action }`, answered with the thread's state:
 * - `say { text }`, `checkin` and `retry` start an interviewer turn in the background: 202; poll GET.
 * - `clarify { index }` adds an authored clarifying question and its answer at once: 200.
 * 409 while a turn runs, on a closed thread, or with nothing to retry (`code` says which); 400 for an
 * empty or over-long message or an unknown clarifying question.
 */
export function POST(request: Request, { params }: Ctx) {
  return withAttemptErrors(async () => {
    const { slug, attemptId } = await resolveParams(params);
    const body = await parseBody(request, conversationPostSchema);
    try {
      switch (body.action) {
        case "say":
          return Response.json(await say(slug, attemptId, body.thread, body.text), { status: 202 });
        case "clarify":
          return Response.json(await clarify(slug, attemptId, body.index));
        case "checkin":
          return Response.json(await startCheckIn(slug, attemptId), { status: 202 });
        case "retry":
          return Response.json(await retry(slug, attemptId, body.thread), { status: 202 });
      }
    } catch (err) {
      if (err instanceof ConversationConflictError) return jsonError(409, err.message, err.code);
      if (err instanceof ClarificationNotFoundError) return jsonError(400, err.message);
      throw err;
    }
  });
}
