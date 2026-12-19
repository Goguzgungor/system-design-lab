// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getConversationRequest, postConversationRequest } from "@/lib/api/conversation-client";
import { getEvaluationStateRequest, getEvaluatorStatusRequest, startEvaluationRequest } from "@/lib/api/evaluation-client";
import type { EvaluationSummary } from "@/lib/attempts/types";
import { evaluationResult } from "@/lib/evaluation/__fixtures__/evaluation-result";
import type { EvaluationState } from "@/lib/evaluation/types";
import type { ChatMessage, ConversationState } from "@/lib/interview/types";
import { DebriefPanel } from "./debrief-panel";
import { EvaluationPanel } from "./evaluation-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }) }));
vi.mock("@/lib/api/evaluation-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/evaluation-client")>()),
  getEvaluatorStatusRequest: vi.fn(),
  getEvaluationStateRequest: vi.fn(),
  startEvaluationRequest: vi.fn(),
}));
vi.mock("@/lib/api/conversation-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/conversation-client")>()),
  getConversationRequest: vi.fn(),
  postConversationRequest: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));

const SLUG = "url-shortener";
const ID = "20261219-100000-abcd";
const startMock = vi.mocked(startEvaluationRequest);
const postMock = vi.mocked(postConversationRequest);

const startedAt = "2026-12-19T10:00:00.000Z";
const done: EvaluationSummary = { status: "done", startedAt, finishedAt: "2026-12-19T10:01:00.000Z", score: 64, verdict: "hire" };
const running: EvaluationSummary = { status: "running", startedAt: "2026-12-19T10:20:00.000Z" };
const EVALUATED: EvaluationState = { summary: done, result: evaluationResult() };

const later = "2026-12-19T10:10:00.000Z";
const msg = (id: string, role: ChatMessage["role"], text: string, at = later): ChatMessage => ({ id, role, text, at });
const DISPUTE = msg("d1", "candidate", "You said I have no replication, but my notes say Postgres with a hot standby.");
const REPLY = msg("d2", "interviewer", "You're right, your notes do say that.");
const EMPTY: ConversationState = { messages: [], pending: null, error: null };

function Page({ state = EVALUATED, debrief = EMPTY }: { state?: EvaluationState; debrief?: ConversationState }) {
  return (
    <EvaluationPanel
      slug={SLUG}
      attemptId={ID}
      state={state}
      settings={{ evaluatorModel: "sonnet", feedbackLanguage: "en" }}
      timeoutMs={600_000}
      empty={false}
      debrief={<DebriefPanel slug={SLUG} attemptId={ID} initial={debrief} />}
    >
      <p>FOLLOW-UPS SLOT</p>
    </EvaluationPanel>
  );
}

const debriefRegion = () => screen.queryByRole("region", { name: "Discuss with the interviewer" });
const reevaluate = () => screen.queryByRole("button", { name: "Re-evaluate with this discussion" });

