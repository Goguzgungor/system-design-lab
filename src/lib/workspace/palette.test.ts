import { describe, expect, it } from "vitest";
import { firstSentence, groupPalette, searchPalette, type PaletteEntry } from "./palette";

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
  it("groups everything by category, in category order", () => {
    const groups = groupPalette(entries);
    expect(groups.map((g) => [g.category, g.label, g.items.map((i) => i.id)])).toEqual([
      ["edge", "Edge", ["load-balancer"]],
      ["cache", "Cache", ["cache"]],
      ["database", "Databases", ["sql-db", "read-replica"]],
      ["messaging", "Messaging", ["event-stream"]],
    ]);
  });
});

describe("searchPalette", () => {
  const ids = (q: string) => searchPalette(entries, q).map((i) => i.id);

  it("matches name, short label, aliases and examples, ignoring case", () => {
    expect(ids("replica")).toEqual(["read-replica"]);
    expect(ids("FOLLOW")).toEqual(["read-replica"]);
    expect(ids("sql")).toEqual(["sql-db"]);
    expect(ids("kafka")).toEqual(["event-stream"]);
    expect(ids("memcached")).toEqual(["cache"]);
    expect(ids("lb")).toEqual(["load-balancer"]);
  });

  it("matches a category label, listing the whole category", () => {
    expect(ids("databases")).toEqual(["sql-db", "read-replica"]);
  });

  it("returns nothing when nothing matches", () => {
    expect(ids("blockchain")).toEqual([]);
  });
});

describe("searchPalette ranking", () => {
  const ranked: PaletteEntry[] = [
    entry({ id: "cdn", name: "CDN", category: "edge", aliases: ["edge cache", "point of presence"] }),
    entry({
      id: "websocket-server",
      name: "WebSocket Server",
      category: "compute",
      aliases: ["presence", "realtime gateway"],
      summary: "Holds long-lived connections so the backend can push events.",
    }),
    entry({
      id: "worker",
      name: "Background Worker",
      category: "compute",
      examples: ["Kafka consumer group"],
      summary: "Takes jobs off a queue and runs them outside the request path.",
    }),
    entry({ id: "cache", name: "Cache", category: "cache", aliases: ["redis", "presence"] }),
    entry({ id: "kv-store", name: "Key-Value Store", category: "database", aliases: ["kv", "redis"] }),
    entry({ id: "geo-index", name: "Geospatial Index", category: "database", examples: ["Redis GEO"] }),
    entry({ id: "message-queue", name: "Message Queue", category: "messaging", aliases: ["queue", "kafka"] }),
    entry({ id: "event-stream", name: "Event Stream", category: "messaging", aliases: ["kafka"], examples: ["Apache Kafka"] }),
    entry({ id: "stream-processor", name: "Stream Processor", category: "messaging", examples: ["Kafka Streams"] }),
  ];
  const ids = (q: string) => searchPalette(ranked, q).map((i) => i.id);

  it("lists exact alias hits before a word inside an alias", () => {
    // CDN comes first in category order, but only through "point of presence".
    expect(ids("presence")).toEqual(["websocket-server", "cache", "cdn"]);
  });

  it("lists alias hits before example hits, and example hits before description hits", () => {
    expect(ids("redis")).toEqual(["cache", "kv-store", "geo-index"]);
    expect(ids("queue")).toEqual(["message-queue", "worker"]);
  });

  it("lists every hit in one list by rank, a weak hit in an earlier category after a strong one", () => {
    // The worker (compute, before messaging) only has Kafka in an example.
    expect(ids("kafka")).toEqual(["message-queue", "event-stream", "worker", "stream-processor"]);
  });

  it("lists any match in a component's own name before any alias match", () => {
    const log: PaletteEntry[] = [
      entry({ id: "event-stream", name: "Event Stream", category: "messaging", aliases: ["log", "commit log"] }),
      entry({ id: "cdc", name: "Change Data Capture", category: "database", aliases: ["binlog tailing"] }),
      entry({ id: "service", name: "Changelog Service", category: "compute" }),
      entry({ id: "logging", name: "Log Aggregation", category: "observability", aliases: ["logs"] }),
    ];
    // A word of the name, then inside the name, then an exact alias, then inside an alias.
    expect(searchPalette(log, "log").map((i) => i.id)).toEqual(["logging", "service", "event-stream", "cdc"]);
    // An exact name before an exact alias.
    const exact: PaletteEntry[] = [
      entry({ id: "kv-store", name: "Key-Value Store", category: "database", aliases: ["cache"] }),
      entry({ id: "cache", name: "Cache", category: "cache" }),
    ];
    expect(searchPalette(exact, "cache").map((i) => i.id)).toEqual(["cache", "kv-store"]);
  });

  it("lists a word of the name before the same word in an alias", () => {
    const search: PaletteEntry[] = [
      entry({ id: "geo-index", name: "Geospatial Index", category: "database", aliases: ["proximity search"] }),
      entry({ id: "search-index", name: "Search Index", category: "database", aliases: ["full-text search"] }),
    ];
    expect(searchPalette(search, "search").map((i) => i.id)).toEqual(["search-index", "geo-index"]);
  });

  it("matches descriptions only from the start of a word", () => {
    // "ush" is inside "push"; "push" starts a word.
    expect(ids("ush")).toEqual([]);
    expect(ids("push")).toEqual(["websocket-server"]);
  });

  it("puts the best hit first, for Enter to add", () => {
    expect(searchPalette(ranked, "Presence")[0].id).toBe("websocket-server");
    expect(searchPalette(ranked, "  kv ")[0].id).toBe("kv-store");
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
