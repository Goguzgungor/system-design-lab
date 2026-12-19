// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { composerDraftKey } from "@/lib/interview/composer-draft";
import { Composer } from "./composer";

const KEY = composerDraftKey("url-shortener", "20261219-100000-abcd", "interview");
const box = () => screen.getByRole("textbox", { name: "Message the interviewer" }) as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

describe("Composer drafts", () => {
  it("keys a draft by attempt and thread", () => {
    expect(new Set([
      KEY,
      composerDraftKey("url-shortener", "20261219-100000-abcd", "debrief"),
      composerDraftKey("url-shortener", "20261219-110000-efgh", "interview"),
    ]).size).toBe(3);
  });

  it("keeps what is typed in the tab for a reload, says there is a draft, and forgets it once sent", async () => {
    const onSend = vi.fn(async () => true);
    render(<Composer draftKey={KEY} onSend={onSend} />);
    type("I'd shard by user id.");
    expect(sessionStorage.getItem(KEY)).toBe("I'd shard by user id.");
    cleanup();

    // The page loaded again: the draft is back, and the workspace hears there is one (no check-in interrupts it).
    const onDraftChange = vi.fn();
    render(<Composer draftKey={KEY} onSend={onSend} onDraftChange={onDraftChange} />);
    await waitFor(() => expect(box().value).toBe("I'd shard by user id."));
    expect(onDraftChange).toHaveBeenLastCalledWith(true);
    cleanup();

    // Another thread or attempt has its own.
    render(<Composer draftKey={composerDraftKey("url-shortener", "20261219-100000-abcd", "debrief")} onSend={onSend} />);
    expect(box().value).toBe("");
    cleanup();

    render(<Composer draftKey={KEY} onSend={onSend} />);
    await waitFor(() => expect(box().value).toBe("I'd shard by user id."));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("I'd shard by user id."));
    expect(box().value).toBe("");
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("keeps the draft when the message wasn't taken", async () => {
    render(<Composer draftKey={KEY} onSend={async () => false} />);
    type("Is 100M a day the peak?");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(box().value).toBe("Is 100M a day the peak?"));
    expect(sessionStorage.getItem(KEY)).toBe("Is 100M a day the peak?");
  });
});
