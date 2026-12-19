// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/attempts-client";
import { getConversationRequest, postConversationRequest } from "@/lib/api/conversation-client";
import type { QA } from "@/lib/content/parse";
import {
  CANDIDATE_MESSAGE_MAX,
  CONVERSATION_BUSY,
  CONVERSATION_UNREADABLE,
  type ChatMessage,
  type ConversationState,
} from "@/lib/interview/types";
import { InterviewPanel } from "./interview-panel";
import { useConversation } from "./use-conversation";

vi.mock("@/lib/api/conversation-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/conversation-client")>()),
  getConversationRequest: vi.fn(),
  postConversationRequest: vi.fn(),
}));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const getMock = vi.mocked(getConversationRequest);
const postMock = vi.mocked(postConversationRequest);

const PROBLEM = "Design a service that turns long links into **short** ones.";
const CLARIFICATIONS: QA[] = [
  { question: "How much traffic should we plan for?", answer: "About 100 million new links per day." },
  { question: "Do links expire?", answer: "Not by default." },
];
const at = "2026-12-19T10:00:00.000Z";
const msg = (id: string, role: ChatMessage["role"], text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  role,
  text,
  at,
  ...extra,
});
const EMPTY: ConversationState = { messages: [], pending: null, error: null };

function Harness({
  initial = EMPTY,
  available = true,
  revealed,
}: {
  initial?: ConversationState;
  available?: boolean;
  revealed?: number[];
}) {
  const conversation = useConversation("url-shortener", "20261219-100000-abcd", "interview", initial);
  return (
    <InterviewPanel
      problem={PROBLEM}
      clarifications={CLARIFICATIONS}
      conversation={conversation}
      available={available}
      revealed={revealed}
    />
  );
}

const composer = () => screen.getByRole("textbox", { name: "Message the interviewer" });
const UNREADABLE = "This conversation's saved file can't be read, so new messages can't be added. Your drawing and notes are safe.";
const sendButton = () => screen.getByRole("button", { name: "Send" });

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  toast.mockReset();
  toast.error.mockReset();
  getMock.mockResolvedValue(EMPTY);
});
afterEach(cleanup);

