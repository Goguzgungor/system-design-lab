import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/attempts-client";
import { gapsErrorMessage } from "./gaps-view";

const cli = (reason: string) => new ApiError(reason, 502);

describe("gapsErrorMessage", () => {
  it("never shows the CLI's own words, only what they mean for the candidate", () => {
    const raw = [
      "claude's answer does not match the expected format",
      'claude CLI not found (tried "claude")',
      "could not start claude: spawn EACCES",
      "claude exited with code 1: Invalid API key · Please run /login",
      "timed out after 2 minutes",
      "claude returned non-JSON output: <html>",
    ];
    for (const reason of raw) {
      const message = gapsErrorMessage(cli(reason));
      expect(message, reason).not.toMatch(/claude|CLI|JSON|ENOENT|EACCES|exit|code 1|format/i);
      expect(message.length).toBeGreaterThan(0);
    }
  });

  it("says what to do where the candidate can do something", () => {
    expect(gapsErrorMessage(cli("claude exited with code 1: Invalid API key · Please run /login"))).toBe(
      "The interviewer couldn't look at your design: sign-in needed, check Settings.",
    );
    expect(gapsErrorMessage(cli('claude CLI not found (tried "claude")'))).toBe("The interviewer is unavailable: check Settings.");
    expect(gapsErrorMessage(cli("could not start claude: spawn EACCES"))).toBe("The interviewer is unavailable: check Settings.");
    expect(gapsErrorMessage(cli("timed out after 2 minutes"))).toBe(
      "The interviewer took too long to look at your design. Try again.",
    );
    expect(gapsErrorMessage(cli("claude's answer does not match the expected format"))).toBe(
      "The interviewer couldn't look at your design. Try again in a moment.",
    );
  });

  it("explains the server's refusals in the candidate's terms", () => {
    expect(gapsErrorMessage(new ApiError("The interviewer is already looking for gaps", 409, "gaps-busy"))).toBe(
      "The interviewer is already looking for gaps.",
    );
    expect(gapsErrorMessage(new ApiError("The interview is over: this attempt is finished", 409, "gaps-closed"))).toBe(
      "The interview is over: this attempt is finished.",
    );
    expect(gapsErrorMessage(new ApiError("Attempt url-shortener/x not found", 404))).toBe("This attempt can't be found anymore.");
    expect(gapsErrorMessage(new ApiError("cross-site request", 403))).toBe("That wasn't accepted. Reload the page and try again.");
    expect(gapsErrorMessage(new ApiError("ENOSPC: no space left", 500))).toBe("Something went wrong. Try again in a moment.");
    expect(gapsErrorMessage(new TypeError("Failed to fetch"))).toBe("Couldn't reach the server. Try again in a moment.");
    expect(gapsErrorMessage(new TypeError("Load failed"))).toBe("Couldn't reach the server. Try again in a moment.");
  });

  it("says when the conversation's saved file can't be read", () => {
    const corrupt = new ApiError("Corrupt data file data/attempts/x/interview.json: fix or remove it", 500, "corrupt-file");
    expect(gapsErrorMessage(corrupt)).toBe(
      "This conversation's saved file can't be read, so the interviewer can't look for gaps. Your drawing and notes are safe.",
    );
  });

  it("does not blame the connection for what went wrong in the page", () => {
    expect(gapsErrorMessage(new Error("invalid order key: a40"))).toBe("Something went wrong. Try again in a moment.");
    expect(gapsErrorMessage(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(
      "Something went wrong. Try again in a moment.",
    );
  });
});
