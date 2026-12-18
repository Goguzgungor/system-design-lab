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
