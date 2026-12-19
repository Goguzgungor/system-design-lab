import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreSafeEnv } from "@/test/safe-env";
import { DEFAULT_SETTINGS, getSettings, saveSettings, settingsPatchSchema } from "./settings";

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-settings-"));
  process.env.DATA_DIR = dir;
});

afterEach(async () => {
  restoreSafeEnv();
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("settings", () => {
  it("defaults to opus and English, with sonnet as the interviewer and occasional check-ins", async () => {
    expect(DEFAULT_SETTINGS).toEqual({
      evaluatorModel: "opus",
      feedbackLanguage: "en",
      interviewerModel: "sonnet",
      checkIns: "occasional",
    });
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("merges a patch and stores it in settings.json", async () => {
    expect(await saveSettings({ feedbackLanguage: "tr" })).toEqual({ ...DEFAULT_SETTINGS, feedbackLanguage: "tr" });
    await saveSettings({ evaluatorModel: "sonnet", interviewerModel: "haiku", checkIns: "frequent" });
    const stored = { evaluatorModel: "sonnet", feedbackLanguage: "tr", interviewerModel: "haiku", checkIns: "frequent" };
    expect(await getSettings()).toEqual(stored);
    expect(JSON.parse(await fs.readFile(path.join(dir, "settings.json"), "utf8"))).toEqual(stored);
  });

  it("reads a settings.json from before the interviewer settings with their defaults", async () => {
    await fs.writeFile(path.join(dir, "settings.json"), JSON.stringify({ evaluatorModel: "sonnet", feedbackLanguage: "tr" }));
    expect(await getSettings()).toEqual({ ...DEFAULT_SETTINGS, evaluatorModel: "sonnet", feedbackLanguage: "tr" });
  });

  it("falls back to defaults for a corrupt file or invalid values", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await fs.writeFile(path.join(dir, "settings.json"), "{");
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
    await fs.writeFile(path.join(dir, "settings.json"), JSON.stringify({ evaluatorModel: "sonnet", feedbackLanguage: "de" }));
    expect(await getSettings()).toEqual({ ...DEFAULT_SETTINGS, evaluatorModel: "sonnet" });
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("falls back to the default check-ins and interviewer model when the stored ones are invalid, with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await fs.writeFile(
      path.join(dir, "settings.json"),
      JSON.stringify({ checkIns: "sometimes", interviewerModel: "--resume", feedbackLanguage: "tr" }),
    );
    expect(await getSettings()).toEqual({ ...DEFAULT_SETTINGS, feedbackLanguage: "tr" });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/interviewerModel, checkIns|checkIns, interviewerModel/));
  });
});

describe("settingsPatchSchema", () => {
  it("accepts each check-in frequency and rejects others", () => {
    for (const checkIns of ["off", "occasional", "frequent"]) {
      expect(settingsPatchSchema.safeParse({ checkIns }).success).toBe(true);
    }
    expect(settingsPatchSchema.safeParse({ checkIns: "sometimes" }).success).toBe(false);
  });

  it("validates the interviewer model like the evaluator model", () => {
    for (const interviewerModel of ["haiku", "claude-sonnet-4-5", "claude-opus-4-1[1m]"]) {
      expect(settingsPatchSchema.safeParse({ interviewerModel }).success).toBe(true);
    }
    for (const interviewerModel of ["", "-x", "--resume", "sonnet --tools Bash", "x".repeat(65)]) {
      expect(settingsPatchSchema.safeParse({ interviewerModel }).success).toBe(false);
    }
  });
});