beforeEach(() => {
  vi.mocked(getEvaluatorStatusRequest).mockResolvedValue({ available: true, version: "9.9.9" });
  vi.mocked(getEvaluationStateRequest).mockResolvedValue({ ...EVALUATED, summary: running });
  vi.mocked(getConversationRequest).mockResolvedValue(EMPTY);
  startMock.mockReset();
  postMock.mockReset();
});
afterEach(() => {
  cleanup();
  // jsdom has no scrollIntoView; a test that watches it stubs it.
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

describe("DebriefPanel", () => {
  it("is hidden until there is an evaluation to discuss", () => {
    render(<Page state={{ summary: null }} />);
    expect(debriefRegion()).toBeNull();
    cleanup();
    // A finished run whose result can't be read has nothing to discuss either.
    render(<Page state={{ summary: done }} />);
    expect(debriefRegion()).toBeNull();
  });

  it("shows under the evaluation, says a gap or a score can be challenged, and has a box to write in", () => {
    render(<Page />);
    const region = debriefRegion()!;
    expect(region.textContent).toMatch(/challenge a gap or a score/i);
    expect(within(region).getByRole("textbox", { name: "Message the interviewer" })).toBeTruthy();
    const evaluation = screen.getByRole("region", { name: "Interviewer evaluation" });
    expect(evaluation.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("sends what the candidate writes to the debrief thread", async () => {
    postMock.mockResolvedValue({ messages: [DISPUTE], pending: { kind: "reply", partial: "" }, error: null });
    render(<Page />);
    const box = within(debriefRegion()!).getByRole("textbox", { name: "Message the interviewer" });
    fireEvent.change(box, { target: { value: DISPUTE.text } });
    fireEvent.click(within(debriefRegion()!).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(postMock).toHaveBeenCalledWith(SLUG, ID, { thread: "debrief", action: "say", text: DISPUTE.text }));
    expect(debriefRegion()!.textContent).toContain(DISPUTE.text);
  });

  it("offers to re-evaluate only once the interviewer has replied", () => {
    render(<Page debrief={{ messages: [DISPUTE], pending: { kind: "reply", partial: "You're" }, error: null }} />);
    expect(reevaluate()).toBeNull();
    cleanup();
    render(<Page debrief={{ messages: [DISPUTE, REPLY], pending: null, error: null }} />);
    expect(reevaluate()).toBeTruthy();
    expect(debriefRegion()!.textContent).toContain(REPLY.text);
  });

  it("re-evaluates through the evaluation's own start, confirming first, and the evaluation shows the run", async () => {
    startMock.mockResolvedValue(running);
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled(this);
    };
    render(<Page debrief={{ messages: [DISPUTE, REPLY], pending: null, error: null }} />);
    await waitFor(() => expect((reevaluate() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(reevaluate()!);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toMatch(/Re-evaluate with this discussion\?/);
    expect(dialog.textContent).toMatch(/reads this discussion too/);
    expect(startMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Re-evaluate" }));
    await waitFor(() => expect(startMock).toHaveBeenCalledWith(SLUG, ID));
    // The evaluation panel follows the new run, brought into view as it shrinks to its running state; the
    // discussion stays, on hold.
    await screen.findByText(/reviewing your attempt/i);
    expect(scrolled).toHaveBeenCalledWith(screen.getByRole("region", { name: "Interviewer evaluation" }));
    expect(debriefRegion()!.textContent).toContain(REPLY.text);
    expect((within(debriefRegion()!).getByRole("textbox", { name: "Message the interviewer" }) as HTMLTextAreaElement).disabled).toBe(true);
    expect(debriefRegion()!.textContent).toMatch(/continues when it's done/);
    expect(reevaluate()).toBeNull();
  });

  it("holds “Run again” and “Re-evaluate” while the interviewer is replying, says why, and frees them once it replied", async () => {
    const FOLLOW_UP = msg("d3", "candidate", "And the cache: my notes say write-through.");
    const ANSWER = msg("d4", "interviewer", "Yes, write-through is there.");
    const replying: ConversationState = { messages: [DISPUTE, REPLY, FOLLOW_UP], pending: { kind: "reply", partial: "" }, error: null };
    let settled = false;
    vi.mocked(getConversationRequest).mockImplementation(async () =>
      settled ? { messages: [DISPUTE, REPLY, FOLLOW_UP, ANSWER], pending: null, error: null } : replying,
    );
    render(<Page debrief={replying} />);
    const runAgain = () => screen.getByRole("button", { name: "Run again" });
    const WHY = /Wait for the interviewer's reply: a new evaluation reads the whole discussion/;

    await waitFor(() => expect(runAgain().getAttribute("aria-disabled")).toBe("true"));
    expect(reevaluate()!.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(runAgain());
    fireEvent.click(reevaluate()!);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(startMock).not.toHaveBeenCalled();
    // Why, on hover (they stay focusable so it can be read).
    fireEvent.pointerEnter(runAgain(), { pointerType: "mouse" });
    fireEvent.mouseEnter(runAgain());
    fireEvent.pointerMove(runAgain(), { pointerType: "mouse" });
    fireEvent.mouseMove(runAgain());
    expect((await screen.findByText(WHY, {}, { timeout: 2000 })).textContent).toMatch(WHY);

    settled = true;
    await waitFor(() => expect(debriefRegion()!.textContent).toContain(ANSWER.text), { timeout: 3000 });
    await waitFor(() => expect(runAgain().getAttribute("aria-disabled")).toBeNull());
    expect((runAgain() as HTMLButtonElement).disabled).toBe(false);
    expect(reevaluate()!.getAttribute("aria-disabled")).toBeNull();
  });

  it("says the evaluation already reads the discussion when it ran after the last reply", () => {
    const after = { ...EVALUATED, summary: { ...done, startedAt: "2026-12-19T10:15:00.000Z" } };
    render(<Page state={after} debrief={{ messages: [DISPUTE, REPLY], pending: null, error: null }} />);
    expect(reevaluate()).toBeNull();
    expect(debriefRegion()!.textContent).toMatch(/evaluation above includes this discussion/i);
  });
});
