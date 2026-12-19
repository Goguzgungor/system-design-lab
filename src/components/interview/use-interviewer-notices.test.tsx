// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/lib/interview/types";
import { useInterviewerNotices } from "./use-interviewer-notices";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const msg = (id: string, role: ChatMessage["role"], text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  role,
  text,
  at: "2026-12-19T10:00:00.000Z",
  ...extra,
});
const hello = msg("1", "interviewer", "Hello");

function setup(inView: boolean, initial: ChatMessage[] = [hello]) {
  const onOpen = vi.fn();
  const view = { inView };
  const hook = renderHook(
    ({ messages }) => useInterviewerNotices({ key: "a", messages, inView: () => view.inView, onOpen }),
    { initialProps: { messages: initial } },
  );
  return { ...hook, onOpen, view };
}

beforeEach(() => {
  toast.mockReset();
  toast.dismiss.mockReset();
});
afterEach(cleanup);

describe("useInterviewerNotices", () => {
  it("doesn't tell about the messages the page opened with", () => {
    const { result } = setup(false);
    expect(toast).not.toHaveBeenCalled();
    expect(result.current.unseen).toBeNull();
  });

  it("tells about a new message out of view, with its opening and Open, until it is seen", () => {
    const { result, rerender, onOpen } = setup(false);
    const checkIn = msg("2", "interviewer", "**Why** a single database? " + "x".repeat(200), { kind: "checkin" });
    rerender({ messages: [hello, checkIn] });
    expect(result.current.unseen).toBe("2");
    const [title, options] = toast.mock.calls[0];
    expect(title).toMatch(/^Interviewer: Why a single database\? x+…$/);
    expect(title.length).toBeLessThanOrEqual("Interviewer: ".length + 121);
    // "Open" shows the message and marks it seen.
    act(() => options.action.onClick());
    expect(onOpen).toHaveBeenCalledWith("2");
    expect(result.current.unseen).toBeNull();
    expect(toast.dismiss).toHaveBeenCalled();
  });

  it("stays quiet for a message in view, and for the answers to the candidate's own chips", () => {
    const { result, rerender, view } = setup(true);
    rerender({ messages: [hello, msg("2", "interviewer", "Sure.")] });
    view.inView = false;
    rerender({
      messages: [
        hello,
        msg("2", "interviewer", "Sure."),
        msg("3", "candidate", "Do links expire?", { kind: "clarification", clarification: 1 }),
        msg("4", "interviewer", "Not by default.", { kind: "clarification", clarification: 1 }),
      ],
    });
    expect(toast).not.toHaveBeenCalled();
    expect(result.current.unseen).toBeNull();
  });

  it("reuses one notification and keeps the first unseen message", () => {
    const { result, rerender } = setup(false);
    rerender({ messages: [hello, msg("2", "interviewer", "One")] });
    rerender({ messages: [hello, msg("2", "interviewer", "One"), msg("3", "interviewer", "Two")] });
    expect(toast).toHaveBeenCalledTimes(2);
    expect(toast.mock.calls[0][1].id).toBe(toast.mock.calls[1][1].id);
    expect(result.current.unseen).toBe("2");
  });
});
