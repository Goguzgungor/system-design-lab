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
  startArrowhead: null,
  endArrowhead: "arrow",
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
    expect(g.edges).toEqual([{ from: "a", to: "b", label: "write-behind", dashed: true, direction: "forward" }]);
    expect(g.annotations).toEqual([]);
  });

  it("reports an arrow bound at one end as loose", () => {
    const g = extractGraph([box("a", "cache", "ta"), text("ta", "Redis", "a"), arrow("ar", "a", null)]);
    expect(g.edges).toHaveLength(0);
    expect(g.looseArrows).toEqual([{ label: "", from: "a", fromLabel: "Redis" }]);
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

  it("names loose arrow targets that are not nodes", () => {
    const g = extractGraph([
      box("a", "cache", "ta"),
      text("ta", "Redis", "a"),
      text("free", "Some note", null, { x: 500, y: 500, width: 10, height: 10 }),
      box("empty", null, undefined, { x: 900, y: 900, width: 50, height: 50 }),
      { id: "fr", type: "frame", name: "Region A", isDeleted: false },
      arrow("a1", "a", "free"),
      arrow("a2", "a", "empty"),
      arrow("a3", "a", "fr"),
      arrow("a4", "a", null),
    ]);
    expect(g.edges).toHaveLength(0);
    expect(g.looseArrows.map((l) => [l.to, l.toLabel])).toEqual([
      ["free", "Some note"],
      ["empty", "unlabelled shape"],
      ["fr", "Region A"],
      [undefined, undefined],
    ]);
    const out = graphToText(g);
    expect(out).toContain("Redis → Some note");
    expect(out).toContain("Redis → unlabelled shape");
    expect(out).toContain("Redis → Region A");
    expect(out).toContain("Redis → (nothing)");
  });

  it("uses free text inside an unlabelled shape as its label", () => {
    const g = extractGraph([
      box("a", "cache", "ta"),
      text("ta", "Redis", "a"),
      box("c", null, undefined, { x: 100, y: 100, width: 200, height: 100 }),
      text("inside", "Custom svc", null, { x: 150, y: 130, width: 40, height: 20 }),
      arrow("ar", "a", "c"),
    ]);
    expect(g.nodes[1]).toEqual({ elementId: "c", componentId: null, label: "Custom svc" });
    expect(g.edges).toHaveLength(1);
    expect(g.annotations).toEqual([]);
  });

  it("collapses wrapped and multi-line text to one line", () => {
    const g = extractGraph([
      box("a", "cache", "ta"),
      text("ta", "Postgres\nprimary", "a"),
      text("n", "line one\nline two", null, { originalText: "line one line two" }),
    ]);
    expect(g.nodes[0].label).toBe("Postgres primary");
    expect(g.annotations).toEqual(["line one line two"]);
    expect(graphToText(g).split("\n").filter((l) => l.includes("Postgres"))).toHaveLength(1);
  });

  it("prefers originalText over wrapped text", () => {
    const g = extractGraph([
      box("a", "cache", "ta"),
      text("ta", "Post-\ngres", "a", { originalText: "Postgres" }),
    ]);
    expect(g.nodes[0].label).toBe("Postgres");
  });

  it("reads arrow direction from arrowheads", () => {
    const base = [box("a", "cache", "ta"), text("ta", "A", "a"), box("b", "sql-db", "tb"), text("tb", "B", "b")];
    const dir = (extra: object) => extractGraph([...base, arrow("ar", "a", "b", extra)]).edges[0];
    expect(dir({ startArrowhead: "arrow", endArrowhead: null })).toMatchObject({ from: "b", to: "a", direction: "forward" });
    expect(dir({ startArrowhead: "arrow", endArrowhead: "arrow" })).toMatchObject({ from: "a", to: "b", direction: "both" });
    expect(dir({ startArrowhead: null, endArrowhead: null })).toMatchObject({ from: "a", to: "b", direction: "none" });
    const g = (extra: object) => graphToText(extractGraph([...base, arrow("ar", "a", "b", extra)]));
    expect(g({ startArrowhead: "arrow", endArrowhead: "arrow" })).toContain("- A ↔ B");
    expect(g({ endArrowhead: null })).toContain("- A — B");
    expect(g({})).toContain("- A → B");
  });

  it("passes named frames as annotations, with the components inside them", () => {
    const g = extractGraph([
      { id: "f1", type: "frame", name: "Write path", isDeleted: false },
      { id: "f2", type: "frame", name: "  Region\nEU ", isDeleted: false },
      { id: "f3", type: "frame", name: null, isDeleted: false },
      { id: "f4", type: "magicframe", name: "Old", isDeleted: true },
      box("a", "message-queue", "ta", { frameId: "f1" }),
      text("ta", "Kafka", "a", { frameId: "f1" }),
      box("b", "worker", undefined, { frameId: "f1" }),
    ]);
    expect(g.annotations).toEqual(['Frame "Write path" around: Kafka, Background Worker', 'Frame "Region EU"']);
    expect(graphToText(g)).toContain('- Frame "Write path" around: Kafka, Background Worker');
  });

  it("reports lines drawn with the line tool as loose connections, ends matched to the shapes they touch", () => {
    const g = extractGraph([
      box("a", "cache", "ta", { x: 0, y: 0, width: 180, height: 72 }),
      text("ta", "Redis", "a"),
      box("b", "sql-db", "tb", { x: 400, y: 0, width: 180, height: 84 }),
      text("tb", "Postgres", "b"),
      // From just right of Redis to just inside Postgres.
      { id: "l1", type: "line", isDeleted: false, x: 190, y: 36, points: [[0, 0], [100, 10], [215, 4]] },
      // From empty space to Postgres.
      { id: "l2", type: "line", isDeleted: false, x: 1000, y: 1000, points: [[0, 0], [-500, -960]] },
      // A closed line is a shape, not a connector.
      { id: "l3", type: "line", isDeleted: false, x: 0, y: 0, points: [[0, 0], [50, 0], [50, 50], [0, 0]] },
      { id: "l4", type: "line", isDeleted: false, x: 0, y: 0, polygon: true, points: [[0, 0], [50, 0], [50, 50]] },
      { id: "l5", type: "line", isDeleted: false, x: 0, y: 0, points: "junk" },
    ]);
    expect(g.edges).toEqual([]);
    expect(g.looseArrows).toEqual([
      { label: "", line: true, from: "a", fromLabel: "Redis", to: "b", toLabel: "Postgres" },
      { label: "", line: true, to: "b", toLabel: "Postgres" },
    ]);
    const out = graphToText(g);
    expect(out).toContain("Lines (drawn with the line tool, not attached to shapes):");
    expect(out).toContain("- Redis — Postgres");
    expect(out).toContain("- (nothing) — Postgres");
    expect(out).not.toContain("Unconnected arrows:");
  });

  it("ignores ? notes: the marker box, its label and its arrow to a component", () => {
    const marker = { sdlMarker: true };
    const g = extractGraph([
      box("a", "cache", "ta", { boundElements: [{ type: "text", id: "ta" }, { type: "arrow", id: "m-arrow" }] }),
      text("ta", "Redis", "a"),
      box("m", null, "m-text", { customData: marker, x: 300, y: 0, width: 220, height: 60 }),
      // Excalidraw keeps the label's own customData; recognised through its container either way.
      text("m-text", "? What happens when this fails?", "m"),
      arrow("m-arrow", "m", "a", { customData: marker, strokeStyle: "dashed" }),
    ]);
    expect(g).toEqual({
      nodes: [{ elementId: "a", componentId: "cache", label: "Redis" }],
      edges: [],
      looseArrows: [],
      annotations: [],
    });
    expect(graphToText(g)).not.toContain("?");
  });

  it("disambiguates duplicate labels", () => {
    const g = extractGraph([
      box("a", "cache", "ta"),
      text("ta", "Cache", "a"),
      box("b", "cache"),
      box("c", "sql-db"),
      arrow("ar", "a", "c"),
      arrow("ar2", "b", "c"),
    ]);
    const out = graphToText(g);
    expect(out).toContain("- Cache #1 → Relational Database");
    expect(out).toContain("- Cache #2 → Relational Database");
    expect(out).toContain("- [Cache] Cache #1");
  });
});
