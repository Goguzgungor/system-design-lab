import { describe, expect, it } from "vitest";
import { extractGraph, graphToText } from "./extract";

const box = (id: string, componentId: string | null, textId?: string, extra = {}) => ({
  id,
  type: "rectangle",
  isDeleted: false,
  customData: componentId ? { componentId } : undefined,
  boundElements: textId ? [{ type: "text", id: textId }] : [],
  ...extra,
});
const text = (id: string, t: string, containerId: string | null = null, extra = {}) => ({
  id,
  type: "text",
  text: t,
  containerId,
  isDeleted: false,
  ...extra,
});
const arrow = (id: string, from: string | null, to: string | null, extra = {}) => ({
  id,
  type: "arrow",
  isDeleted: false,
  startBinding: from ? { elementId: from, focus: 0, gap: 4 } : null,
  endBinding: to ? { elementId: to, focus: 0, gap: 4 } : null,
  ...extra,
});

describe("extractGraph", () => {
  it("extracts two components with a labelled bound arrow", () => {
    const g = extractGraph([
      box("a", "cache", "ta"),
      text("ta", "Redis", "a"),
      box("b", "sql-db", "tb"),
      text("tb", "Postgres", "b"),
      arrow("ar", "a", "b", { strokeStyle: "dashed" }),
      text("tl", "write-behind", "ar"),
    ]);
    expect(g.nodes).toEqual([
      { elementId: "a", componentId: "cache", label: "Redis" },
      { elementId: "b", componentId: "sql-db", label: "Postgres" },
    ]);
    expect(g.edges).toEqual([{ from: "a", to: "b", label: "write-behind", dashed: true }]);
    expect(g.annotations).toEqual([]);
  });

  it("reports an arrow bound at one end as loose", () => {
    const g = extractGraph([box("a", "cache", "ta"), text("ta", "Redis", "a"), arrow("ar", "a", null)]);
    expect(g.edges).toHaveLength(0);
    expect(g.looseArrows).toEqual([{ label: "", from: "a" }]);
  });

  it("handles an empty canvas", () => {
    expect(extractGraph([])).toEqual({ nodes: [], edges: [], looseArrows: [], annotations: [] });
  });

  it("falls back to the component name when bound text was deleted", () => {
    const g = extractGraph([box("a", "cache", "ta"), text("ta", "Redis", "a", { isDeleted: true })]);
    expect(g.nodes[0].label).toBe("Cache");
  });

  it("keeps pasted copies with the same customData as separate nodes", () => {
    const g = extractGraph([box("a", "cache"), box("b", "cache")]);
    expect(g.nodes).toHaveLength(2);
  });

  it("collects free text as annotations and custom boxes as nodes", () => {
    const g = extractGraph([
      text("t1", "100k QPS"),
      box("c", null, "tc"),
      text("tc", "My thing", "c"),
      box("empty", null),
    ]);
    expect(g.annotations).toEqual(["100k QPS"]);
    expect(g.nodes).toEqual([{ elementId: "c", componentId: null, label: "My thing" }]);
  });

  it("ignores deleted elements and unknown component ids", () => {
    const g = extractGraph([
      box("a", "cache", undefined, { isDeleted: true }),
      box("b", "not-a-component"),
      arrow("ar", "a", "b", { isDeleted: true }),
      text("t", "gone", null, { isDeleted: true }),
      null,
      "junk",
    ]);
    expect(g).toEqual({ nodes: [], edges: [], looseArrows: [], annotations: [] });
  });

  it("graphToText renders edges with an arrow", () => {
    const g = extractGraph([
      box("a", "cache", "ta"),
      text("ta", "Redis (sessions)", "a"),
      box("b", "sql-db", "tb"),
      text("tb", "Postgres primary", "b"),
      arrow("ar", "a", "b", { strokeStyle: "dashed" }),
      text("tl", "label", "ar"),
      text("n", "note"),
    ]);
    const out = graphToText(g);
    expect(out).toContain("- [Cache] Redis (sessions)");
    expect(out).toContain("- Redis (sessions) → Postgres primary (label) [async]");
    expect(out).toContain("- note");
  });
});
