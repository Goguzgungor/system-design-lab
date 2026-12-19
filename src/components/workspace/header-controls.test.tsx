// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FinishDialog } from "./header-controls";

afterEach(cleanup);

const UNSENT = "You have an unsent message to the interviewer: send it first, or finish without it.";

function open(props: { isEmpty?: boolean; hasUnsent?: boolean }) {
  render(<FinishDialog onFinish={async () => true} isEmpty={() => props.isEmpty ?? false} hasUnsent={() => props.hasUnsent ?? false} />);
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  return screen.getByRole("dialog");
}

describe("FinishDialog", () => {
  it("warns about a message still in the box to the interviewer", () => {
    expect(open({ hasUnsent: true }).textContent).toContain(UNSENT);
    cleanup();
    expect(open({ hasUnsent: true, isEmpty: true }).textContent).toContain(UNSENT);
  });

  it("says nothing about it when there is none", () => {
    expect(open({}).textContent).not.toContain("unsent");
    cleanup();
    expect(open({ isEmpty: true }).textContent).not.toContain("unsent");
  });
});
