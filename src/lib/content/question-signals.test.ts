import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractGraph } from "@/lib/canvas/extract";
import { keyPointHints } from "@/lib/canvas/signals";
import type { ComponentId } from "./constants";
import { parseQuestion } from "./parse";

/** A question from the real content (not the fixtures): these tests guard its key point signals. */
function question(slug: string) {
  const file = path.resolve(import.meta.dirname, "../../../content/questions", `${slug}.md`);
  return parseQuestion(`${slug}.md`, fs.readFileSync(file, "utf8")).value!;
}

const diagramOf = (...types: ComponentId[]) =>
  extractGraph(types.map((componentId, i) => ({ id: `n${i}`, type: "rectangle", customData: { componentId } })));

describe("key point signals of the real questions", () => {
  it("chat-system: a session registry drawn as a key-value store hints connections and presence", () => {
    // Redis is drawn as a Cache or as a Key-Value Store; both count.
    const hints = keyPointHints(question("chat-system").keyPoints, diagramOf("websocket-server", "kv-store"));
    expect(hints["persistent-connections"]).toEqual(["websocket-server", "kv-store"]);
    expect(hints["scoped-presence"]).toEqual(["kv-store"]);
  });

  it("chat-system: group fan-out off Kafka is hinted whether Kafka is drawn as a stream or a queue", () => {
    const kp = question("chat-system").keyPoints;
    expect(keyPointHints(kp, diagramOf("worker", "event-stream"))["group-fan-out"]).toEqual(["worker", "event-stream"]);
    expect(keyPointHints(kp, diagramOf("message-queue"))["group-fan-out"]).toEqual(["message-queue"]);
  });

  it("feeds: precomputed timelines drawn as a key-value store hint the fan-out in Twitter and Instagram alike", () => {
    const redis = diagramOf("kv-store");
    expect(keyPointHints(question("twitter").keyPoints, redis)["hybrid-fanout"]).toEqual(["kv-store"]);
    expect(keyPointHints(question("instagram").keyPoints, redis)["feed-fanout"]).toEqual(["kv-store"]);
  });

  it("ranked lists drawn as a key-value store (Redis sorted sets) are hinted in every top-N question", () => {
    const redis = diagramOf("kv-store");
    expect(keyPointHints(question("ad-click-aggregation").keyPoints, redis)["correct-top-n"]).toEqual(["kv-store"]);
    expect(keyPointHints(question("top-k-heavy-hitters").keyPoints, redis)["precomputed-lists"]).toEqual(["kv-store"]);
    expect(keyPointHints(question("leaderboard").keyPoints, redis)["ordered-rank-index"]).toEqual(["kv-store"]);
  });

  it("a queue hints only the key points whose mechanism it is, not every key point a queue might touch", () => {
    const queue = diagramOf("message-queue");
    const hinted = (slug: string) =>
      Object.entries(keyPointHints(question(slug).keyPoints, queue))
        .filter(([, found]) => found.length)
        .map(([id]) => id);
    // Instagram's queue is the media pipeline's; Nearby Friends' is the fan-out channel; an LLM platform's
    // is the request queue; an auction's is its event log.
    expect(hinted("instagram")).not.toContain("feed-fanout");
    expect(hinted("instagram")).toContain("async-media-processing");
    expect(hinted("nearby-friends")).toEqual(["targeted-fan-out"]);
    expect(hinted("llm-inference-platform")).not.toContain("usage-metering");
    expect(hinted("online-auction")).toEqual(["event-driven-side-effects"]);
  });
});

describe("reference graphs of the real questions", () => {
  it("feed every read replica from a Primary DB (Writes), never a plain Relational Database", () => {
    const dir = path.resolve(import.meta.dirname, "../../../content/questions");
    const feeders: string[] = [];
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".md") && !f.startsWith("_"))) {
      const { graph } = question(file.replace(/\.md$/, ""));
      const typeOf = new Map(graph.nodes.map((n) => [n.id, n.type]));
      for (const edge of graph.edges) {
        if (typeOf.get(edge.to) !== "read-replica") continue;
        const from = typeOf.get(edge.from);
        if (from === "sql-db" || from === "primary-db") feeders.push(`${file}: ${edge.from} (${from})`);
      }
    }
    expect(feeders.filter((f) => f.endsWith("(sql-db)"))).toEqual([]);
    // Hotel reservation, Pastebin and Proximity service (Leaderboard's replicas follow a Redis primary).
    expect(feeders).toHaveLength(3);
  });
});