describe("InterviewPanel", () => {
  it("shows the problem statement as the interviewer's first message", () => {
    render(<Harness initial={{ ...EMPTY, messages: [msg("1", "candidate", "Hi")] }} />);
    const items = screen.getAllByRole("article");
    expect(within(items[0]).getByText("Interviewer")).toBeTruthy();
    expect(items[0].textContent).toContain("Design a service that turns long links into short ones.");
    expect(items[1].textContent).toContain("Hi");
  });

  it("offers the authored clarifying questions as chips; one asked is sent and its chip goes away", async () => {
    postMock.mockResolvedValue({
      messages: [
        msg("q", "candidate", CLARIFICATIONS[1].question, { kind: "clarification", clarification: 1 }),
        msg("a", "interviewer", CLARIFICATIONS[1].answer, { kind: "clarification", clarification: 1 }),
      ],
      pending: null,
      error: null,
    });
    render(<Harness />);
    expect(screen.getByRole("button", { name: CLARIFICATIONS[0].question })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: CLARIFICATIONS[1].question }));
    expect(postMock).toHaveBeenCalledWith("url-shortener", "20261219-100000-abcd", {
      thread: "interview",
      action: "clarify",
      index: 1,
    });
    await screen.findByText("Not by default.");
    expect(screen.queryByRole("button", { name: CLARIFICATIONS[1].question })).toBeNull();
    expect(screen.getByRole("button", { name: CLARIFICATIONS[0].question })).toBeTruthy();
  });

  it("shows the clarifying questions revealed before the interview (v1) as answered, with no chip for them", () => {
    render(<Harness revealed={[1]} />);
    const log = screen.getByRole("log", { name: "Conversation" });
    expect(log.textContent).toContain(CLARIFICATIONS[1].question);
    expect(log.textContent).toContain(CLARIFICATIONS[1].answer);
    expect(screen.queryByRole("button", { name: CLARIFICATIONS[1].question })).toBeNull();
    expect(screen.getByRole("button", { name: CLARIFICATIONS[0].question })).toBeTruthy();
    cleanup();

    // One asked in the conversation shows once, where it was asked; an index out of range is ignored.
    const asked = [
      msg("q", "candidate", CLARIFICATIONS[0].question, { kind: "clarification", clarification: 0 }),
      msg("a", "interviewer", CLARIFICATIONS[0].answer, { kind: "clarification", clarification: 0 }),
    ];
    render(<Harness initial={{ ...EMPTY, messages: asked }} revealed={[0, 1, 9]} />);
    const text = screen.getByRole("log", { name: "Conversation" }).textContent ?? "";
    expect(text.split(CLARIFICATIONS[0].question)).toHaveLength(2);
    expect(text.indexOf(CLARIFICATIONS[1].question)).toBeLessThan(text.indexOf(CLARIFICATIONS[0].question));
    expect(screen.queryByRole("group", { name: "Clarifying questions" })).toBeNull();
  });

  it("sends on Enter and keeps Shift+Enter for a new line", async () => {
    postMock.mockResolvedValue({ messages: [msg("1", "candidate", "Is 10:1 read/write right?")], pending: { kind: "reply", partial: "" }, error: null });
    render(<Harness />);
    fireEvent.change(composer(), { target: { value: "Is 10:1 read/write right?" } });
    // Not prevented: the browser inserts the line break.
    expect(fireEvent.keyDown(composer(), { key: "Enter", shiftKey: true })).toBe(true);
    expect(postMock).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(composer(), { key: "Enter" })).toBe(false);
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("url-shortener", "20261219-100000-abcd", {
        thread: "interview",
        action: "say",
        text: "Is 10:1 read/write right?",
      }),
    );
    expect((composer() as HTMLTextAreaElement).value).toBe("");
  });

  it("won't send a message over the limit, and says why", () => {
    render(<Harness />);
    fireEvent.change(composer(), { target: { value: "x".repeat(CANDIDATE_MESSAGE_MAX + 1) } });
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/too long to send/i).textContent).toMatch(/4,001.*4,000/);
    fireEvent.keyDown(composer(), { key: "Enter" });
    expect(postMock).not.toHaveBeenCalled();
  });

  it("shows the interviewer typing until the reply's text arrives, then the text (polling an initial pending reply)", async () => {
    const asked = msg("1", "candidate", "How many reads per second?");
    getMock.mockResolvedValue({ messages: [asked], pending: { kind: "reply", partial: "Let's say 100k reads" }, error: null });
    render(<Harness initial={{ messages: [asked], pending: { kind: "reply", partial: "" }, error: null }} />);
    expect(screen.getByText("Interviewer is typing…")).toBeTruthy();
    await screen.findByText("Let's say 100k reads", undefined, { timeout: 3000 });
    expect(screen.queryByText("Interviewer is typing…")).toBeNull();
    expect(getMock).toHaveBeenCalledWith("url-shortener", "20261219-100000-abcd", "interview", expect.anything());
  });

  it("keeps a pending check-in silent: no typing, and sending stays open", () => {
    render(<Harness initial={{ messages: [], pending: { kind: "checkin", partial: "" }, error: null }} />);
    expect(screen.queryByText("Interviewer is typing…")).toBeNull();
    fireEvent.change(composer(), { target: { value: "Can I use Cassandra?" } });
    expect((composer() as HTMLTextAreaElement).disabled).toBe(false);
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows why a reply failed, without the technical reason, and retries", async () => {
    postMock.mockResolvedValue({ messages: [msg("1", "candidate", "Hello?")], pending: { kind: "reply", partial: "" }, error: null });
    render(
      <Harness
        initial={{
          messages: [msg("1", "candidate", "Hello?")],
          pending: null,
          error: "claude exited with code 1: Invalid API key · Please run /login",
        }}
      />,
    );
    expect(screen.getByText("The interviewer couldn't answer.")).toBeTruthy();
    expect(screen.getByText(/Sign-in needed/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
    expect(document.body.textContent).not.toContain("/login");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("url-shortener", "20261219-100000-abcd", { thread: "interview", action: "retry" }),
    );
  });

  it("asks how it's going", async () => {
    postMock.mockResolvedValue({ messages: [], pending: { kind: "reply", partial: "" }, error: null });
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "How am I doing?" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("url-shortener", "20261219-100000-abcd", {
        thread: "interview",
        action: "say",
        text: "How am I doing so far? What should I focus on next?",
      }),
    );
  });

  it("says the interviewer is still answering when another tab's turn is running, and catches up", async () => {
    postMock.mockRejectedValue(new ApiError("The interviewer is still answering", 409, CONVERSATION_BUSY));
    const other = { messages: [msg("o", "candidate", "From the other tab")], pending: { kind: "reply" as const, partial: "" }, error: null };
    getMock.mockResolvedValue(other);
    render(<Harness />);
    fireEvent.change(composer(), { target: { value: "My question" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(toast).toHaveBeenCalledWith("The interviewer is still answering"));
    await screen.findByText("From the other tab");
    // The message comes back to the composer, to send once the interviewer is done.
    expect((composer() as HTMLTextAreaElement).value).toBe("My question");
  });

  it("toasts a refused request in the candidate's terms, never with the server's technical message", async () => {
    postMock.mockRejectedValueOnce(new ApiError("✖ Invalid input: expected string, received undefined\n  → at text", 400));
    render(<Harness />);
    fireEvent.change(composer(), { target: { value: "Can I shard by user id?" } });
    fireEvent.click(sendButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Couldn't send your message", {
        description: "That wasn't accepted. Reload the page and try again.",
      }),
    );
    expect((composer() as HTMLTextAreaElement).value).toBe("Can I shard by user id?");

    postMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(screen.getByRole("button", { name: CLARIFICATIONS[0].question }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Couldn't ask that question", {
        description: "Couldn't reach the server. Try again in a moment.",
      }),
    );
    expect(JSON.stringify(toast.error.mock.calls)).not.toMatch(/invalid input|fetch/i);
  });

  it("says when the conversation's saved file can't be read: nothing more can be sent, nothing to retry", () => {
    render(<Harness initial={{ messages: [], pending: null, error: CONVERSATION_UNREADABLE }} />);
    expect(screen.getByRole("alert").textContent).toContain(UNREADABLE);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect((composer() as HTMLTextAreaElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: CLARIFICATIONS[0].question }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "How am I doing?" }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).not.toMatch(/conversation-unreadable|corrupt/i);
  });

  it("stops sending once the server says the saved file can't be read, and says so in the candidate's terms", async () => {
    postMock.mockRejectedValue(new ApiError("Corrupt data file data/attempts/x/interview.json: fix or remove it", 500, "corrupt-file"));
    render(<Harness />);
    fireEvent.change(composer(), { target: { value: "Can I shard by user id?" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't send your message", { description: UNREADABLE }));
    expect(screen.getByRole("alert").textContent).toContain(UNREADABLE);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect((composer() as HTMLTextAreaElement).disabled).toBe(true);
    // What was typed is kept.
    expect((composer() as HTMLTextAreaElement).value).toBe("Can I shard by user id?");
  });

  it("without the interviewer, disables the composer and says why; the chips still work", async () => {
    postMock.mockResolvedValue(EMPTY);
    render(<Harness available={false} />);
    expect((composer() as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByText(/The interviewer is unavailable/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: CLARIFICATIONS[0].question }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("url-shortener", "20261219-100000-abcd", {
        thread: "interview",
        action: "clarify",
        index: 0,
      }),
    );
  });

  it("never names the plumbing", async () => {
    const states: ConversationState[] = [
      EMPTY,
      { messages: [msg("1", "candidate", "Hi")], pending: { kind: "reply", partial: "" }, error: null },
      { messages: [msg("1", "candidate", "Hi")], pending: null, error: 'claude CLI not found (tried "claude")' },
      { messages: [msg("1", "candidate", "Hi")], pending: null, error: "timed out after 3 minutes" },
      { messages: [msg("1", "interviewer", "Hello")], pending: null, error: "claude reported an error: model overloaded" },
    ];
    for (const initial of states) {
      for (const available of [true, false]) {
        getMock.mockResolvedValue(initial);
        const { unmount } = render(<Harness initial={initial} available={available} />);
        await act(async () => {});
        expect(document.body.textContent).not.toMatch(/claude|\bmodel\b|\bCLI\b/i);
        unmount();
      }
    }
  });
});
