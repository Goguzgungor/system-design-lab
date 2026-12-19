import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attemptDir, createAttempt } from "@/lib/attempts/store";
import { restoreSafeEnv } from "@/test/safe-env";
import { loadConversationState } from "./load";
import { appendMessages } from "./store";
import { CONVERSATION_UNREADABLE } from "./types";

const SLUG = "url-shortener";
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-interview-load-"));
  process.env.DATA_DIR = dir;
});
afterEach(async () => {
  restoreSafeEnv();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("loadConversationState, for the pages", () => {
  it("is the thread's state", async () => {
    const a = await createAttempt(SLUG);
    const said = { id: "1", role: "candidate" as const, text: "Hello", at: "2026-12-19T10:00:00.000Z" };
    await appendMessages(SLUG, a.id, "interview", [said]);
    expect(await loadConversationState(SLUG, a.id, "interview")).toMatchObject({ messages: [said], pending: null });
  });

  it("says when the saved file can't be read, so the page shows it and takes no more messages", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await createAttempt(SLUG);
    for (const thread of ["interview", "debrief"] as const) {
      await fs.writeFile(path.join(attemptDir(SLUG, a.id), `${thread}.json`), "{ not json");
      expect(await loadConversationState(SLUG, a.id, thread)).toEqual({ messages: [], pending: null, error: CONVERSATION_UNREADABLE });
    }
    // The owner learns which file it is.
    expect(error.mock.calls.join("\n")).toMatch(/interview\.json/);
    error.mockRestore();
  });
});
