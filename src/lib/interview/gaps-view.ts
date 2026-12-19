import { ApiError } from "@/lib/api/attempts-client";
import { cliErrorHint } from "@/lib/evaluation/view";

/** The server's code for a Find gaps run while another is in progress (see gaps.ts). */
const GAPS_BUSY = "gaps-busy";
/** The server's code for Find gaps on a finished attempt. */
const GAPS_CLOSED = "gaps-closed";

const SOMETHING_WRONG = "Something went wrong. Try again in a moment.";

/** fetch's own failure (no answer at all): a TypeError whose words depend on the browser. */
const isNetworkError = (err: unknown) =>
  err instanceof TypeError && /failed to fetch|load failed|networkerror|network request failed/i.test(err.message);

/**
 * What the Find gaps toast says about a failed run, in the candidate's terms. The server's reason is
 * technical (the CLI's exit, its stderr, a validation report) and never shows; the Settings page's status
 * line shows it. A busy run and a finished attempt have reasons written for the candidate.
 */
export function gapsErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return isNetworkError(err) ? "Couldn't reach the server. Try again in a moment." : SOMETHING_WRONG;
  if (err.status === 409 && err.code === GAPS_BUSY) return "The interviewer is already looking for gaps.";
  if (err.status === 409 && err.code === GAPS_CLOSED) return "The interview is over: this attempt is finished.";
  switch (err.status) {
    case 400:
    case 403:
      return "That wasn't accepted. Reload the page and try again.";
    case 404:
      return "This attempt can't be found anymore.";
    case 502:
      return interviewerError(err.message);
    default:
      return SOMETHING_WRONG;
  }
}

/** A failed interviewer run (the route's 502), by what the CLI's reason means. */
function interviewerError(reason: string): string {
  switch (cliErrorHint(reason)) {
    case "login":
      return "The interviewer couldn't look at your design: sign-in needed, check Settings.";
    case "install":
      return "The interviewer is unavailable: check Settings.";
    case "timeout":
      return "The interviewer took too long to look at your design. Try again.";
  }
  if (/could not start claude/i.test(reason)) return "The interviewer is unavailable: check Settings.";
  return "The interviewer couldn't look at your design. Try again in a moment.";
}
