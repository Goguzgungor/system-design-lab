import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAttempt, finishAttempt, saveScene } from "@/lib/attempts/store";
import { setTestRequestHeaders } from "@/test/next-headers";
import { restoreSafeEnv } from "@/test/safe-env";
import * as gaps from "./questions/[slug]/attempts/[attemptId]/gaps/route";

vi.mock("next/server", () => ({ connection: async () => {} }));

const SLUG = "url-shortener";
const FAKE = path.resolve(import.meta.dirname, "../../lib/evaluation/__fixtures__/fake-claude-interviewer.mjs");
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-gaps-api-"));
  process.env.DATA_DIR = dir;
  process.env.CONTENT_DIR = path.resolve(import.meta.dirname, "../../lib/content/__fixtures__/content");
  process.env.CLAUDE_BIN = FAKE;
  process.env.FAKE_STRUCTURED = JSON.stringify({ markers: [{ anchor: "N1", question: "What if this goes down?" }] });
});

afterEach(async () => {
  restoreSafeEnv();
  setTestRequestHeaders();
  for (const k of ["CONTENT_DIR", "FAKE_STRUCTURED", "FAKE_SLOW_MS", "FAKE_FAIL", "FAKE_RECORD"]) delete process.env[k];
  await fs.rm(dir, { recursive: true, force: true });
});

const ctx = (slug: string, attemptId: string) => ({ params: Promise.resolve({ slug, attemptId }) });
const post = () => new Request("http://localhost/api/gaps", { method: "POST" });

async function attempt(): Promise<string> {
  const { id } = await createAttempt(SLUG);
  await saveScene(SLUG, id, {
    elements: [{ id: "cache", type: "rectangle", x: 0, y: 0, width: 180, height: 72, customData: { componentId: "cache" } }],
    appState: {},
    files: {},
  });
  return id;
}

describe("gaps API", () => {
  it("POST answers with the markers, anchored to element ids", async () => {
    const id = await attempt();
    const res = await gaps.POST(post(), ctx(SLUG, id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ markers: [{ anchorId: "cache", question: "What if this goes down?" }] });
  });

  it("is 409 while a run for the attempt is in progress, with a code that says so", async () => {
    process.env.FAKE_SLOW_MS = "300";
    process.env.FAKE_RECORD = path.join(dir, "record.json");
    const id = await attempt();
    const first = gaps.POST(post(), ctx(SLUG, id));
    // The first run's CLI has started.
    await vi.waitFor(() => fs.stat(process.env.FAKE_RECORD!), { timeout: 10_000 });
    const second = await gaps.POST(post(), ctx(SLUG, id));
    expect(second.status).toBe(409);
    expect((await second.json()).code).toBe("gaps-busy");
    expect((await first).status).toBe(200);
  });

  it("is 409 for a finished attempt and 404 for an unknown one", async () => {
    const id = await attempt();
    await finishAttempt(SLUG, id, 60);
    const finished = await gaps.POST(post(), ctx(SLUG, id));
    expect(finished.status).toBe(409);
    expect((await finished.json()).code).toBe("gaps-closed");
    expect((await gaps.POST(post(), ctx(SLUG, "20261219-100000-zzzz"))).status).toBe(404);
  });

  it("is 502 with the reason when the interviewer can't be reached", async () => {
    process.env.FAKE_FAIL = "1";
    const res = await gaps.POST(post(), ctx(SLUG, await attempt()));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/Please run \/login/);
  });

  it("refuses requests from another site", async () => {
    setTestRequestHeaders({ "sec-fetch-site": "cross-site" });
    expect((await gaps.POST(post(), ctx(SLUG, await attempt()))).status).toBe(403);
  });
});
