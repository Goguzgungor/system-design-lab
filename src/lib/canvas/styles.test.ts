import { describe, expect, it } from "vitest";
import {
  COMPONENT_CATEGORIES,
  COMPONENT_CATEGORY_BY_ID,
  COMPONENT_IDS,
  COMPONENT_NAME_BY_ID,
  type ComponentId,
} from "@/lib/content/constants";
import { chroma, deltaE } from "@/test/colour-difference";
import { darkModeColour } from "./badges";
import { componentSkeleton } from "./skeletons";
import { CATEGORY_STYLE, CATEGORY_TONES, HOLLOW_FILL, componentElementStyle, componentLook, shapeFor } from "./styles";

/** Every pair of distinct values of a list. */
const pairs = <T,>(items: readonly T[]): [T, T][] => items.flatMap((a, i) => items.slice(i + 1).map((b) => [a, b] as [T, T]));

/** The smaller of two colours' difference in the light theme and on Excalidraw's dark canvas. */
const leastDifference = (a: string, b: string) => Math.min(deltaE(a, b), deltaE(darkModeColour(a), darkModeColour(b)));

/** Fills one tone step apart (light and base, base and deep, hollow and light) differ at least this much. */
const TONE_STEP = 7;
/** Fills two tone steps apart (light and deep, hollow and base) differ at least this much: distinct by tone alone. */
const TWO_TONE_STEPS = 15;

/**
 * The cues that tell two types apart: the fill counts two when distinct by tone alone and one for a
 * tone step (by its colour difference, in both themes); different corners and a different outline
 * count one each.
 */
function cues(a: ComponentId, b: ComponentId) {
  const [x, y] = [componentLook(a), componentLook(b)];
  const fill = leastDifference(x.backgroundColor, y.backgroundColor);
  const tone = fill >= TWO_TONE_STEPS ? 2 : fill >= TONE_STEP ? 1 : 0;
  const corners = Number(x.corners !== y.corners);
  const outline = Number(x.outline !== y.outline);
  return { tone, corners, outline, total: tone + corners + outline };
}

const EDGE = COMPONENT_IDS.filter((id) => COMPONENT_CATEGORY_BY_ID[id] === "edge");

describe("category colours", () => {
  it("read as different colours at a glance, in the light and the dark theme", () => {
    for (const [a, b] of pairs(COMPONENT_CATEGORIES)) {
      const difference = leastDifference(CATEGORY_STYLE[a].background, CATEGORY_STYLE[b].background);
      expect(difference, `${a} vs ${b}`).toBeGreaterThanOrEqual(13);
    }
  });

  /** The fills a category's types use, the hollow one apart. */
  const fills = (category: string) => [
    ...new Set(
      COMPONENT_IDS.filter((id) => COMPONENT_CATEGORY_BY_ID[id] === category)
        .map((id) => componentLook(id).backgroundColor)
        .filter((fill) => fill !== HOLLOW_FILL),
    ),
  ];

  it("keep every type's fill apart from every other category's fills", () => {
    for (const [a, b] of pairs(COMPONENT_CATEGORIES)) {
      for (const p of fills(a)) {
        for (const q of fills(b)) expect(leastDifference(p, q), `${a} ${p} vs ${b} ${q}`).toBeGreaterThanOrEqual(9);
      }
    }
  });

  it("keep the hollow Client apart from other categories' fills; External's pale grey is told by its dashed outline", () => {
    for (const category of COMPONENT_CATEGORIES.filter((c) => c !== "edge" && c !== "external")) {
      for (const fill of fills(category)) {
        expect(leastDifference(HOLLOW_FILL, fill), `${category} ${fill}`).toBeGreaterThanOrEqual(13);
      }
    }
    expect(componentLook("client").outline).toBe("solid");
    expect(componentLook("third-party-api").outline).toBe("dashed");
  });

  it("give each category a light, a base and a deep tone of one hue, the base being its colour", () => {
    for (const category of COMPONENT_CATEGORIES) {
      const tones = CATEGORY_TONES[category];
      expect(tones.base).toBe(CATEGORY_STYLE[category].background);
      // Lighter to deeper: the light tone is the brightest.
      const brightness = (hex: string) => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0);
      expect(brightness(tones.light)).toBeGreaterThan(brightness(tones.base));
      expect(brightness(tones.base)).toBeGreaterThan(brightness(tones.deep));
    }
  });

  it("draw External services grey with a dashed outline, nothing like the pink Cache", () => {
    const external = componentLook("third-party-api");
    const cache = componentLook("cache");
    expect(chroma(external.backgroundColor)).toBeLessThan(5);
    expect(external.outline).toBe("dashed");
    expect(cache.outline).toBe("solid");
    // They were 7 apart, practically the same pink.
    expect(leastDifference(external.backgroundColor, cache.backgroundColor)).toBeGreaterThanOrEqual(18);
  });
});

