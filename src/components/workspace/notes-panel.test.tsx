// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NoteSection } from "@/lib/attempts/types";
import { NotesPanel } from "./notes-panel";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn() }) }));

afterEach(cleanup);

const notes: Record<NoteSection, string> = { requirements: "Shorten links", estimation: "", api: "", dataModel: "", deepDives: "" };

function Harness({ initiallyCollapsed = false }: { initiallyCollapsed?: boolean }) {
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);
  return <NotesPanel notes={notes} onChange={() => {}} collapsed={collapsed} onCollapsedChange={setCollapsed} />;
}

const textarea = (name: string) => screen.queryByRole("textbox", { name });

describe("NotesPanel collapse", () => {
  it("collapses to its tab strip with one click, and shows again", () => {
    render(<Harness />);
    expect(textarea("Requirements")).not.toBeNull();
    const hide = screen.getByRole("button", { name: "Hide notes" });
    expect(hide.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(hide);
    expect(textarea("Requirements")).toBeNull();
    // The tab strip stays.
    expect(screen.getAllByRole("tab")).toHaveLength(5);
    const show = screen.getByRole("button", { name: "Show notes" });
    expect(show.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(show);
    expect(textarea("Requirements")).not.toBeNull();
  });

  it("shows the notes again when a tab is picked while collapsed, at that tab", () => {
    render(<Harness initiallyCollapsed />);
    expect(textarea("Requirements")).toBeNull();
    // Base UI's tabs select on mouse down; a click follows.
    const api = screen.getByRole("tab", { name: "API Design" });
    fireEvent.mouseDown(api);
    fireEvent.click(api);
    expect(textarea("API Design")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Hide notes" })).toBeTruthy();
  });

  it("has no collapse button where it can't collapse", () => {
    render(<NotesPanel notes={notes} onChange={() => {}} />);
    expect(screen.queryByRole("button", { name: /notes/ })).toBeNull();
    expect(textarea("Requirements")).not.toBeNull();
  });
});
