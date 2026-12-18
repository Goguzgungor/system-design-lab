import "server-only";
import path from "node:path";
import { headers } from "next/headers";
import { connection } from "next/server";
import { z } from "zod";
import {
  AttemptFinishedError,
  AttemptNotFoundError,
  CorruptFileError,
  SceneChangedError,
  isValidAttemptId,
} from "@/lib/attempts/store";
import { SCENE_CHANGED } from "@/lib/attempts/types";
import { questionExists } from "@/lib/content/load";
import { foreignRequestReason } from "./request-guard";

export function jsonError(status: number, message: string, code?: string): Response {
  return Response.json(code ? { error: message, code } : { error: message }, { status });
}

/** The `code` of the 500 for a data file that can't be read; the workspace stops retrying on it. */
export const CORRUPT_FILE = "corrupt-file";

class BadRequestError extends Error {}

/** A data file's path as the owner knows it: relative to the app folder when inside it. */
function displayPath(file: string): string {
  const relative = path.relative(process.cwd(), file);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative : file;
}

/**
 * Runs a handler and maps store and validation errors to HTTP responses. Requests from another site or
 * addressed to a non-loopback host name are refused first (403; see request-guard.ts).
 */
export async function withAttemptErrors(fn: () => Promise<Response>): Promise<Response> {
  // Opts GET handlers out of build-time prerendering: data/ must be read per request.
  await connection();
  const refused = foreignRequestReason(await headers());
  if (refused) return jsonError(403, refused);
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AttemptNotFoundError) return jsonError(404, err.message);
    if (err instanceof AttemptFinishedError) return jsonError(409, err.message);
    if (err instanceof SceneChangedError) return jsonError(409, SCENE_CHANGED);
    if (err instanceof BadRequestError) return jsonError(400, err.message);
    if (err instanceof z.ZodError) return jsonError(400, z.prettifyError(err));
    if (err instanceof CorruptFileError) {
      const file = displayPath(err.file);
      console.warn(`attempts: cannot read ${file}: ${(err.cause as Error | undefined)?.message ?? "not an attempt"}`);
      return jsonError(500, `Corrupt data file ${file}: fix or remove it`, CORRUPT_FILE);
    }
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

/** 404s unless the slug names an existing question file and the attempt id is well-formed. */
export async function resolveParams(params: Promise<{ slug: string; attemptId?: string }>): Promise<{
  slug: string;
  attemptId: string;
}> {
  const { slug, attemptId } = await params;
  if (!(await questionExists(slug))) throw new AttemptNotFoundError(slug, attemptId ?? "");
  if (attemptId !== undefined && !isValidAttemptId(attemptId)) throw new AttemptNotFoundError(slug, attemptId);
  return { slug, attemptId: attemptId ?? "" };
}
