import type { EvaluationSummary } from "@/lib/attempts/types";
import type { EvaluationState, EvaluatorStatus, FollowUp } from "@/lib/evaluation/types";
import type { Settings } from "@/lib/settings";
import { ensureOk } from "./attempts-client";

/** Browser-side calls to the evaluation, follow-up, evaluator status and settings API. Errors are `ApiError`s. */

const evaluationUrl = (slug: string, attemptId: string) => `/api/questions/${slug}/attempts/${attemptId}/evaluation`;

export async function getEvaluationStateRequest(
  slug: string,
  attemptId: string,
  signal?: AbortSignal,
): Promise<EvaluationState> {
  const res = await fetch(evaluationUrl(slug, attemptId), { cache: "no-store", signal });
  await ensureOk(res);
  return (await res.json()) as EvaluationState;
}

/** Starts an evaluation in the background; resolves with the running summary. 409 when unfinished or already running. */
export async function startEvaluationRequest(slug: string, attemptId: string): Promise<EvaluationSummary> {
  const res = await fetch(evaluationUrl(slug, attemptId), { method: "POST" });
  await ensureOk(res);
  return (await res.json()) as EvaluationSummary;
}

const followUpsUrl = (slug: string, attemptId: string) => `/api/questions/${slug}/attempts/${attemptId}/followups`;

/** The follow-ups, each with its grade and any grading running or failed. */
export async function getFollowUpsRequest(slug: string, attemptId: string, signal?: AbortSignal): Promise<FollowUp[]> {
  const res = await fetch(followUpsUrl(slug, attemptId), { cache: "no-store", signal });
  await ensureOk(res);
  return (await res.json()) as FollowUp[];
}

/**
 * Starts grading an answer in the background; resolves with the follow-up and its running `grading`
 * (poll `getFollowUpsRequest` for the grade). 409 while that answer is being graded already.
 */
export async function answerFollowUpRequest(
  slug: string,
  attemptId: string,
  index: number,
  answer: string,
): Promise<FollowUp> {
  const res = await fetch(followUpsUrl(slug, attemptId), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ index, answer }),
  });
  await ensureOk(res);
  return (await res.json()) as FollowUp;
}

export async function getEvaluatorStatusRequest(signal?: AbortSignal): Promise<EvaluatorStatus> {
  const res = await fetch("/api/evaluator/status", { cache: "no-store", signal });
  await ensureOk(res);
  return (await res.json()) as EvaluatorStatus;
}

/** The stored settings. */
export async function getSettingsRequest(signal?: AbortSignal): Promise<Settings> {
  const res = await fetch("/api/settings", { cache: "no-store", signal });
  await ensureOk(res);
  return (await res.json()) as Settings;
}

/** Saves some of the settings; resolves with all of them as stored. */
export async function saveSettingsRequest(patch: Partial<Settings>): Promise<Settings> {
  const res = await fetch("/api/settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  await ensureOk(res);
  return (await res.json()) as Settings;
}
