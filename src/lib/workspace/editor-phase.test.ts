import { describe, expect, it, vi } from "vitest";
import { createEditorPhase } from "./editor-phase";

describe("createEditorPhase", () => {
  it("ignores changes until the editor asks for its scene, then takes the first one as the baseline", () => {
    const phase = createEditorPhase();
    const signature = vi.fn(() => "s1");
    expect(phase.change(signature)).toBe("ignore");
    expect(signature).not.toHaveBeenCalled();

    phase.opening();
    expect(phase.change(() => "s1")).toBe("baseline");
    expect(phase.change(() => "s1")).toBe("unchanged");
    expect(phase.change(() => "s2")).toBe("changed");
    expect(phase.change(() => "s2")).toBe("unchanged");
  });

  it("after hiding, ignores the emptied scene and takes the reopened one as the new baseline", () => {
    const phase = createEditorPhase();
    phase.opening();
    phase.change(() => "drawing");
    phase.change(() => "drawing+box");

    phase.hidden();
    // Excalidraw swaps in an empty scene when its editor unmounts: never a change to save.
    expect(phase.change(() => "empty")).toBe("ignore");

    phase.opening();
    expect(phase.change(() => "drawing+box")).toBe("baseline");
    expect(phase.change(() => "drawing+box")).toBe("unchanged");
    expect(phase.change(() => "drawing+box+arrow")).toBe("changed");
  });

  it("hiding before the scene opened keeps waiting", () => {
    const phase = createEditorPhase();
    phase.opening();
    phase.hidden();
    expect(phase.change(() => "empty")).toBe("ignore");
  });
});
