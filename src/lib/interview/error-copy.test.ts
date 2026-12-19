import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/attempts-client";
import { CORRUPT_FILE } from "@/lib/attempts/types";
import { FAILURES, failureCopy, interviewerFailure, requestFailure, type Doing } from "./error-copy";

const PLUMBING = /claude|\bcli\b|model|json|exited|exit|code \d|\/login|ENOENT|EACCES|spawn|corrupt|data\/|status \d|fetch|format|\.json/i;
const DOINGS: Doing[] = ["reply", "checkin", "request", "gaps"];

/** Raw reasons as the server records or sends them: CLI exits, validation reports, file paths. */
const RAW_REASONS = [
  "claude exited with code 1: Invalid API key · Please run /login",
  "claude reported an error: OAuth token has expired",
  "timed out after 3 minutes",
  'claude CLI not found (tried "claude")',
  "spawn claude ENOENT",
  "could not start claude: spawn EACCES",
  "claude returned an empty reply",
  "claude's answer does not match the expected format",
  "claude returned non-JSON output: <html>",
  "Corrupt data file data/attempts/url-shortener/20261219-100000-abcd/interview.json: fix or remove it",
];
const RAW_ERRORS: unknown[] = [
  ...RAW_REASONS.map((reason) => new ApiError(reason, 502)),
  new ApiError("Corrupt data file data/attempts/x/interview.json: fix or remove it", 500, CORRUPT_FILE),
  new ApiError("✖ Invalid input: expected string, received undefined\n  → at text", 400),
  new ApiError("Attempt url-shortener/20261219-100000-abcd not found", 404),
  new ApiError("cross-site request", 403),
  new ApiError("Attempt 20261219-100000-abcd is finished and read-only", 409),
  new ApiError("ENOSPC: no space left on device", 500),
  new TypeError("Failed to fetch"),
  new TypeError("Load failed"),
  new TypeError("Cannot read properties of undefined (reading 'x')"),
  "ECONNREFUSED 127.0.0.1:3000",
];

describe("the shared error copy", () => {
  it("never shows a raw reason, whatever failed and whatever was being done", () => {
    for (const failure of FAILURES) {
      for (const doing of DOINGS) {
        const { message, hint } = failureCopy(failure, doing);
        expect(message.length, `${failure}/${doing}`).toBeGreaterThan(0);
        expect(`${message} ${hint ?? ""}`, `${failure}/${doing}`).not.toMatch(PLUMBING);
      }
    }
    for (const reason of RAW_REASONS) {
      for (const doing of DOINGS) {
        const { message, hint } = failureCopy(interviewerFailure(reason), doing);
        expect(`${message} ${hint ?? ""}`, reason).not.toMatch(PLUMBING);
      }
    }
    for (const err of RAW_ERRORS) {
      for (const doing of DOINGS) {
        const { message, hint } = failureCopy(requestFailure(err), doing);
        expect(`${message} ${hint ?? ""}`, String(err)).not.toMatch(PLUMBING);
      }
    }
  });

  it("reads what a raw reason means", () => {
    expect(interviewerFailure("claude exited with code 1: Invalid API key · Please run /login")).toBe("login");
    expect(interviewerFailure("timed out after 3 minutes")).toBe("timeout");
    expect(interviewerFailure('claude CLI not found (tried "claude")')).toBe("unavailable");
    expect(interviewerFailure("could not start claude: spawn EACCES")).toBe("unavailable");
    expect(interviewerFailure("claude returned an empty reply")).toBe("failed");
  });

  it("reads what a failed request means: a corrupt saved file is its own case", () => {
    expect(requestFailure(new ApiError("Corrupt data file x: fix or remove it", 500, CORRUPT_FILE))).toBe("unreadable");
    expect(requestFailure(new TypeError("Failed to fetch"))).toBe("network");
    expect(requestFailure(new TypeError("Cannot read properties of undefined"))).toBe("unknown");
    expect(requestFailure(new ApiError("x", 400))).toBe("rejected");
    expect(requestFailure(new ApiError("x", 403))).toBe("rejected");
    expect(requestFailure(new ApiError("x", 404))).toBe("not-found");
    expect(requestFailure(new ApiError("x", 409))).toBe("conflict");
    expect(requestFailure(new ApiError("timed out after 2 minutes", 502))).toBe("timeout");
    expect(requestFailure(new ApiError("x", 500))).toBe("unknown");
  });

  it("says a corrupt saved file can't be read, that nothing more can be added, and that the work is safe", () => {
    for (const doing of ["reply", "checkin", "request"] as const) {
      expect(failureCopy("unreadable", doing)).toEqual({
        message: "This conversation's saved file can't be read, so new messages can't be added. Your drawing and notes are safe.",
        hint: null,
      });
    }
    expect(failureCopy("unreadable", "gaps").message).toBe(
      "This conversation's saved file can't be read, so the interviewer can't look for gaps. Your drawing and notes are safe.",
    );
  });
});
