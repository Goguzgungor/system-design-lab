import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/attempts-client";
import { CONVERSATION_CLOSED, CONVERSATION_UNREADABLE, REPLY_INTERRUPTED } from "./types";
import { conversationErrorView, failedTurn, interviewerModelHint, messagePreview, requestErrorMessage } from "./view";
import type { ChatMessage } from "./types";

const PLUMBING = /claude|\bcli\b|model|exited|code \d|\/login|ENOENT|spawn/i;

describe("conversationErrorView", () => {
  it("asks to sign in when the reason is a login or auth failure, without the raw reason", () => {
    for (const raw of [
      "claude exited with code 1: Invalid API key · Please run /login",
      "claude reported an error: OAuth token has expired",
      "claude exited with code 1: 401 Unauthorized",
    ]) {
      const view = conversationErrorView(raw, "reply");
      expect(view).toEqual({ message: "The interviewer couldn't answer.", hint: "Sign-in needed: check Settings" });
    }
  });

  it("says the interviewer took too long on a timeout", () => {
    expect(conversationErrorView("timed out after 3 minutes", "reply")).toEqual({
      message: "The interviewer took too long to answer.",
      hint: null,
    });
  });

  it("says the interviewer is unavailable when it can't be found or started", () => {
    const unavailable = { message: "The interviewer is unavailable: check Settings", hint: null };
    expect(conversationErrorView('claude CLI not found (tried "claude")', "reply")).toEqual(unavailable);
    expect(conversationErrorView("could not start claude: EACCES", "reply")).toEqual(unavailable);
  });

  it("says something went wrong for any other reason", () => {
    for (const raw of ["claude returned an empty reply", "claude exited with code 2: boom", "Failed to fetch"]) {
      expect(conversationErrorView(raw, "reply")).toEqual({ message: "Something went wrong.", hint: null });
    }
  });

  it("says a thread whose saved file can't be read takes no more messages, and the work is safe", () => {
    expect(conversationErrorView(CONVERSATION_UNREADABLE, "reply")).toEqual({
      message: "This conversation's saved file can't be read, so new messages can't be added. Your drawing and notes are safe.",
      hint: null,
    });
  });

  it("shows the interrupted-reply message as it is", () => {
    expect(conversationErrorView(REPLY_INTERRUPTED, "reply")).toEqual({ message: REPLY_INTERRUPTED, hint: null });
  });

  it("words a failed check-in as a check-in", () => {
    expect(conversationErrorView("claude exited with code 1: Please run /login", "checkin")).toEqual({
      message: "The interviewer couldn't check in.",
      hint: "Sign-in needed: check Settings",
    });
    expect(conversationErrorView("timed out after 3 minutes", "checkin").message).toBe(
      "The interviewer's check-in took too long.",
    );
  });

  it("never shows plumbing", () => {
    const raws = [
      "claude exited with code 1: Please run /login",
      "timed out after 3 minutes",
      'claude CLI not found (tried "claude")',
      "spawn claude ENOENT",
      "claude returned no structured output: x",
    ];
    for (const raw of raws) {
      for (const turn of ["reply", "checkin"] as const) {
        const { message, hint } = conversationErrorView(raw, turn);
        expect(`${message} ${hint ?? ""}`).not.toMatch(PLUMBING);
      }
    }
  });
});

describe("requestErrorMessage", () => {
  it("never repeats the server's technical message", () => {
    const technical = [
      new ApiError("✖ Invalid input: expected string, received undefined\n  → at text", 400),
      new ApiError("There is no clarifying question 7", 400),
      new ApiError("Attempt 20261219-100000-abcd of url-shortener not found", 404),
      new ApiError("Attempt 20261219-100000-abcd is finished and read-only", 409),
      new ApiError("Corrupt data file data/attempts/x.json: fix or remove it", 500, "corrupt-file"),
      new ApiError("Request failed with status 502", 502),
      new TypeError("Failed to fetch"),
      "ECONNREFUSED 127.0.0.1:3000",
    ];
    for (const err of technical) {
      const message = requestErrorMessage(err);
      expect(message).toMatch(/\.$/);
      expect(message).not.toMatch(/invalid input|clarifying question 7|20261219|read-only|corrupt|data\/|status \d|fetch|ECONN|claude|\bcli\b|model/i);
    }
  });

  it("says what each failure means for the candidate", () => {
    expect(requestErrorMessage(new TypeError("Failed to fetch"))).toBe("Couldn't reach the server. Try again in a moment.");
    expect(requestErrorMessage(new ApiError("x", 404))).toBe("This attempt can't be found anymore.");
    expect(requestErrorMessage(new ApiError("x", 500))).toBe("Something went wrong. Try again in a moment.");
  });

  it("says when the conversation's saved file can't be read", () => {
    const corrupt = new ApiError("Corrupt data file data/attempts/x/interview.json: fix or remove it", 500, "corrupt-file");
    expect(requestErrorMessage(corrupt)).toBe(
      "This conversation's saved file can't be read, so new messages can't be added. Your drawing and notes are safe.",
    );
  });

  it("shows a closed thread's reason, which is written for the candidate", () => {
    const closed = new ApiError("The interview is over: this attempt is finished", 409, CONVERSATION_CLOSED);
    expect(requestErrorMessage(closed)).toBe("The interview is over: this attempt is finished");
  });
});

describe("failedTurn", () => {
  const msg = (role: ChatMessage["role"]): ChatMessage => ({ id: role, role, text: "x", at: "2026-12-19T10:00:00.000Z" });
  it("is a reply when the candidate's last message is unanswered, else a check-in", () => {
    expect(failedTurn([msg("interviewer"), msg("candidate")])).toBe("reply");
    expect(failedTurn([msg("candidate"), msg("interviewer")])).toBe("checkin");
    expect(failedTurn([])).toBe("checkin");
  });
});

describe("messagePreview", () => {
  it("keeps short text, on one line, without Markdown marks", () => {
    expect(messagePreview("**Why** Postgres?\n\nWhat about `writes`?")).toBe("Why Postgres? What about writes?");
  });

  it("cuts long text to 120 characters with an ellipsis", () => {
    const long = "word ".repeat(60);
    const preview = messagePreview(long);
    expect(preview.length).toBeLessThanOrEqual(121);
    expect(preview.endsWith("…")).toBe(true);
    expect(messagePreview("a".repeat(120))).toBe("a".repeat(120));
  });
});

describe("interviewerModelHint", () => {
  it("describes the offered models for a live conversation", () => {
    expect(interviewerModelHint("sonnet")).toMatch(/fast/i);
    expect(interviewerModelHint("opus")).toMatch(/slow|longer|while/i);
    expect(interviewerModelHint("fable")).toBe("An alternative model.");
    expect(interviewerModelHint("claude-sonnet-4-5")).toBe("Set by hand in settings.json.");
  });
});
