// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTES_MIN_HEIGHT, SIDE_SPLIT_KEY } from "@/lib/workspace/side-split";
import { SideSplit } from "./side-split";

/** The panel's height in these tests, as the browser would measure it. */
const HEIGHT = 800;

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const tall = this.dataset.slot === "side-split";
    return { x: 0, y: 0, top: 0, left: 0, right: 300, bottom: tall ? HEIGHT : 0, width: 300, height: tall ? HEIGHT : 0, toJSON() {} } as DOMRect;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const stored = () => JSON.parse(window.localStorage.getItem(SIDE_SPLIT_KEY) ?? "null");

function renderSplit() {
  return render(
    <SideSplit
      interview={<p>The conversation</p>}
      notes={({ collapsed, setCollapsed }) => (
        <div>
          <button type="button" data-notes-toggle onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? "Show notes" : "Hide notes"}
          </button>
          {!collapsed && <textarea aria-label="Requirements" />}
        </div>
      )}
    />,
  );
}

const divider = () => screen.getByRole("separator", { name: "Resize the interview and the notes" });
const interviewPane = () => screen.getByText("The conversation").parentElement!;

describe("SideSplit", () => {
  it("gives the interview 68% of the height by default, with an accessible divider", () => {
    renderSplit();
    const sep = divider();
    expect(sep.getAttribute("aria-orientation")).toBe("horizontal");
    expect(sep.getAttribute("aria-valuenow")).toBe("68");
    expect(sep.getAttribute("aria-valuemin")).toBe(String(Math.round((320 / HEIGHT) * 100)));
    expect(sep.getAttribute("aria-valuemax")).toBe(String(Math.round(100 - (NOTES_MIN_HEIGHT / HEIGHT) * 100)));
    expect(sep.getAttribute("aria-controls")).toBe(interviewPane().id);
    expect(sep.tabIndex).toBe(0);
    expect(interviewPane().style.flexBasis).toBe("68%");
  });

  it("resizes with the arrow keys, and remembers the split", () => {
    renderSplit();
    fireEvent.keyDown(divider(), { key: "ArrowDown" });
    expect(divider().getAttribute("aria-valuenow")).toBe("73");
    expect(interviewPane().style.flexBasis).toBe("73%");
    expect(stored()).toEqual({ interview: 73, notesCollapsed: false });
    fireEvent.keyDown(divider(), { key: "ArrowUp" });
    fireEvent.keyDown(divider(), { key: "ArrowUp" });
    expect(divider().getAttribute("aria-valuenow")).toBe("63");
    expect(stored()).toEqual({ interview: 63, notesCollapsed: false });
  });

  it("stops at the bounds that keep both usable (Home and End)", () => {
    renderSplit();
    fireEvent.keyDown(divider(), { key: "End" });
    expect(divider().getAttribute("aria-valuenow")).toBe(divider().getAttribute("aria-valuemax"));
    fireEvent.keyDown(divider(), { key: "ArrowDown" });
    expect(divider().getAttribute("aria-valuenow")).toBe(divider().getAttribute("aria-valuemax"));
    fireEvent.keyDown(divider(), { key: "Home" });
    expect(divider().getAttribute("aria-valuenow")).toBe(divider().getAttribute("aria-valuemin"));
  });

  it("resizes by dragging the divider, and keeps the size once it is let go", () => {
    renderSplit();
    const sep = divider();
    fireEvent.pointerDown(sep, { button: 0, clientY: 480, pointerId: 1 });
    fireEvent.pointerMove(sep, { clientY: 560, pointerId: 1 });
    expect(sep.getAttribute("aria-valuenow")).toBe("70");
    // Not stored on every move: once, when let go.
    expect(window.localStorage.getItem(SIDE_SPLIT_KEY)).toBeNull();
    fireEvent.pointerUp(sep, { clientY: 560, pointerId: 1 });
    expect(stored()).toEqual({ interview: 70, notesCollapsed: false });
    // A move after letting go does nothing.
    fireEvent.pointerMove(sep, { clientY: 200, pointerId: 1 });
    expect(sep.getAttribute("aria-valuenow")).toBe("70");
  });

  it("goes back to the default on a double-click, choosing no share", () => {
    renderSplit();
    fireEvent.keyDown(divider(), { key: "End" });
    fireEvent.doubleClick(divider());
    expect(divider().getAttribute("aria-valuenow")).toBe("68");
    expect(stored()).toEqual({ notesCollapsed: false });
  });

  it("opens as it was left", () => {
    window.localStorage.setItem(SIDE_SPLIT_KEY, JSON.stringify({ interview: 75, notesCollapsed: false }));
    renderSplit();
    expect(divider().getAttribute("aria-valuenow")).toBe("75");
  });

  it("collapses the notes with one click, giving the interview the whole height, and remembers it", () => {
    const { unmount } = renderSplit();
    fireEvent.click(screen.getByRole("button", { name: "Hide notes" }));
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Requirements" })).toBeNull();
    expect(interviewPane().style.flexGrow).toBe("1");
    // Collapsing chooses no share: the default stays the default.
    expect(stored()).toEqual({ notesCollapsed: true });

    unmount();
    renderSplit();
    expect(screen.getByRole("button", { name: "Show notes" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show notes" }));
    // Back at the split it had.
    expect(divider().getAttribute("aria-valuenow")).toBe("68");
    expect(stored()).toEqual({ notesCollapsed: false });
  });

  it("keeps a share the candidate chose (under the earlier default, say) through a collapse", () => {
    window.localStorage.setItem(SIDE_SPLIT_KEY, JSON.stringify({ interview: 60, notesCollapsed: false }));
    renderSplit();
    expect(divider().getAttribute("aria-valuenow")).toBe("60");
    fireEvent.click(screen.getByRole("button", { name: "Hide notes" }));
    expect(stored()).toEqual({ interview: 60, notesCollapsed: true });
    fireEvent.click(screen.getByRole("button", { name: "Show notes" }));
    expect(divider().getAttribute("aria-valuenow")).toBe("60");
  });

  it("collapses and shows the notes with Enter on the divider, as other resizable panels do", () => {
    renderSplit();
    fireEvent.keyDown(divider(), { key: "Enter" });
    expect(stored()).toEqual({ notesCollapsed: true });
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("moves keyboard focus to the Show button when Enter collapses, and back to the divider when it is shown again", () => {
    renderSplit();
    divider().focus();
    fireEvent.keyDown(divider(), { key: "Enter" });
    const show = screen.getByRole("button", { name: "Show notes" });
    expect(document.activeElement).toBe(show);
    fireEvent.click(show);
    expect(document.activeElement).toBe(divider());
  });

  it("leaves focus alone when the notes are collapsed and shown with the mouse", () => {
    renderSplit();
    fireEvent.click(screen.getByRole("button", { name: "Hide notes" }));
    fireEvent.click(screen.getByRole("button", { name: "Show notes" }));
    expect(document.activeElement).not.toBe(divider());
  });

  it("follows a change made in another workspace of the tab (one Next keeps hidden)", () => {
    renderSplit();
    act(() => {
      window.localStorage.setItem(SIDE_SPLIT_KEY, JSON.stringify({ interview: 45, notesCollapsed: false }));
      window.dispatchEvent(new StorageEvent("storage", { key: SIDE_SPLIT_KEY }));
    });
    expect(divider().getAttribute("aria-valuenow")).toBe("45");
  });
});
