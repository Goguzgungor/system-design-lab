import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { getAllComponents } from "@/lib/content/load";
import { firstSentence, searchPalette, type PaletteEntry } from "./palette";

// The palette over the real component cards: common interview words find the components they mean.
let entries: PaletteEntry[] = [];

beforeAll(async () => {
  process.env.CONTENT_DIR ??= path.join(process.cwd(), "content");
  entries = (await getAllComponents()).map(({ id, name, category, shortLabel, aliases, examples, intro }) => ({
    id,
    name,
    category,
    shortLabel,
    aliases,
    examples,
    summary: firstSentence(intro),
  }));
});

const ids = (query: string) => searchPalette(entries, query).map((item) => item.id);

describe("palette search over the component cards", () => {
  it("loads all 41 cards", () => {
    expect(entries).toHaveLength(41);
  });

  it("finds presence on the WebSocket server and the key-value store before the CDN's point of presence", () => {
    const found = ids("presence");
    expect(found.slice(0, 2).sort()).toEqual(["kv-store", "websocket-server"]);
    expect(found.indexOf("cdn")).toBeGreaterThan(1);
  });

  it("finds both messaging options for kafka, and the queue for RabbitMQ and SQS", () => {
    expect(ids("kafka").slice(0, 2).sort()).toEqual(["event-stream", "message-queue"]);
    expect(ids("rabbitmq")[0]).toBe("message-queue");
    expect(ids("sqs")[0]).toBe("message-queue");
  });

  it.each([
    ["redis", ["cache", "kv-store"]],
    ["s3", ["object-storage"]],
    ["postgres", ["sql-db"]],
    ["primary", ["primary-db"]],
    ["leader", ["primary-db"]],
    ["master", ["primary-db"]],
    ["writer", ["primary-db"]],
    ["mongodb", ["document-db"]],
    ["websockets", ["websocket-server"]],
    ["autocomplete", ["search-index"]],
    ["embeddings", ["vector-db"]],
    ["consistent hashing", ["sharded-db"]],
    ["search", ["search-index"]],
    ["queue", ["message-queue"]],
    ["log", ["logging"]],
  ])("ranks the components %s means first", (query, expected) => {
    expect(ids(query).slice(0, expected.length).sort()).toEqual([...expected].sort());
  });
});
