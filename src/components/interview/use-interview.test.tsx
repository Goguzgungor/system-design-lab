// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/attempts-client";
import { getConversationRequest, postConversationRequest } from "@/lib/api/conversation-client";
import { getSettingsRequest } from "@/lib/api/evaluation-client";
import type { Settings } from "@/lib/settings";
import { CHECK_IN_INTERVALS, CHECK_IN_TICK_MS } from "@/lib/interview/checkin-policy";
import type { ConversationState } from "@/lib/interview/types";
import { POLL_MS } from "./use-conversation";
import { useInterview } from "./use-interview";

vi.mock("@/lib/api/conversation-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/conversation-client")>()),
  getConversationRequest: vi.fn(),
  postConversationRequest: vi.fn(),
}));
vi.mock("@/lib/api/evaluation-client", () => ({ getSettingsRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const getMock = vi.mocked(getConversationRequest);
const postMock = vi.mocked(postConversationRequest);
const settingsMock = vi.mocked(getSettingsRequest);

const { firstAfterMs, gapMs } = CHECK_IN_INTERVALS.frequent;
const EMPTY: ConversationState = { messages: [], pending: null, error: null };
const CHECKING_IN: ConversationState = { messages: [], pending: { kind: "checkin", partial: "" }, error: null };
const CHECK_IN = { thread: "interview", action: "checkin" };

/** What the hook reads from the workspace; tests change it between ticks. */
let page: { work: string; closed: boolean; conflicted: boolean };
let visibility: DocumentVisibilityState;

function Probe() {
  useInterview({
    slug: "url-shortener",
    attemptId: "20261219-100000-abcd",
    initial: EMPTY,
    checkIns: "frequent",
    interviewerReady: true,
    work: () => page.work,
    save: async () => {},
    closed: () => page.closed,
    conflicted: () => page.conflicted,
    paused: () => false,
    revealed: () => [],
    reveal: () => {},
  });
  return null;
}
/** Next keeps a page you navigate away from mounted but hidden, with React Activity. */
const Page = ({ hidden = false }: { hidden?: boolean }) => (
  <Activity mode={hidden ? "hidden" : "visible"}>
    <Probe />
  </Activity>
);

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Runs the check-in ticks up to `ms` after opening, one per `act` so each answer renders. */
async function ticksUntil(ms: number) {
  const ticks = Math.floor(ms / CHECK_IN_TICK_MS) - Math.floor((Date.now() - openedAt) / CHECK_IN_TICK_MS);
  for (let i = 0; i < ticks; i++) await advance(CHECK_IN_TICK_MS);
}
const checkIns = () => postMock.mock.calls.filter(([, , body]) => body.action === "checkin").length;
let openedAt: number;

beforeEach(() => {
  vi.useFakeTimers();
  openedAt = Date.now();
  page = { work: "opened", closed: false, conflicted: false };
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  getMock.mockReset();
  postMock.mockReset();
  settingsMock.mockReset();
  getMock.mockImplementation(async () => ({ ...EMPTY }));
  settingsMock.mockResolvedValue({ checkIns: "frequent" } as Settings);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useInterview check-ins", () => {
  it("checks in once the work changed and the first interval passed", async () => {
    postMock.mockResolvedValue(CHECKING_IN);
    render(<Page />);
    page.work = "drew a load balancer";
    await ticksUntil(firstAfterMs - CHECK_IN_TICK_MS);
    expect(checkIns()).toBe(0);
    await ticksUntil(firstAfterMs);
    expect(postMock).toHaveBeenCalledWith("url-shortener", "20261219-100000-abcd", CHECK_IN);
    expect(checkIns()).toBe(1);
  });

  it("does nothing while Next keeps the page hidden, and ticks again once it is shown", async () => {
    postMock.mockResolvedValue(CHECKING_IN);
    const { rerender } = render(<Page />);
    page.work = "drew a load balancer";
    rerender(<Page hidden />);
    await advance(firstAfterMs * 5);
    expect(checkIns()).toBe(0);

    rerender(<Page />);
    await advance(CHECK_IN_TICK_MS);
    expect(checkIns()).toBe(1);
  });

  it("does nothing while the tab is in the background", async () => {
    render(<Page />);
    page.work = "drew a load balancer";
    visibility = "hidden";
    await ticksUntil(firstAfterMs * 5);
    expect(checkIns()).toBe(0);
  });

  it("does nothing on a finished attempt", async () => {
    render(<Page />);
    page.work = "drew a load balancer";
    page.closed = true;
    await ticksUntil(firstAfterMs * 5);
    expect(checkIns()).toBe(0);
  });

  it("does nothing while the drawing is changed in another tab", async () => {
    render(<Page />);
    page.work = "drew a load balancer";
    page.conflicted = true;
    await ticksUntil(firstAfterMs * 5);
    expect(checkIns()).toBe(0);
    page.conflicted = false;
    postMock.mockResolvedValue(CHECKING_IN);
    await advance(CHECK_IN_TICK_MS);
    expect(checkIns()).toBe(1);
  });
});

describe("useInterview check-in memory", () => {
  it("records a check-in the server took: none again until the gap passed and the work changed again", async () => {
    postMock.mockResolvedValue(CHECKING_IN);
    render(<Page />);
    page.work = "drew a load balancer";
    await ticksUntil(firstAfterMs);
    expect(checkIns()).toBe(1);
    // The check-in ends silently.
    await advance(POLL_MS);

    // The work as the interviewer read it: nothing new to look at, however long.
    await ticksUntil(firstAfterMs + gapMs * 3);
    expect(checkIns()).toBe(1);

    page.work = "added a cache";
    await advance(CHECK_IN_TICK_MS);
    expect(checkIns()).toBe(2);
  });

  it("waits the gap after a check-in the server took, even with new work", async () => {
    postMock.mockResolvedValue(CHECKING_IN);
    render(<Page />);
    page.work = "drew a load balancer";
    await ticksUntil(firstAfterMs);
    await advance(POLL_MS);
    page.work = "added a cache";
    await ticksUntil(firstAfterMs + gapMs - CHECK_IN_TICK_MS);
    expect(checkIns()).toBe(1);
    await ticksUntil(firstAfterMs + gapMs);
    expect(checkIns()).toBe(2);
  });

  it("doesn't record a check-in the server skipped: it is asked for again at the next tick", async () => {
    // The candidate's message is unanswered (its reply failed): the server starts no check-in.
    postMock.mockResolvedValue({ ...EMPTY });
    render(<Page />);
    page.work = "drew a load balancer";
    await ticksUntil(firstAfterMs);
    expect(checkIns()).toBe(1);
    await advance(CHECK_IN_TICK_MS);
    expect(checkIns()).toBe(2);
  });

  it("doesn't record a check-in the server refused as busy", async () => {
    postMock.mockRejectedValueOnce(new ApiError("The interviewer is still answering", 409, "conversation-busy"));
    postMock.mockResolvedValue(CHECKING_IN);
    render(<Page />);
    page.work = "drew a load balancer";
    await ticksUntil(firstAfterMs);
    expect(checkIns()).toBe(1);
    await advance(CHECK_IN_TICK_MS);
    expect(checkIns()).toBe(2);
  });

  it("stops checking in once the conversation's saved file can't be read", async () => {
    postMock.mockRejectedValue(new ApiError("Corrupt data file data/x/interview.json: fix or remove it", 500, "corrupt-file"));
    render(<Page />);
    page.work = "drew a load balancer";
    await ticksUntil(firstAfterMs);
    expect(checkIns()).toBe(1);
    for (const work of ["added a cache", "added a queue", "added replicas"]) {
      page.work = work;
      await advance(gapMs + CHECK_IN_TICK_MS);
    }
    expect(checkIns()).toBe(1);
  });

  it("asks once at a time: no second check-in while the first is on its way", async () => {
    let answer: (state: ConversationState) => void = () => {};
    postMock.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    render(<Page />);
    page.work = "drew a load balancer";
    await ticksUntil(firstAfterMs + CHECK_IN_TICK_MS * 3);
    expect(checkIns()).toBe(1);
    await act(async () => answer({ ...EMPTY }));
    await advance(CHECK_IN_TICK_MS);
    expect(checkIns()).toBe(2);
  });
});
