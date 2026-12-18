import { describe, expect, it } from "vitest";
import { firstSentence, groupPalette, type PaletteEntry } from "./palette";

const entry = (over: Partial<PaletteEntry> & Pick<PaletteEntry, "id" | "name" | "category">): PaletteEntry => ({
  shortLabel: over.name,
  aliases: [],
  examples: [],
  summary: "",
  ...over,
});

const entries: PaletteEntry[] = [
  entry({ id: "load-balancer", name: "Load Balancer", category: "edge", aliases: ["lb", "reverse proxy"] }),
  entry({ id: "cache", name: "Cache", category: "cache", aliases: ["redis"], examples: ["Memcached"] }),
  entry({ id: "sql-db", name: "Relational Database", category: "database", shortLabel: "SQL DB" }),
  entry({ id: "read-replica", name: "Read Replica", category: "database", aliases: ["follower"] }),
  entry({ id: "event-stream", name: "Event Stream", category: "messaging", examples: ["Apache Kafka"] }),
];

describe("groupPalette", () => {
  it("groups everything by category, in category order, when the query is empty", () => {
    const groups = groupPalette(entries, "  ");
    expect(groups.map((g) => [g.category, g.label, g.items.map((i) => i.id)])).toEqual([
      ["edge", "Edge", ["load-balancer"]],
      ["cache", "Cache", ["cache"]],
      ["database", "Databases", ["sql-db", "read-replica"]],
      ["messaging", "Messaging", ["event-stream"]],
    ]);
  });

  it("matches name, short label, aliases and examples, ignoring case", () => {
    const ids = (q: string) => groupPalette(entries, q).flatMap((g) => g.items.map((i) => i.id));
    expect(ids("replica")).toEqual(["read-replica"]);
    expect(ids("FOLLOW")).toEqual(["read-replica"]);
    expect(ids("sql")).toEqual(["sql-db"]);
    expect(ids("kafka")).toEqual(["event-stream"]);
    expect(ids("memcached")).toEqual(["cache"]);
    expect(ids("lb")).toEqual(["load-balancer"]);
  });

  it("matches a category label, listing the whole category", () => {
    expect(groupPalette(entries, "databases").flatMap((g) => g.items.map((i) => i.id))).toEqual([
      "sql-db",
      "read-replica",
    ]);
  });

  it("returns no groups when nothing matches", () => {
    expect(groupPalette(entries, "blockchain")).toEqual([]);
  });
});

describe("firstSentence", () => {
  it("keeps the first sentence of an intro paragraph", () => {
    expect(firstSentence("Resolves hostnames to IP addresses. Managed DNS also steers traffic.")).toBe(
      "Resolves hostnames to IP addresses.",
    );
    expect(firstSentence("Caps requests (per user, per key) with HTTP 429.")).toBe(
      "Caps requests (per user, per key) with HTTP 429.",
    );
  });

  it("does not split inside a sentence on a period followed by lowercase or a digit", () => {
    expect(firstSentence("Stores blobs, e.g. images and video, at 0.02 USD per GB. It scales.")).toBe(
      "Stores blobs, e.g. images and video, at 0.02 USD per GB.",
    );
  });

  it("returns text without sentence punctuation unchanged", () => {
    expect(firstSentence("  A store without punctuation  ")).toBe("A store without punctuation");
  });
});
