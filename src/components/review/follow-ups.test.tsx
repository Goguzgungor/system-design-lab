import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { FollowUp } from "@/lib/evaluation/types";
import { FollowUps, GradedAnswer } from "./follow-ups";

const followUps: FollowUp[] = [
  { index: 0, question: "How do you handle a hot key?" },
  {
    index: 1,
    question: "What happens when the cache fails?",
    answer: "Reads fall through to the database.",
    grade: { score: 3, feedback: "Right, but mention a stampede.", idealAnswer: "Fall through with request coalescing." },
    answeredAt: "2026-12-18T10:05:00.000Z",
  },
];

const render = (items: FollowUp[] = followUps) =>
  renderToStaticMarkup(
    <FollowUps slug="url-shortener" attemptId="20261218-100657-dlmu" sessionId="session-1" followUps={items} />,
  );

describe("FollowUps", () => {
  it("asks each unanswered question with an answer box and a submit button (disabled while empty)", () => {
    const html = render();
    expect(html).toContain("How do you handle a hot key?");
    expect(html).toMatch(/<textarea[^>]*>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Submit answer<\/button>/);
  });

  it("collapses answered questions to the question and the grade", () => {
    const html = render();
    expect(html).toContain("What happens when the cache fails?");
    expect(html).toMatch(/aria-expanded="false"/);
    expect(html).toContain("3/4");
    expect(html).toContain("Solid");
    expect(html).not.toContain("Right, but mention a stampede.");
    // Only the unanswered question has an answer box.
    expect(html.match(/<textarea/g)).toHaveLength(1);
  });

  it("renders nothing without follow-up questions", () => {
    expect(render([])).toBe("");
  });

  const startedAt = "2026-12-18T10:06:00.000Z";
  const submitButton = (html: string) => html.match(/<button[^>]*type="submit"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";

  it("shows an answer being graded (say, after a reload) as grading: read-only, and no submit offered", () => {
    const html = render([
      { index: 0, question: "How do you handle a hot key?", grading: { status: "running", answer: "Shard the key.", startedAt } },
    ]);
    expect(html).toMatch(/<textarea[^>]*readOnly=""[^>]*>Shard the key.<\/textarea>/);
    expect(submitButton(html)).toMatch(/disabled=""/);
    expect(html).toContain("Grading your answer…");
    expect(html).not.toContain("Couldn&#x27;t grade");
  });

  it("shows a failed grading with its reason, and the answer ready to submit again", () => {
    const html = render([
      {
        index: 0,
        question: "How do you handle a hot key?",
        grading: { status: "error", answer: "Shard the key.", startedAt, error: "The server restarted while your answer was being graded. Try again." },
      },
    ]);
    expect(html).toMatch(/role="alert"[\s\S]*Couldn&#x27;t grade your answer: The server restarted while your answer was being graded/);
    expect(html).toMatch(/<textarea(?![^>]*readOnly)[^>]*>Shard the key.<\/textarea>/);
    expect(submitButton(html)).not.toMatch(/disabled=""/);
    expect(html).not.toContain("Grading your answer…");
  });

  it("shows a new answer to a graded question being graded in place of the collapsed grade", () => {
    const html = render([{ ...followUps[1], grading: { status: "running", answer: "With coalescing.", startedAt } }]);
    expect(html).toMatch(/<textarea[^>]*readOnly=""[^>]*>With coalescing.<\/textarea>/);
    expect(submitButton(html)).toMatch(/disabled=""[\s\S]*Submit new answer/);
    expect(html).not.toMatch(/aria-expanded/);
    // Still answered: the previous grade counts until the new one replaces it.
    expect(html).toContain("1 of 1 answered");
  });

  it("shows a failed new answer to a graded question with the reason and a way back to the grade", () => {
    const html = render([
      { ...followUps[1], grading: { status: "error", answer: "With coalescing.", startedAt, error: "boom" } },
    ]);
    expect(html).toContain("Couldn&#x27;t grade your answer: boom");
    expect(html).toMatch(/<textarea[^>]*>With coalescing.<\/textarea>/);
    expect(html).toMatch(/<button[^>]*>Cancel<\/button>/);
  });
});

describe("GradedAnswer", () => {
  const graded = {
    ...followUps[1],
    answer: "Fall through.\n*Not* markdown to me.",
    grade: { score: 2 as const, feedback: "Missing:\n\n- a **stampede** guard", idealAnswer: "Use `singleflight`." },
  };
  const html = renderToStaticMarkup(<GradedAnswer followUp={graded} onAnswerAgain={() => {}} />);

  it("renders the feedback and the ideal answer as Markdown, the candidate's answer as typed", () => {
    expect(html).toMatch(/<li[^>]*>a <strong[^>]*>stampede<\/strong> guard<\/li>/);
    expect(html).toMatch(/<code[^>]*>singleflight<\/code>/);
    expect(html).toContain("*Not* markdown to me.");
  });

  it("offers to answer the question again", () => {
    expect(html).toMatch(/<button[^>]*>Answer again<\/button>/);
  });
});
