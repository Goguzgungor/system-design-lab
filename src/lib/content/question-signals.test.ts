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
});
