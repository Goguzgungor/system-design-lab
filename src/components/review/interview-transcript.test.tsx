// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ChatMessage } from "@/lib/interview/types";
import { REVIEW_SECTIONS } from "@/lib/review/sections";
import { InterviewTranscript } from "./interview-transcript";
import { ReviewNav } from "./review-nav";

afterEach(cleanup);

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
