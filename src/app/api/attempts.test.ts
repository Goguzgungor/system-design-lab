import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Attempt } from "@/lib/attempts/types";
import { setTestRequestHeaders } from "@/test/next-headers";
import { restoreSafeEnv } from "@/test/safe-env";
import * as list from "./questions/[slug]/attempts/route";
import * as one from "./questions/[slug]/attempts/[attemptId]/route";
import * as scene from "./questions/[slug]/attempts/[attemptId]/scene/route";
import * as finish from "./questions/[slug]/attempts/[attemptId]/finish/route";

vi.mock("next/server", () => ({ connection: async () => {} }));

const SLUG = "url-shortener";
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-api-"));
  process.env.DATA_DIR = dir;
  process.env.CONTENT_DIR = path.resolve(import.meta.dirname, "../../lib/content/__fixtures__/content");
});

afterEach(async () => {
  restoreSafeEnv();
  delete process.env.CONTENT_DIR;
  await fs.rm(dir, { recursive: true, force: true });
});

const ctx = (slug: string, attemptId?: string) => ({ params: Promise.resolve({ slug, attemptId: attemptId as string }) });
const req = (method: string, body?: unknown, raw?: string, headers?: HeadersInit) =>
  new Request("http://localhost/api", {
    method,
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    headers,
  });

async function create(): Promise<Attempt> {
  const res = await list.POST(req("POST", {}), ctx(SLUG));
  expect(res.status).toBe(201);
  return res.json();
}

const sc = { elements: [{ id: "a" }], appState: { zoom: 1 }, files: {} };

