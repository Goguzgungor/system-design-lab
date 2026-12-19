// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/attempts-client";
import { getConversationRequest } from "@/lib/api/conversation-client";
import { CONVERSATION_UNREADABLE, type ConversationState } from "@/lib/interview/types";
import { POLL_MS, useConversation } from "./use-conversation";

vi.mock("@/lib/api/conversation-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/conversation-client")>()),
  getConversationRequest: vi.fn(),
  postConversationRequest: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const getMock = vi.mocked(getConversationRequest);

const asked = { id: "1", role: "candidate" as const, text: "How many reads per second?", at: "2026-12-19T10:00:00.000Z" };
const replying = (): ConversationState => ({ messages: [asked], pending: { kind: "reply", partial: "" }, error: null });

function Probe() {
  useConversation("url-shortener", "20261219-100000-abcd", "interview", replying());
  return null;
}
/** Next keeps a page you navigate away from mounted but hidden, with React Activity. */
const Page = ({ hidden }: { hidden: boolean }) => (
  <Activity mode={hidden ? "hidden" : "visible"}>
    <Probe />
  </Activity>
);

let visibility: DocumentVisibilityState = "visible";
function setTabVisibility(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Each read's answer renders before the next read is scheduled: one poll per `act`. */
async function poll(times: number) {
  for (let i = 0; i < times; i++) await advance(POLL_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  getMock.mockReset();
  // A reply that keeps running: each read is a new state, as from the server.
  getMock.mockImplementation(async () => replying());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useConversation polling", () => {
  it("reads while a turn runs, stops while Next keeps the page hidden, and catches up when it is shown", async () => {
    const { rerender } = render(<Page hidden={false} />);
    await poll(3);
    expect(getMock).toHaveBeenCalledTimes(3);

    rerender(<Page hidden />);
    await poll(15);
    expect(getMock).toHaveBeenCalledTimes(3);

    rerender(<Page hidden={false} />);
    // At once on showing, then every 700 ms again.
    await advance(0);
    expect(getMock).toHaveBeenCalledTimes(4);
    await poll(2);
    expect(getMock).toHaveBeenCalledTimes(6);
  });

  it("stops while the tab is in the background and catches up when it is back", async () => {
    render(<Page hidden={false} />);
    await poll(2);
    expect(getMock).toHaveBeenCalledTimes(2);

    act(() => setTabVisibility("hidden"));
    await poll(15);
    expect(getMock).toHaveBeenCalledTimes(2);

    act(() => setTabVisibility("visible"));
    await advance(0);
    expect(getMock).toHaveBeenCalledTimes(3);
    await poll(2);
    expect(getMock).toHaveBeenCalledTimes(5);
  });
});

describe("useConversation with a saved file that can't be read", () => {
  function Shown() {
    const { state } = useConversation("url-shortener", "20261219-100000-abcd", "interview", replying());
    return <p data-testid="error">{state.error ?? ""}</p>;
  }

  it("stops reading at once (retrying won't help) and says the thread can't be read", async () => {
    getMock.mockRejectedValue(new ApiError("Corrupt data file data/x/interview.json: fix or remove it", 500, "corrupt-file"));
    const { getByTestId } = render(<Shown />);
    await poll(1);
    expect(getMock).toHaveBeenCalledTimes(1);
    await advance(60_000);
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(getByTestId("error").textContent).toBe(CONVERSATION_UNREADABLE);
  });

  it("keeps trying, a little later each time, after any other failed read", async () => {
    getMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<Shown />);
    await advance(60_000);
    expect(getMock.mock.calls.length).toBeGreaterThan(3);
  });
});
