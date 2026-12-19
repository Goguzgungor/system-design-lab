import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CliErrorFix, EvaluatorStatusLine, type EvaluatorCheck } from "./evaluator-status";

const line = (check: EvaluatorCheck) => renderToStaticMarkup(<EvaluatorStatusLine check={check} onRetry={() => {}} />);
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe("EvaluatorStatusLine", () => {
  it("says it is checking", () => {
    expect(text(line({ state: "checking" }))).toContain("Checking Claude Code…");
  });

  it("says when the check itself failed, with a retry, instead of checking forever", () => {
    const html = line({ state: "failed", error: "Failed to fetch" });
    expect(text(html)).toContain("Couldn't check Claude Code: Failed to fetch");
    expect(html).toMatch(/<button[^>]*>Retry<\/button>/);
    expect(text(html)).not.toContain("Checking");
  });

  it("shows the version when ready", () => {
    expect(text(line({ state: "checked", status: { available: true, version: "2.1.3 (Claude Code)" } }))).toContain(
      "Claude Code 2.1.3 is ready",
    );
  });

  it("says why it can't run and how to fix it, once, with a way to check again", () => {
    const html = line({ state: "checked", status: { available: false, error: 'claude CLI not found (tried "claude")' } });
    const t = text(html);
    expect(html).toContain('role="alert"');
    expect(t).toContain("The evaluator can't run: claude CLI not found (tried &quot;claude&quot;)");
    expect(count(t, "Install Claude Code")).toBe(1);
    expect(t).toContain("run claude once in a terminal to log in");
    expect(html).toMatch(/<button[^>]*>Check again<\/button>/);
  });

  it("speaks as the interviewer where the candidate reads it: no product name or version", () => {
    const as = (check: EvaluatorCheck) =>
      text(renderToStaticMarkup(<EvaluatorStatusLine check={check} onRetry={() => {}} interviewer />));
    const ready = as({ state: "checked", status: { available: true, version: "2.1.347 (Claude Code)" } });
    expect(ready).toBe("Interviewer ready");
    expect(as({ state: "checking" })).toBe("Checking the interviewer…");
    const failed = as({ state: "failed", error: "Failed to fetch" });
    expect(failed).toContain("Couldn't check the interviewer: Failed to fetch");
    expect(failed).toContain("Retry");
    for (const t of [ready, failed, as({ state: "checking" })]) expect(t).not.toMatch(/Claude|2\.1\.347/);
  });

  it("asks to log in when that is the problem", () => {
    const t = text(line({ state: "checked", status: { available: false, error: "claude --version failed: Not logged in" } }));
    expect(t).toContain("Run claude in a terminal once to log in, then try again.");
    expect(t).not.toContain("Install");
  });
});

describe("CliErrorFix", () => {
  it("adds the login fix to a run that failed for want of a login", () => {
    const html = renderToStaticMarkup(<CliErrorFix error="claude exited with code 1: Invalid API key · Please run /login" />);
    expect(text(html)).toBe("Run claude in a terminal once to log in, then try again.");
    expect(html).toContain("<code");
  });

  it("suggests a faster model (with a link to Settings) or a longer limit after a timeout", () => {
    const html = renderToStaticMarkup(<CliErrorFix error="timed out after 5 minutes" />);
    expect(html).toMatch(/<a[^>]*href="\/settings"[^>]*>Settings<\/a>/);
    expect(text(html)).toMatch(/sonnet[\s\S]*CLAUDE_TIMEOUT_MS/);
    expect(text(html)).not.toContain("Opus");
  });

  it("names the model that ran out of time", () => {
    const opus = text(renderToStaticMarkup(<CliErrorFix error="timed out after 5 minutes" model="opus" />));
    expect(opus).toMatch(/^Opus can take several minutes: switch the model to sonnet in Settings/);
    const sonnet = text(renderToStaticMarkup(<CliErrorFix error="timed out after 5 minutes" model="sonnet" />));
    expect(sonnet).toBe("Sonnet ran out of time: try again, or start the app with a higher CLAUDE_TIMEOUT_MS.");
    const other = text(renderToStaticMarkup(<CliErrorFix error="timed out after 5 minutes" model="fable" />));
    expect(other).toMatch(/^The run with fable ran out of time: switch the model to sonnet/);
  });

  it("adds nothing to other errors, or to kinds it was not asked for", () => {
    expect(renderToStaticMarkup(<CliErrorFix error="claude returned non-JSON output: hi" />)).toBe("");
    expect(renderToStaticMarkup(<CliErrorFix error='claude CLI not found (tried "x")' only={["login"]} />)).toBe("");
    // An API "not found" (a deleted attempt) is no reason to reinstall the CLI.
    expect(renderToStaticMarkup(<CliErrorFix error="Attempt not found" />)).toBe("");
  });
});