describe("attempt API", () => {
  it("POST create for unknown slug returns 404", async () => {
    expect((await list.POST(req("POST", {}), ctx("nope"))).status).toBe(404);
    expect((await list.GET(req("GET"), ctx("../x"))).status).toBe(404);
  });

  it("invalid attempt id returns 404", async () => {
    expect((await one.GET(req("GET"), ctx(SLUG, "../x"))).status).toBe(404);
    expect((await scene.PUT(req("PUT", sc), ctx(SLUG, "../x"))).status).toBe(404);
  });

  it("missing attempt returns 404", async () => {
    expect((await one.GET(req("GET"), ctx(SLUG, "20260101-000000-abcd"))).status).toBe(404);
  });

  it("create, PATCH notes, GET returns notes and lists the attempt", async () => {
    const a = await create();
    const patched = await one.PATCH(req("PATCH", { notes: { api: "POST /urls" }, elapsedSeconds: 30 }), ctx(SLUG, a.id));
    expect(patched.status).toBe(200);
    await one.PATCH(req("PATCH", { notes: { requirements: "reqs" } }), ctx(SLUG, a.id));
    const got: Attempt = await (await one.GET(req("GET"), ctx(SLUG, a.id))).json();
    expect(got.notes.api).toBe("POST /urls");
    expect(got.notes.requirements).toBe("reqs");
    expect(got.elapsedSeconds).toBe(30);
    const all: Attempt[] = await (await list.GET(req("GET"), ctx(SLUG))).json();
    expect(all.map((x) => x.id)).toEqual([a.id]);
  });

  it("rejects invalid bodies with 400", async () => {
    const a = await create();
    const bad = [
      { notes: { api: "x".repeat(20_001) } },
      { notes: { bogus: "x" } },
      { elapsedSeconds: 86_401 },
      { elapsedSeconds: 1.5 },
      { selfCheck: { k: "yes" } },
    ];
    for (const body of bad) {
      expect((await one.PATCH(req("PATCH", body), ctx(SLUG, a.id))).status).toBe(400);
    }
    expect((await one.PATCH(req("PATCH", undefined, "{not json"), ctx(SLUG, a.id))).status).toBe(400);
    expect((await finish.POST(req("POST", { elapsedSeconds: -1 }), ctx(SLUG, a.id))).status).toBe(400);
  });

  it("scene PUT then GET round-trips; missing scene is 404", async () => {
    const a = await create();
    expect((await scene.GET(req("GET"), ctx(SLUG, a.id))).status).toBe(404);
    expect((await scene.PUT(req("PUT", sc), ctx(SLUG, a.id))).status).toBe(200);
    expect(await (await scene.GET(req("GET"), ctx(SLUG, a.id))).json()).toEqual(sc);
    expect((await scene.PUT(req("PUT", { elements: 1 }), ctx(SLUG, a.id))).status).toBe(400);
  });

  it("POST scene (beacon, text/plain) saves", async () => {
    const a = await create();
    const res = await scene.POST(
      req("POST", undefined, JSON.stringify(sc), { "content-type": "text/plain;charset=UTF-8" }),
      ctx(SLUG, a.id),
    );
    expect(res.status).toBe(200);
    expect(await (await scene.GET(req("GET"), ctx(SLUG, a.id))).json()).toEqual(sc);
  });

  it("PUT scene on finished attempt returns 409", async () => {
    const a = await create();
    const fin = await finish.POST(req("POST", { elapsedSeconds: 600 }), ctx(SLUG, a.id));
    expect(fin.status).toBe(200);
    expect((await fin.json()).status).toBe("finished");
    expect((await scene.PUT(req("PUT", sc), ctx(SLUG, a.id))).status).toBe(409);
    expect((await one.PATCH(req("PATCH", { notes: { api: "x" } }), ctx(SLUG, a.id))).status).toBe(409);
    expect((await one.PATCH(req("PATCH", { selfCheck: { k: true } }), ctx(SLUG, a.id))).status).toBe(200);
  });

  it("create from an earlier attempt copies notes, scene and revealed clarifying questions", async () => {
    const a = await create();
    await one.PATCH(req("PATCH", { notes: { api: "copied" }, revealedClarifications: [1] }), ctx(SLUG, a.id));
    await scene.PUT(req("PUT", sc), ctx(SLUG, a.id));
    const res = await list.POST(req("POST", { fromAttemptId: a.id }), ctx(SLUG));
    const b: Attempt = await res.json();
    expect(b.notes.api).toBe("copied");
    expect(b.revealedClarifications).toEqual([1]);
    expect(await (await scene.GET(req("GET"), ctx(SLUG, b.id))).json()).toEqual(sc);
    expect((await list.POST(req("POST", { fromAttemptId: "20260101-000000-abcd" }), ctx(SLUG))).status).toBe(404);
  });

  it("DELETE removes the attempt", async () => {
    const a = await create();
    expect((await one.DELETE(req("DELETE"), ctx(SLUG, a.id))).status).toBe(204);
    expect((await one.GET(req("GET"), ctx(SLUG, a.id))).status).toBe(404);
  });

  it("a scene save returns the new save time; one based on an older drawing than another tab's gets 409 scene-changed", async () => {
    const a = await create();
    const first = await scene.PUT(req("PUT", { ...sc, baseSceneSavedAt: null, tabId: "tab-a" }), ctx(SLUG, a.id));
    expect(first.status).toBe(200);
    const { sceneSavedAt: base } = (await first.json()) as { sceneSavedAt: string };
    expect(Date.parse(base)).not.toBeNaN();

    const other = { ...sc, elements: [{ id: "a" }, { id: "b" }] };
    expect((await scene.PUT(req("PUT", { ...other, baseSceneSavedAt: base, tabId: "tab-b" }), ctx(SLUG, a.id))).status).toBe(200);

    const stale = await scene.POST(
      req("POST", undefined, JSON.stringify({ ...sc, baseSceneSavedAt: base, tabId: "tab-a" }), {
        "content-type": "text/plain;charset=UTF-8",
      }),
      ctx(SLUG, a.id),
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "scene-changed" });
    // Only the drawing is stored, not the save's base.
    expect(await (await scene.GET(req("GET"), ctx(SLUG, a.id))).json()).toEqual(other);
    expect((await scene.PUT(req("PUT", { ...sc, baseSceneSavedAt: "yesterday" }), ctx(SLUG, a.id))).status).toBe(400);
  });

  it("a corrupt attempt file gets a JSON 500 naming the file", async () => {
    const a = await create();
    const file = path.join(dir, "attempts", SLUG, a.id, "attempt.json");
    await fs.writeFile(file, "{ not json");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await one.PATCH(req("PATCH", { notes: { api: "x" } }), ctx(SLUG, a.id));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; code: string };
    expect(body.code).toBe("corrupt-file");
    expect(body.error).toContain(path.join("attempts", SLUG, a.id, "attempt.json"));
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("saves still work while another question's file doesn't parse, and only need the question's file", async () => {
    const res = await list.POST(req("POST", {}), ctx("broken"));
    expect(res.status).toBe(201);
    const listed = await list.GET(req("GET"), ctx("rate-limiter-hard"));
    expect(listed.status).toBe(200);
  });

  it("deleting the last attempt of a question leaves no empty folder behind", async () => {
    const a = await create();
    await one.DELETE(req("DELETE"), ctx(SLUG, a.id));
    expect(await fs.readdir(path.join(dir, "attempts"))).toEqual([]);
  });
});

describe("requests from outside the app", () => {
  afterEach(() => setTestRequestHeaders({ host: "localhost:3000" }));

  it("refuses a cross-site POST (a text/plain form or beacon from another page) with 403", async () => {
    setTestRequestHeaders({ host: "localhost:3000", origin: "https://evil.example", "sec-fetch-site": "cross-site" });
    const res = await list.POST(req("POST", {}), ctx(SLUG));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toMatch(/another site/);
    setTestRequestHeaders({ host: "localhost:3000" });
    expect(await (await list.GET(req("GET"), ctx(SLUG))).json()).toEqual([]);
  });

  it("refuses requests addressed to another host name with 403", async () => {
    const a = await create();
    setTestRequestHeaders({ host: "attacker.example:3000" });
    expect((await one.DELETE(req("DELETE"), ctx(SLUG, a.id))).status).toBe(403);
    expect((await one.GET(req("GET"), ctx(SLUG, a.id))).status).toBe(403);
  });

  it("serves the app's own beacon (same origin, loopback host)", async () => {
    const a = await create();
    setTestRequestHeaders({ host: "127.0.0.1:3482", origin: "http://127.0.0.1:3482", "sec-fetch-site": "same-origin" });
    const res = await scene.POST(
      req("POST", undefined, JSON.stringify(sc), { "content-type": "text/plain;charset=UTF-8" }),
      ctx(SLUG, a.id),
    );
    expect(res.status).toBe(200);
  });
});
