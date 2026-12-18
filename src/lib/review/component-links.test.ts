import { describe, expect, it } from "vitest";
import { componentHref, componentsMentioned } from "./component-links";

describe("componentsMentioned", () => {
  it("finds the library components a text names, in order, once each", () => {
    expect(componentsMentioned("No cache in front of the read replicas; add a Cache and a Load Balancer")).toEqual([
      "cache",
      "read-replica",
      "load-balancer",
    ]);
  });

  it("matches whole words only, and at most three", () => {
    expect(componentsMentioned("Cached results, cacheable pages")).toEqual([]);
    expect(
      componentsMentioned("CDN, DNS, Cache, Message Queue and Object Storage all missing"),
    ).toHaveLength(3);
  });

  it("finds nothing in text that names no component", () => {
    expect(componentsMentioned("Capacity estimate is off by 10x")).toEqual([]);
  });
});

describe("componentHref", () => {
  it("links to the component's card in the library", () => {
    expect(componentHref("rate-limiter")).toBe("/components#rate-limiter");
  });
});
