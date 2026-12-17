import "server-only";
import { connection } from "next/server";
import { z } from "zod";
import { AttemptFinishedError, AttemptNotFoundError, isValidAttemptId } from "@/lib/attempts/store";
import { getQuestion } from "@/lib/content/load";

export function jsonError(status: number, message: string): Response {
  return Response.json({ error: message }, { status });
}

class BadRequestError extends Error {}

/** Runs a handler and maps store and validation errors to HTTP responses. */
export async function withAttemptErrors(fn: () => Promise<Response>): Promise<Response> {
  // Opts GET handlers out of build-time prerendering: data/ must be read per request.
  await connection();
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AttemptNotFoundError) return jsonError(404, err.message);
    if (err instanceof AttemptFinishedError) return jsonError(409, err.message);
    if (err instanceof BadRequestError) return jsonError(400, err.message);
    if (err instanceof z.ZodError) return jsonError(400, z.prettifyError(err));
    throw err;
  }
}

/** Parses the body text as JSON regardless of content-type (sendBeacon sends text/plain). */
export async function parseBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  const text = await request.text();
  let json: unknown;
  try {
    json = text.trim() === "" ? {} : JSON.parse(text);
  } catch {
    throw new BadRequestError("Request body is not valid JSON");
  }
  return schema.parse(json);
}

/** 404s unless the slug names an existing question and the attempt id is well-formed. */
export async function resolveParams(params: Promise<{ slug: string; attemptId?: string }>): Promise<{
  slug: string;
  attemptId: string;
}> {
  const { slug, attemptId } = await params;
  if (!(await getQuestion(slug))) throw new AttemptNotFoundError(slug, attemptId ?? "");
  if (attemptId !== undefined && !isValidAttemptId(attemptId)) throw new AttemptNotFoundError(slug, attemptId);
  return { slug, attemptId: attemptId ?? "" };
}
