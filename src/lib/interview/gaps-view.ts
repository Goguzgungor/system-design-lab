import { ApiError } from "@/lib/api/attempts-client";
import { failureCopy, requestFailure } from "./error-copy";

/** The server's code for a Find gaps run while another is in progress (see gaps.ts). */
const GAPS_BUSY = "gaps-busy";
/** The server's code for Find gaps on a finished attempt. */
const GAPS_CLOSED = "gaps-closed";

/**
 * What the Find gaps toast says about a failed run, in the candidate's terms (see `failureCopy`). The
 * server's reason is technical (the CLI's exit, its stderr, a validation report) and never shows; the
 * Settings page's status line shows it. A busy run and a finished attempt have reasons written for the
 * candidate.
 */
export function gapsErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 409 && err.code === GAPS_BUSY) return "The interviewer is already looking for gaps.";
  if (err instanceof ApiError && err.status === 409 && err.code === GAPS_CLOSED) return "The interview is over: this attempt is finished.";
  return failureCopy(requestFailure(err), "gaps").message;
}
