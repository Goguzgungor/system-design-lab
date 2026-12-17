import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { shapeFor, SIZE_FOR } from "@/lib/canvas/styles";
import { COMPONENT_NAME_BY_ID } from "./constants";
import { getAllComponents, getAllQuestions, getComponent, getContentDir, getQuestion, toSummary } from "./load";
import { parseComponent } from "./parse";

beforeAll(() => {
  process.env.CONTENT_DIR = path.join(__dirname, "__fixtures__", "content");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("content loader", () => {
  it("uses CONTENT_DIR when set", () => {
    expect(getContentDir()).toBe(process.env.CONTENT_DIR);
  });

  it("loads valid questions sorted by difficulty, skipping broken and underscore files", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const questions = await getAllQuestions();
    expect(questions.map((q) => q.slug)).toEqual(["url-shortener", "rate-limiter-hard"]);
    expect(questions[0].graph.nodes.length).toBe(5);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("broken.md");
    warn.mockRestore();
  });

  it("returns null for an unknown slug", async () => {
    expect(await getQuestion("nope")).toBeNull();
  });

  it("finds a question by slug and summarises it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const q = await getQuestion("url-shortener");
    expect(q?.title).toBe("Design a URL Shortener");
    expect(Object.keys(toSummary(q!)).sort()).toEqual(
      ["category", "difficulty", "slug", "summary", "tags", "timeLimitMinutes", "title"],
    );
  });

  it("orders components by category order, edge before cache", async () => {
    const comps = await getAllComponents();
    expect(comps.map((c) => c.id)).toEqual(["cdn", "cache"]);
    expect((await getComponent("cache"))?.name).toBe("Cache");
    expect(await getComponent("dns")).toBeNull();
  });
});

describe("parseComponent name check", () => {
  it("rejects a name that differs from the fixed table", () => {
    const raw = `---\nid: cache\nname: Redis\ncategory: cache\nshortLabel: Cache\nicon: zap\n---\n\nIntro.\n\n## When to use\n- x\n\n## Trade-offs\n- y\n\n## Interview tips\n- z\n`;
    expect(parseComponent("cache.md", raw).errors.join()).toMatch(new RegExp(`should be "${COMPONENT_NAME_BY_ID.cache}"`));
  });
});

describe("styles", () => {
  it("maps categories to shapes and sizes", () => {
    expect(shapeFor("database")).toBe("ellipse");
    expect(shapeFor("storage")).toBe("ellipse");
    expect(shapeFor("edge")).toBe("rectangle");
    expect(SIZE_FOR("rectangle")).toEqual({ width: 180, height: 72 });
    expect(SIZE_FOR("ellipse")).toEqual({ width: 180, height: 84 });
  });
});
