import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AttemptNotFoundError, CorruptFileError, attemptDir, createAttempt, deleteAttempt } from "@/lib/attempts/store";
import { restoreSafeEnv } from "@/test/safe-env";
import { appendMessages, getConversation, getSeenWork, saveSeenWork } from "./store";
import type { ChatMessage } from "./types";

const SLUG = "url-shortener";
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-interview-store-"));
  process.env.DATA_DIR = dir;
});

afterEach(async () => {
  restoreSafeEnv();
  await fs.rm(dir, { recursive: true, force: true });
});

const message = (n: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${n}`,
  role: n % 2 ? "interviewer" : "candidate",
  text: `Message ${n}`,
  at: new Date(Date.UTC(2026, 11, 19, 10, 0, n)).toISOString(),
  ...extra,
});

describe("conversation store", () => {
  it("returns no messages when the thread has no file yet", async () => {
    const a = await createAttempt(SLUG);
    expect(await getConversation(SLUG, a.id, "interview")).toEqual([]);
    expect(await getConversation(SLUG, a.id, "debrief")).toEqual([]);
  });

  it("appends messages and reads them back, in interview.json or debrief.json", async () => {
    const a = await createAttempt(SLUG);
    const clarification = message(1, { kind: "clarification", clarification: 2 });
    expect(await appendMessages(SLUG, a.id, "interview", [message(0), clarification])).toEqual([message(0), clarification]);
    expect(await appendMessages(SLUG, a.id, "interview", [message(2)])).toEqual([message(0), clarification, message(2)]);
    expect(await getConversation(SLUG, a.id, "interview")).toEqual([message(0), clarification, message(2)]);
    expect(await getConversation(SLUG, a.id, "debrief")).toEqual([]);

    await appendMessages(SLUG, a.id, "debrief", [message(4)]);
    const file = JSON.parse(await fs.readFile(path.join(attemptDir(SLUG, a.id), "debrief.json"), "utf8"));
    expect(file).toEqual({ messages: [message(4)] });
  });

  it("lands concurrent appends one after the other, in the order they were called", async () => {
    const a = await createAttempt(SLUG);
    await Promise.all([
      appendMessages(SLUG, a.id, "interview", [message(0), message(1)]),
      appendMessages(SLUG, a.id, "interview", [message(2)]),
      appendMessages(SLUG, a.id, "interview", [message(3)]),
    ]);
    expect((await getConversation(SLUG, a.id, "interview")).map((m) => m.id)).toEqual(["m0", "m1", "m2", "m3"]);
  });

  it("throws CorruptFileError for a thread file that is not a conversation", async () => {
    const a = await createAttempt(SLUG);
    const file = path.join(attemptDir(SLUG, a.id), "interview.json");
    for (const content of ['{"messages":[{"role":"robot"}]}', "[]", "{", '{"messages":[{"id":"x","role":"candidate","at":"t"}]}']) {
      await fs.writeFile(file, content);
      await expect(getConversation(SLUG, a.id, "interview")).rejects.toBeInstanceOf(CorruptFileError);
      await expect(appendMessages(SLUG, a.id, "interview", [message(0)])).rejects.toBeInstanceOf(CorruptFileError);
    }
  });

  it("never recreates a deleted attempt's folder", async () => {
    const a = await createAttempt(SLUG);
    await deleteAttempt(SLUG, a.id);
    await expect(appendMessages(SLUG, a.id, "interview", [message(0)])).rejects.toBeInstanceOf(AttemptNotFoundError);
    await expect(fs.stat(attemptDir(SLUG, a.id))).rejects.toThrow(/ENOENT/);
  });
});

describe("the work the interviewer last read", () => {
  const work = {
    notes: { requirements: "Shorten links", estimation: "", api: "", dataModel: "", deepDives: "" },
    diagram: "Components:\n- [Cache] Redis",
  };

  it("is kept per attempt in interview-seen.json, each one replacing the one before", async () => {
    const a = await createAttempt(SLUG);
    expect(await getSeenWork(SLUG, a.id)).toBeNull();
    await saveSeenWork(SLUG, a.id, { messageId: "m1", work });
    const later = { ...work, diagram: "" };
    await saveSeenWork(SLUG, a.id, { messageId: "m3", work: later });
    expect(await getSeenWork(SLUG, a.id)).toEqual({ messageId: "m3", work: later });
    const file = JSON.parse(await fs.readFile(path.join(attemptDir(SLUG, a.id), "interview-seen.json"), "utf8"));
    expect(file).toEqual({ messageId: "m3", work: later });
  });

  it("reads as not known when its file can't be read: it is only a hint", async () => {
    const a = await createAttempt(SLUG);
    const file = path.join(attemptDir(SLUG, a.id), "interview-seen.json");
    for (const content of ["{", "[]", '{"messageId":"m1"}', '{"messageId":"m1","work":{"notes":{"requirements":""},"diagram":""}}']) {
      await fs.writeFile(file, content);
      expect(await getSeenWork(SLUG, a.id)).toBeNull();
    }
  });

  it("is never saved into a deleted attempt's folder", async () => {
    const a = await createAttempt(SLUG);
    await deleteAttempt(SLUG, a.id);
    await saveSeenWork(SLUG, a.id, { messageId: "m1", work });
    await expect(fs.stat(attemptDir(SLUG, a.id))).rejects.toThrow(/ENOENT/);
  });
});
