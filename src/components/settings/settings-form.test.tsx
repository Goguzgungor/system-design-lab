// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEvaluatorStatusRequest, saveSettingsRequest } from "@/lib/api/evaluation-client";
import { DEFAULT_SETTINGS, type Settings } from "@/lib/settings";
import { SettingsForm } from "./settings-form";

vi.mock("@/lib/api/evaluation-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/evaluation-client")>()),
  getEvaluatorStatusRequest: vi.fn(),
  saveSettingsRequest: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const saveMock = vi.mocked(saveSettingsRequest);

beforeEach(() => {
  saveMock.mockReset();
  saveMock.mockImplementation(async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }) as Settings);
  vi.mocked(getEvaluatorStatusRequest).mockReturnValue(new Promise(() => {}));
});
afterEach(cleanup);

/** A mouse press on a list option: Base UI only takes a click that started on the option. */
function choose(option: HTMLElement) {
  fireEvent.pointerDown(option, { pointerType: "mouse" });
  fireEvent.click(option);
}

describe("SettingsForm", () => {
  it("shows the stored model and feedback language, and checks the evaluator", () => {
    const html = renderToStaticMarkup(<SettingsForm initial={{ ...DEFAULT_SETTINGS, evaluatorModel: "sonnet", feedbackLanguage: "tr" }} />);
    expect(html).toMatch(/<label[^>]*>Evaluator model<\/label>/);
    expect(html).toMatch(/<label[^>]*>Feedback language<\/label>/);
    expect(html).toMatch(/data-slot="select-value"[^>]*>sonnet</);
    expect(html).toMatch(/data-slot="select-value"[^>]*>Türkçe</);
    expect(html).toContain("Checking Claude Code…");
  });

  it("shows a model set by hand that is not one of the offered aliases", () => {
    const html = renderToStaticMarkup(
      <SettingsForm initial={{ ...DEFAULT_SETTINGS, evaluatorModel: "claude-sonnet-4-5", feedbackLanguage: "en" }} />,
    );
    expect(html).toMatch(/data-slot="select-value"[^>]*>claude-sonnet-4-5</);
    expect(html).toMatch(/data-slot="select-value"[^>]*>English</);
  });

  it("shows the interviewer model and check-ins, with what the current choices do", () => {
    const html = renderToStaticMarkup(<SettingsForm initial={DEFAULT_SETTINGS} />);
    expect(html).toMatch(/<label[^>]*>Interviewer model<\/label>/);
    expect(html).toMatch(/<label[^>]*>Interviewer check-ins<\/label>/);
    expect(html).toMatch(/data-slot="select-value"[^>]*>Occasional</);
    expect(html).toContain("sonnet: Fast replies that keep the conversation moving.");
  });

  it("saves a new interviewer model", async () => {
    render(<SettingsForm initial={DEFAULT_SETTINGS} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Interviewer model" }));
    choose(await screen.findByRole("option", { name: /^opus/ }));
    await waitFor(() => expect(saveMock).toHaveBeenCalledWith({ interviewerModel: "opus" }));
  });

  it.each([
    ["Frequent", "frequent"],
    ["Off", "off"],
  ] as const)("saves check-ins set to %s", async (label, value) => {
    render(<SettingsForm initial={DEFAULT_SETTINGS} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Interviewer check-ins" }));
    choose(await screen.findByRole("option", { name: new RegExp(`^${label}`) }));
    await waitFor(() => expect(saveMock).toHaveBeenCalledWith({ checkIns: value }));
  });
});
