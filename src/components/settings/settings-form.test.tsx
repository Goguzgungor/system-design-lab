import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { SettingsForm } from "./settings-form";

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
});
