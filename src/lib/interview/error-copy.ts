import { ApiError } from "@/lib/api/attempts-client";
import { CORRUPT_FILE } from "@/lib/attempts/types";
import { cliErrorHint } from "@/lib/evaluation/view";

/**
 * One place for what the interviewer's failures say to the candidate: a turn that failed (its recorded
 * reason), a conversation request the server refused or never got, a Find gaps run. Raw reasons (the
 * CLI's exit and stderr, validation reports, file paths) are only read here, never shown; the Settings
 * page's status line carries the technical reason.
 */

/** What a failure means for the candidate, whatever its raw reason. */
export const FAILURES = [
  /** No answer from the server at all. */
  "network",
  /** The server refused the request as it was sent (400, 403). */
  "rejected",
  "not-found",
  /** The request conflicts with the conversation's state (a 409 without a reason of its own). */
  "conflict",
  /** The conversation's saved file can't be read: nothing more can be added, retrying won't help. */
  "unreadable",
  /** The interviewer needs a sign-in. */
  "login",
  "timeout",
  /** The interviewer can't be started (not installed, can't run). */
  "unavailable",
  /** The interviewer ran and failed for another reason. */
  "failed",
  "unknown",
] as const;
export type Failure = (typeof FAILURES)[number];

/** What was being done: an interviewer reply, a check-in, another conversation request, a Find gaps run. */
export type Doing = "reply" | "checkin" | "request" | "gaps";

/** What a raw reason from the interviewer's run means (a turn's recorded error, a failed run's message). */
export function interviewerFailure(reason: string): Failure {
  switch (cliErrorHint(reason)) {
    case "login":
      return "login";
    case "timeout":
      return "timeout";
    case "install":
      return "unavailable";
  }
  if (/could not start claude/i.test(reason)) return "unavailable";
  return "failed";
}

/** fetch's own failure (no answer at all): a TypeError whose words depend on the browser. */
const isNetworkError = (err: unknown) =>
  err instanceof TypeError && /failed to fetch|load failed|networkerror|network request failed/i.test(err.message);

/** What a failed request means. A 409 whose reason is written for the candidate is the caller's to show. */
export function requestFailure(err: unknown): Failure {
  if (!(err instanceof ApiError)) return isNetworkError(err) ? "network" : "unknown";
  if (err.code === CORRUPT_FILE) return "unreadable";
  switch (err.status) {
    case 400:
    case 403:
      return "rejected";
    case 404:
      return "not-found";
    case 409:
      return "conflict";
    case 502:
      // The interviewer couldn't be run; its reason is the message.
      return interviewerFailure(err.message);
    default:
      return "unknown";
  }
}

/** Whether a failed request found the conversation's saved file unreadable (no use asking again). */
export const isUnreadable = (err: unknown) => requestFailure(err) === "unreadable";

const TRY_AGAIN = "Something went wrong. Try again in a moment.";
const UNREADABLE = "This conversation's saved file can't be read";
const SAFE = "Your drawing and notes are safe.";

export interface FailureCopy {
  message: string;
  /** What to do about it, when the candidate can do something. */
  hint: string | null;
}

/** The candidate's words for `failure` while `doing`. */
export function failureCopy(failure: Failure, doing: Doing): FailureCopy {
  const copy = (message: string, hint: string | null = null): FailureCopy => ({ message, hint });
  if (doing === "reply" || doing === "checkin") {
    const checkIn = doing === "checkin";
    switch (failure) {
      case "login":
        return copy(checkIn ? "The interviewer couldn't check in." : "The interviewer couldn't answer.", "Sign-in needed: check Settings");
      case "timeout":
        return copy(checkIn ? "The interviewer's check-in took too long." : "The interviewer took too long to answer.");
      case "unavailable":
        return copy("The interviewer is unavailable: check Settings");
      case "unreadable":
        return copy(`${UNREADABLE}, so new messages can't be added. ${SAFE}`);
      default:
        return copy("Something went wrong.");
    }
  }
  switch (failure) {
    case "network":
      return copy("Couldn't reach the server. Try again in a moment.");
    case "rejected":
      return copy("That wasn't accepted. Reload the page and try again.");
    case "not-found":
      return copy("This attempt can't be found anymore.");
    case "unreadable":
      return copy(doing === "gaps" ? `${UNREADABLE}, so the interviewer can't look for gaps. ${SAFE}` : `${UNREADABLE}, so new messages can't be added. ${SAFE}`);
  }
  if (doing === "request") {
    return copy(failure === "conflict" ? "The conversation changed meanwhile. It's up to date now." : TRY_AGAIN);
  }
  switch (failure) {
    case "login":
      return copy("The interviewer couldn't look at your design: sign-in needed, check Settings.");
    case "unavailable":
      return copy("The interviewer is unavailable: check Settings.");
    case "timeout":
      return copy("The interviewer took too long to look at your design. Try again.");
    case "failed":
      return copy("The interviewer couldn't look at your design. Try again in a moment.");
    default:
      return copy(TRY_AGAIN);
  }
}
