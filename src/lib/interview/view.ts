import { ApiError } from "@/lib/api/attempts-client";
import { cliErrorHint } from "@/lib/evaluation/view";
import { CONVERSATION_CLOSED, REPLY_INTERRUPTED, type ChatMessage } from "./types";

/** The kind of turn an error belongs to. */
export type FailedTurn = "reply" | "checkin";

/**
 * Which turn failed: a failed reply leaves the candidate's message unanswered; a check-in only runs after
 * the interviewer has had the last word. Read from the messages, so it holds after a reload too.
 */
export function failedTurn(messages: readonly ChatMessage[]): FailedTurn {
  return messages.at(-1)?.role === "candidate" ? "reply" : "checkin";
}

export interface ConversationErrorView {
  message: string;
  /** What to do about it, when the candidate can do something. */
  hint: string | null;
}

/**
 * What the conversation says about a failed turn. The server's reason is technical (the CLI's exit,
 * its stderr); the conversation never shows it, only what it means for the candidate. The Settings
 * page's status line shows the technical reason. The interrupted-reply message is already written for
 * the candidate and shows as it is.
 */
export function conversationErrorView(error: string, turn: FailedTurn): ConversationErrorView {
  if (error === REPLY_INTERRUPTED) return { message: error, hint: null };
  const checkIn = turn === "checkin";
  switch (cliErrorHint(error)) {
    case "login":
      return {
        message: checkIn ? "The interviewer couldn't check in." : "The interviewer couldn't answer.",
        hint: "Sign-in needed: check Settings",
      };
    case "timeout":
      return {
        message: checkIn ? "The interviewer's check-in took too long." : "The interviewer took too long to answer.",
        hint: null,
      };
    case "install":
      return { message: "The interviewer is unavailable: check Settings", hint: null };
  }
  if (/could not start claude/i.test(error)) return { message: "The interviewer is unavailable: check Settings", hint: null };
  return { message: "Something went wrong.", hint: null };
}

/**
 * What a toast says about a request the server refused or never got (sending a message, asking a
 * clarifying question, retrying), in the candidate's terms: the server's own message is technical (a
 * validation report, an attempt id, a file name) and never shows. A closed thread's reason is written for
 * the candidate and shows as it is. A busy thread has its own toast (see `useConversation`).
 */
export function requestErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return "Couldn't reach the server. Try again in a moment.";
  if (err.status === 409 && err.code === CONVERSATION_CLOSED) return err.message;
  switch (err.status) {
    case 400:
      return "That wasn't accepted. Reload the page and try again.";
    case 404:
      return "This attempt can't be found anymore.";
    case 409:
      return "The conversation changed meanwhile. It's up to date now.";
    default:
      return "Something went wrong. Try again in a moment.";
  }
}

/** How much of an interviewer message a notification shows. */
export const PREVIEW_LENGTH = 120;

/** The opening of a message on one line, without Markdown marks, for a notification. */
export function messagePreview(text: string, max = PREVIEW_LENGTH): string {
  const plain = text
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max).trimEnd()}…` : plain;
}

/** What to expect of a model as the interviewer, for choosing one (the evaluator's options, see Settings). */
export function interviewerModelHint(model: string): string {
  switch (model) {
    case "opus":
      return "The most thoughtful replies, but each one takes a while.";
    case "sonnet":
      return "Fast replies that keep the conversation moving.";
    case "fable":
      return "An alternative model.";
    default:
      return "Set by hand in settings.json.";
  }
}
