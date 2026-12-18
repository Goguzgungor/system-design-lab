import { describe, expect, it, vi } from "vitest";
import { createStatusCache } from "./status-cache";
import type { EvaluatorStatus } from "./types";

const ready: EvaluatorStatus = { available: true, version: "2.1.3 (Claude Code)" };
const missing: EvaluatorStatus = { available: false, error: "claude CLI not found" };

function setup(results: EvaluatorStatus[]) {
  let time = 0;
  const check = vi.fn(async () => results.shift() ?? ready);
  const cache = createStatusCache(check, () => time);
  return { cache, check, advance: (ms: number) => (time += ms) };
}

describe("createStatusCache", () => {
  it("reuses a ready status for a minute", async () => {
    const { cache, check, advance } = setup([ready]);
    expect(await cache.get("claude")).toEqual(ready);
    advance(59_999);
    expect(await cache.get("claude")).toEqual(ready);
    expect(check).toHaveBeenCalledTimes(1);
    advance(1);
    await cache.get("claude");
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("checks an unavailable CLI again after 10 seconds, so a fresh install is picked up quickly", async () => {
    const { cache, check, advance } = setup([missing, ready]);
    expect(await cache.get("claude")).toEqual(missing);
    advance(9_999);
    expect(await cache.get("claude")).toEqual(missing);
    advance(1);
    expect(await cache.get("claude")).toEqual(ready);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("shares one check between concurrent requests and keeps each binary apart", async () => {
    const { cache, check } = setup([ready, missing]);
    const [a, b] = await Promise.all([cache.get("claude"), cache.get("claude")]);
    expect(a).toBe(b);
    expect(await cache.get("/opt/other-claude")).toEqual(missing);
    expect(check.mock.calls).toEqual([["claude"], ["/opt/other-claude"]]);
  });

  it("forgets everything on clear", async () => {
    const { cache, check } = setup([ready, ready]);
    await cache.get("claude");
    cache.clear();
    await cache.get("claude");
    expect(check).toHaveBeenCalledTimes(2);
  });
});
