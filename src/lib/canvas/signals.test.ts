import { describe, expect, it } from "vitest";
import type { KeyPoint } from "@/lib/content/schema";
import { extractGraph } from "./extract";
import { keyPointHints } from "./signals";

describe("keyPointHints", () => {
  it("returns only the signals present on the canvas", () => {
    const kps: KeyPoint[] = [
      { id: "caching", title: "Caching", description: "Cache hot reads", weight: 3, signals: ["cache", "cdn"] },
      { id: "plain", title: "Plain", description: "No signals here", weight: 1, signals: [] },
    ];
    const g = extractGraph([{ id: "a", type: "rectangle", customData: { componentId: "cache" } }]);
    expect(keyPointHints(kps, g)).toEqual({ caching: ["cache"], plain: [] });
  });
});
