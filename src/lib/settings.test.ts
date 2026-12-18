import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreSafeEnv } from "@/test/safe-env";
import { DEFAULT_SETTINGS, getSettings, saveSettings } from "./settings";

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
  it("defaults to opus and English", async () => {
    expect(DEFAULT_SETTINGS).toEqual({ evaluatorModel: "opus", feedbackLanguage: "en" });
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("merges a patch and stores it in settings.json", async () => {
    expect(await saveSettings({ feedbackLanguage: "tr" })).toEqual({ evaluatorModel: "opus", feedbackLanguage: "tr" });
    await saveSettings({ evaluatorModel: "sonnet" });
    expect(await getSettings()).toEqual({ evaluatorModel: "sonnet", feedbackLanguage: "tr" });
    expect(JSON.parse(await fs.readFile(path.join(dir, "settings.json"), "utf8"))).toEqual({
      evaluatorModel: "sonnet",
      feedbackLanguage: "tr",
    });
  });

  it("falls back to defaults for a corrupt file or invalid values", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await fs.writeFile(path.join(dir, "settings.json"), "{");
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
    await fs.writeFile(path.join(dir, "settings.json"), JSON.stringify({ evaluatorModel: "sonnet", feedbackLanguage: "de" }));
    expect(await getSettings()).toEqual({ evaluatorModel: "sonnet", feedbackLanguage: "en" });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