describe("componentLook", () => {
  it("fills every type with a tone of its own category, on its category's shape; only Client is hollow", () => {
    for (const id of COMPONENT_IDS) {
      const category = COMPONENT_CATEGORY_BY_ID[id];
      const look = componentLook(id);
      expect(look.backgroundColor).toBe(look.tone === "hollow" ? HOLLOW_FILL : CATEGORY_TONES[category][look.tone]);
      expect(look.shape).toBe(shapeFor(category));
    }
    expect(COMPONENT_IDS.filter((id) => componentLook(id).tone === "hollow")).toEqual(["client"]);
  });

  it("draws Client hollow, outside our system: white, the canvas's own colour in either theme", () => {
    expect(HOLLOW_FILL).toBe("#ffffff");
    expect(componentLook("client")).toMatchObject({ tone: "hollow", backgroundColor: HOLLOW_FILL, outline: "solid" });
    // Excalidraw's dark canvas is its white background through the dark filter.
    expect(darkModeColour(HOLLOW_FILL)).toBe("#121212");
  });

  it("keeps the outlines' meanings: Primary DB bold, Read Replica and External dashed, side lookups dotted, the rest solid", () => {
    expect(componentLook("primary-db").outline).toBe("bold");
    expect(componentLook("read-replica").outline).toBe("dashed");
    expect(componentLook("third-party-api").outline).toBe("dashed");
    const dotted = COMPONENT_IDS.filter((id) => componentLook(id).outline === "dotted").sort();
    expect(dotted).toEqual(["dns", "geo-index", "rate-limiter", "search-index", "vector-db"]);
    for (const id of ["sql-db", "kv-store", "service", "client", "load-balancer", "api-gateway", "object-storage"] as const) {
      expect(componentLook(id).outline).toBe("solid");
    }
  });

  it("squares the corners of network and messaging plumbing; every other box is rounded", () => {
    const sharp = COMPONENT_IDS.filter((id) => componentLook(id).corners === "sharp").sort();
    expect(sharp).toEqual(["cdn", "dns", "event-stream", "load-balancer", "message-queue"]);
    for (const id of COMPONENT_IDS) if (componentLook(id).shape === "ellipse") expect(componentLook(id).corners).toBe("rounded");
  });

  const differs = (a: ComponentId, b: ComponentId) => {
    const [x, y] = [componentLook(a), componentLook(b)];
    return x.backgroundColor !== y.backgroundColor || x.outline !== y.outline || x.corners !== y.corners;
  };

  it("never draws two edge components alike: Client, DNS, CDN, Load Balancer, API Gateway and Rate Limiter", () => {
    expect(EDGE).toHaveLength(6);
    for (const [a, b] of pairs(EDGE)) expect(differs(a, b), `${a} vs ${b}`).toBe(true);
  });

  it("measures tone steps on the edge's own tones", () => {
    const { light, base, deep } = CATEGORY_TONES.edge;
    for (const [a, b] of [
      [HOLLOW_FILL, light],
      [light, base],
      [base, deep],
    ]) {
      expect(leastDifference(a, b), `${a} vs ${b}`).toBeGreaterThanOrEqual(TONE_STEP);
      expect(leastDifference(a, b), `${a} vs ${b}`).toBeLessThan(TWO_TONE_STEPS);
    }
    for (const [a, b] of [
      [HOLLOW_FILL, base],
      [light, deep],
    ]) {
      expect(leastDifference(a, b), `${a} vs ${b}`).toBeGreaterThanOrEqual(TWO_TONE_STEPS);
    }
  });

  // Six types share four fills (hollow, light, base, deep), so a pair on one tone is told apart by both
  // its corners and its outline.
  it.each(pairs(EDGE))(
    "tells %s from %s by two cues: distinct by tone, a tone step and corners or outline, or corners and outline",
    (a, b) => {
      expect(cues(a, b).total).toBeGreaterThanOrEqual(2);
    },
  );

  it("tells Client from DNS by all three: tone (two steps), corners and outline", () => {
    expect(cues("client", "dns")).toEqual({ tone: 2, corners: 1, outline: 1, total: 4 });
  });

  it.each<[ComponentId, ComponentId]>([
    ["sql-db", "search-index"],
    ["sql-db", "kv-store"],
    ["sql-db", "primary-db"],
    ["primary-db", "read-replica"],
    ["document-db", "search-index"],
    ["message-queue", "event-stream"],
    ["event-stream", "stream-processor"],
    ["cdc", "event-stream"],
    ["service", "worker"],
    ["service", "auth-service"],
    ["scheduler", "worker"],
    ["workflow-engine", "worker"],
    ["object-storage", "data-warehouse"],
    ["monitoring", "logging"],
  ])("tells %s from %s, which are often drawn side by side", (a, b) => {
    expect(differs(a, b)).toBe(true);
  });

  // The edge pairs are measured above by colour difference; elsewhere by tone steps.
  it("gives the commonest neighbours two tone steps, or a tone step and another cue, apart", () => {
    const step = { hollow: -1, light: 0, base: 1, deep: 2 } as const;
    for (const [a, b] of [
      ["scheduler", "worker"],
      ["sql-db", "search-index"],
      ["message-queue", "stream-processor"],
    ] as const) {
      const [x, y] = [componentLook(a), componentLook(b)];
      const tones = Math.abs(step[x.tone] - step[y.tone]);
      const others = Number(x.outline !== y.outline) + Number(x.corners !== y.corners);
      expect(tones + others, `${a} vs ${b}`).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("componentElementStyle", () => {
  it("turns a look into Excalidraw's element fields", () => {
    expect(componentElementStyle("read-replica")).toEqual({
      backgroundColor: CATEGORY_TONES.database.base,
      strokeStyle: "dashed",
    });
    expect(componentElementStyle("primary-db")).toEqual({ backgroundColor: CATEGORY_TONES.database.base, strokeWidth: 4 });
    expect(componentElementStyle("search-index")).toEqual({
      backgroundColor: CATEGORY_TONES.database.light,
      strokeStyle: "dotted",
    });
    expect(componentElementStyle("third-party-api")).toEqual({
      backgroundColor: CATEGORY_TONES.external.base,
      strokeStyle: "dashed",
      roundness: { type: 3 },
    });
    expect(componentElementStyle("load-balancer")).toEqual({ backgroundColor: CATEGORY_TONES.edge.light, roundness: null });
    expect(componentElementStyle("client")).toEqual({ backgroundColor: HOLLOW_FILL, roundness: { type: 3 } });
    expect(componentElementStyle("dns")).toEqual({
      backgroundColor: CATEGORY_TONES.edge.base,
      strokeStyle: "dotted",
      roundness: null,
    });
  });

  it("is applied wherever shapes are built", () => {
    const at = { x: 0, y: 0 };
    for (const id of COMPONENT_IDS) {
      const skeleton = componentSkeleton({ id, name: COMPONENT_NAME_BY_ID[id] }, at) as unknown as Record<string, unknown>;
      expect(skeleton).toMatchObject({ ...componentElementStyle(id), fillStyle: "solid", strokeColor: "#1e1e1e" });
      if (componentLook(id).outline === "solid" || componentLook(id).outline === "bold") expect(skeleton).not.toHaveProperty("strokeStyle");
      if (componentLook(id).outline !== "bold") expect(skeleton).not.toHaveProperty("strokeWidth");
    }
  });
});
