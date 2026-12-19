// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/attempts-client";
import { getConversationRequest } from "@/lib/api/conversation-client";
import type { ChatMessage, ConversationState } from "@/lib/interview/types";
import { REVIEW_SECTIONS } from "@/lib/review/sections";
import { InterviewTranscript, LiveInterviewTranscript } from "./interview-transcript";
import { ReviewNav } from "./review-nav";

vi.mock("@/lib/api/conversation-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/conversation-client")>()),
  getConversationRequest: vi.fn(),
  postConversationRequest: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = "2026-12-19T10:00:00.000Z";
const msg = (id: string, role: ChatMessage["role"], text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  role,
  text,
  at,
  ...extra,
});

const THREAD: ChatMessage[] = [
  msg("1", "candidate", "How much traffic should we plan for?", { kind: "clarification", clarification: 0 }),
  msg("2", "interviewer", "About 100 million new links per day.", { kind: "clarification", clarification: 0 }),
  msg("3", "candidate", "I'd rather hash the long URL than use a counter."),
  msg("4", "interviewer", "Fair. What happens on a **collision**?"),
  msg("5", "interviewer", "Have you thought about the read path?", { kind: "checkin" }),
];

describe("InterviewTranscript", () => {
  it("lists the interview, oldest first, read-only, without the problem statement", () => {
    render(<InterviewTranscript messages={THREAD} />);
    const section = screen.getByRole("region", { name: "Interview" });
    const items = within(section).getAllByRole("article");
    expect(items.map((i) => i.getAttribute("aria-label"))).toEqual(["Clarifying question", "You", "Interviewer", "Interviewer"]);
    expect(items[1].textContent).toContain("I'd rather hash the long URL than use a counter.");
    // The interviewer's Markdown is rendered.
    expect(within(items[2]).getByText("collision").tagName).toBe("STRONG");
    expect(items[3].textContent).toMatch(/checking in/);
    expect(within(section).queryByRole("textbox")).toBeNull();
    expect(within(section).queryByRole("button")).toBeNull();
    expect(section.textContent).not.toMatch(/Problem/);
  });

  it("shows an authored clarifying question and its answer compactly, as one item", () => {
    render(<InterviewTranscript messages={THREAD} />);
    const clarification = screen.getByRole("article", { name: "Clarifying question" });
    expect(clarification.textContent).toContain("How much traffic should we plan for?");
    expect(clarification.textContent).toContain("About 100 million new links per day.");
    expect(screen.getAllByText("How much traffic should we plan for?")).toHaveLength(1);
  });

  it("shows a clarification whose answer is missing on its own", () => {
    render(<InterviewTranscript messages={[msg("1", "candidate", "Do links expire?", { kind: "clarification", clarification: 1 })]} />);
    expect(screen.getByRole("article", { name: "Clarifying question" }).textContent).toContain("Do links expire?");
  });

  it("is hidden when nothing was said", () => {
    const { container } = render(<InterviewTranscript messages={[]} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("ReviewNav", () => {
  it("has an Interview entry right after the evaluation", () => {
    expect(REVIEW_SECTIONS.map((s) => s.id).slice(0, 2)).toEqual(["evaluation", "interview"]);
    render(<ReviewNav attemptId="20261219-100000-abcd" />);
    const link = screen.getByRole("link", { name: "Interview" });
    expect(link.getAttribute("href")).toBe("#interview-20261219-100000-abcd");
  });

  it("leaves out the entry of a section the page doesn't show", () => {
    render(<ReviewNav attemptId="20261219-100000-abcd" omit={["interview"]} />);
    expect(screen.queryByRole("link", { name: "Interview" })).toBeNull();
    expect(screen.getByRole("link", { name: "Evaluation" })).toBeTruthy();
  });
});

describe("LiveInterviewTranscript", () => {
  const getMock = vi.mocked(getConversationRequest);
  const ASKED = msg("6", "candidate", "Should the redirect be a 301 or a 302?");
  const ANSWER = msg("7", "interviewer", "A 302 keeps the analytics.");
  const replying: ConversationState = { messages: [...THREAD, ASKED], pending: { kind: "reply", partial: "A 3" }, error: null };
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it("follows a reply still running when the attempt was finished, until it is stored, then stops reading", async () => {
    vi.useFakeTimers();
    getMock.mockReset();
    getMock.mockResolvedValueOnce({ ...replying }).mockResolvedValue({ messages: [...THREAD, ASKED, ANSWER], pending: null, error: null });
    render(<LiveInterviewTranscript slug="url-shortener" attemptId="20261219-100000-abcd" initial={replying} />);
    const log = () => screen.getByRole("log", { name: "Interview transcript" });
    expect(log().textContent).toContain(ASKED.text);
    expect(screen.getByText(/The interviewer is still replying/)).toBeTruthy();

    await advance(700);
    await advance(700);
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(getMock).toHaveBeenCalledWith("url-shortener", "20261219-100000-abcd", "interview", expect.anything());
    expect(log().textContent).toContain(ANSWER.text);
    expect(screen.queryByText(/The interviewer is still replying/)).toBeNull();

    await advance(30_000);
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it("reads nothing when no reply is running", async () => {
    vi.useFakeTimers();
    getMock.mockReset();
    render(<LiveInterviewTranscript slug="url-shortener" attemptId="20261219-100000-abcd" initial={{ messages: THREAD, pending: null, error: null }} />);
    await advance(30_000);
    expect(getMock).not.toHaveBeenCalled();
  });

  it("stops reading when the saved file can't be read", async () => {
    vi.useFakeTimers();
    getMock.mockReset();
    getMock.mockRejectedValue(new ApiError("Corrupt data file x: fix or remove it", 500, "corrupt-file"));
    render(<LiveInterviewTranscript slug="url-shortener" attemptId="20261219-100000-abcd" initial={replying} />);
    await advance(30_000);
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("log", { name: "Interview transcript" }).textContent).toContain(ASKED.text);
  });
});
