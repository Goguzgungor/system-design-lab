import { describe, expect, it } from "vitest";
import { filterItems, searchTextOf } from "./filter";

const docs = [
  { name: "Load Balancer", shortLabel: "LB", aliases: ["ALB", "reverse proxy"], examples: ["NGINX", "HAProxy"] },
  { name: "Event Stream", shortLabel: "Stream", aliases: ["log"], examples: ["Apache Kafka"] },
];
const items = docs.map((d) => ({ name: d.name, searchText: searchTextOf(d) }));
const names = (q: string) => filterItems(items, q).map((i) => i.name);

describe("filterItems", () => {
  it("returns everything for an empty or whitespace-only query", () => {
    expect(names("")).toHaveLength(2);
    expect(names("   ")).toHaveLength(2);
  });

  it("matches name, short label, alias and example", () => {
    expect(names("balancer")).toEqual(["Load Balancer"]);
    expect(names("stream")).toEqual(["Event Stream"]);
    expect(names("reverse")).toEqual(["Load Balancer"]);
    expect(names("kafka")).toEqual(["Event Stream"]);
  });

  it("ignores case and surrounding whitespace", () => {
    expect(names("  HAPROXY ")).toEqual(["Load Balancer"]);
    expect(names("lb")).toEqual(["Load Balancer"]);
  });

  it("returns nothing when nothing matches", () => {
    expect(names("zzz")).toEqual([]);
  });

  it("matches the card's text too, across line breaks and Markdown", () => {
    const withBody = [
      {
        ...docs[0],
        intro: "Spreads requests over servers.",
        sections: { "When to use": "Use **consistent\nhashing** to keep sessions sticky.", "Trade-offs": "", "Interview tips": "" },
      },
      { ...docs[1], intro: "An append-only log.", sections: { "When to use": "", "Trade-offs": "", "Interview tips": "" } },
    ].map((d) => ({ name: d.name, searchText: searchTextOf(d) }));
    expect(filterItems(withBody, "consistent hashing").map((i) => i.name)).toEqual(["Load Balancer"]);
    expect(filterItems(withBody, "append-only  LOG").map((i) => i.name)).toEqual(["Event Stream"]);
  });
});
