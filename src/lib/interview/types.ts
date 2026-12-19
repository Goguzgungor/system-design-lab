/** The conversation threads of an attempt: the interview during practice, the debrief on the review page. */
export const THREADS = ["interview", "debrief"] as const;
export type Thread = (typeof THREADS)[number];

/** How often the interviewer may speak up on its own while an attempt is open. */
export const CHECK_IN_FREQUENCIES = ["off", "occasional", "frequent"] as const;
export type CheckInFrequency = (typeof CHECK_IN_FREQUENCIES)[number];

/** Longest message the candidate can send. */
export const CANDIDATE_MESSAGE_MAX = 4000;

/** What "How am I doing?" says for the candidate: authored text, like a suggested clarifying question. */
export const HOW_AM_I_DOING = "How am I doing so far? What should I focus on next?";

export interface ChatMessage {
  id: string;
  role: "candidate" | "interviewer";
  text: string;
  at: string;
  /** "checkin": the interviewer spoke up on its own. "clarification": an authored question or its answer. */
  kind?: "checkin" | "clarification";
  /** The authored clarifying question's index, with `kind: "clarification"`. */
  clarification?: number;
}

/** What `GET …/conversation?thread=` returns. */
export interface ConversationState {
  messages: ChatMessage[];
  /** The interviewer's turn in progress: a reply streams into `partial`; a check-in shows nothing until it ends. */
  pending: { kind: "reply" | "checkin"; partial: string } | null;
  /** Why the last turn failed (or that a reply never came), while it can be retried. */
  error: string | null;
}

/** The `code` of the 409 for a turn started while another one is still running (another tab, a double send). */
export const CONVERSATION_BUSY = "conversation-busy";

/** The `code` of the 409 for a thread that takes no turns now (a finished attempt's interview); its message says why. */
export const CONVERSATION_CLOSED = "conversation-closed";

/**
 * The `error` of a thread whose saved file can't be read: no message can be added and retrying won't help
 * (see `failureCopy` for what it says). Set by the pages and the client, never stored.
 */
export const CONVERSATION_UNREADABLE = "conversation-unreadable";

/**
 * The `error` of a thread whose last message is the candidate's with no turn running: the reply never
 * came (the server restarted meanwhile, say). Written for the candidate: shown as it is.
 */
export const REPLY_INTERRUPTED = "The interviewer's reply was interrupted. Retry to get an answer.";
