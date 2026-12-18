import { describe, expect, it } from "vitest";
import { filterItems, joinShownText, searchTermsOf, searchTextOf } from "./filter";

const docs = [
  { name: "Load Balancer", shortLabel: "LB", aliases: ["ALB", "reverse proxy"], examples: ["NGINX", "HAProxy"] },
  { name: "Event Stream", shortLabel: "Stream", aliases: ["log"], examples: ["Apache Kafka"] },
];
const items = docs.map((d) => ({ name: d.name, searchText: searchTermsOf(d) }));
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

  it("matches the text a card shows too, across line breaks and Markdown marks", () => {
    // The card's text as the page renders it (read from the page, not sent a second time).
    const shown = [
      "Spreads requests over servers.\nUse consistent\nhashing to keep sessions sticky.",
      "An append-only `log`.",
    ];
    const withText = docs.map((d, i) => ({ name: d.name, searchText: searchTextOf(searchTermsOf(d), shown[i]) }));
    expect(filterItems(withText, "consistent hashing").map((i) => i.name)).toEqual(["Load Balancer"]);
    expect(filterItems(withText, "append-only  LOG").map((i) => i.name)).toEqual(["Event Stream"]);
    // Before the page's text is read, the terms still match.
    expect(filterItems(withText, "kafka").map((i) => i.name)).toEqual(["Event Stream"]);
  });
});

describe("joinShownText", () => {
  it("keeps adjacent blocks apart, so words do not fuse and phrases do not span blocks", () => {
    const [p, li1, li2] = ["p", "li1", "li2"];
    const shown = joinShownText([
      { text: "Spreads load", block: p },
      { text: "consistent", block: li1 },
      { text: "hashing", block: li2 },
      { text: "ends here", block: p },
    ]);
    const one = [{ name: "LB", searchText: searchTextOf("lb", shown) }];
    expect(filterItems(one, "loadconsistent")).toEqual([]);
    expect(filterItems(one, "consistenthashing")).toEqual([]);
    expect(filterItems(one, "load consistent")).toHaveLength(1);
    expect(filterItems(one, "consistent  hashing")).toHaveLength(1);
  });

  it("keeps inline neighbours joined as they are", () => {
    const li = "li";
    const shown = joinShownText([
      { text: "An append-only ", block: li },
      { text: "log", block: li },
      { text: ".", block: li },
      { text: "cache", block: li },
      { text: "-aside", block: li },
    ]);
    expect(shown).toBe("An append-only log.cache-aside");
  });
});
