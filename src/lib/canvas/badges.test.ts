import { describe, expect, it } from "vitest";
import { COMPONENT_NAME_BY_ID, type ComponentId } from "@/lib/content/constants";
import {
  BADGE_SIZE,
  badgeBox,
  badgeFileId,
  componentBadgeSvg,
  darkModeColour,
  screenBadges,
  withBadges,
} from "./badges";
import { COMPONENT_ICONS } from "./component-icons";
import { componentSkeleton } from "./skeletons";
import { CATEGORY_ACCENT, strokeFor } from "./styles";

const centreOf = (box: { x: number; y: number; size: number }) => ({ x: box.x + box.size / 2, y: box.y + box.size / 2 });

/** A palette shape as Excalidraw stores it (only what the badges read). */
function shape(id: string, componentId: ComponentId | null, extra: Record<string, unknown> = {}) {
  const ellipse = componentId?.endsWith("db") || componentId === "read-replica";
  return {
    id,
    type: ellipse ? "ellipse" : "rectangle",
    x: 100,
    y: 50,
    width: 180,
    height: ellipse ? 84 : 72,
    angle: 0,
    opacity: 100,
    isDeleted: false,
    ...(componentId ? { customData: { componentId } } : {}),
    ...extra,
  };
}

const decode = (dataURL: string) => atob(dataURL.slice(dataURL.indexOf(",") + 1));

describe("badgeBox", () => {
  it("straddles a rectangle's top edge near its left end", () => {
    const box = badgeBox({ type: "rectangle", x: 0, y: 0, width: 180, height: 72 });
    const centre = centreOf(box);
    expect(box.size).toBe(BADGE_SIZE);
    expect(centre.x).toBeGreaterThanOrEqual(0);
    expect(centre.x).toBeLessThanOrEqual(40);
    expect(Math.abs(centre.y)).toBeLessThanOrEqual(2);
  });

  it("sits on an ellipse's outline at its upper left", () => {
    const ellipse = { type: "ellipse", x: 10, y: 20, width: 180, height: 84 };
    const centre = centreOf(badgeBox(ellipse));
    const [cx, cy, a, b] = [10 + 90, 20 + 42, 90, 42];
    expect(centre.x).toBeLessThan(cx);
    expect(centre.y).toBeLessThan(cy);
    // Distance from the badge's centre to the outline, along the ray from the ellipse's centre.
    const k = Math.hypot((centre.x - cx) / a, (centre.y - cy) / b);
    const offOutline = Math.hypot(centre.x - cx, centre.y - cy) * Math.abs(1 - 1 / k);
    expect(offOutline).toBeLessThanOrEqual(2);
  });

  it("never covers the shape's centre, where its label is", () => {
    for (const type of ["rectangle", "ellipse", "diamond"]) {
      for (const [width, height] of [
        [180, 72],
        [180, 84],
        [60, 40],
      ]) {
        const centre = centreOf(badgeBox({ type, x: 0, y: 0, width, height }));
        expect(Math.hypot(centre.x - width / 2, centre.y - height / 2)).toBeGreaterThan(BADGE_SIZE / 2);
      }
    }
  });
});

describe("componentBadgeSvg", () => {
  it("draws the component's icon in its category's accent colour", () => {
    const svg = componentBadgeSvg("dns", "light");
    expect(svg).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).toContain(`width="${BADGE_SIZE}"`);
    for (const [, attrs] of COMPONENT_ICONS.dns.node) if (attrs.d) expect(svg).toContain(`d="${attrs.d}"`);
    expect(svg).toContain(CATEGORY_ACCENT.edge);
  });

  it("in dark mode uses the colours Excalidraw's dark filter turns the light badge into", () => {
    const svg = componentBadgeSvg("sql-db", "dark");
    expect(svg).toContain(darkModeColour(CATEGORY_ACCENT.database));
    expect(svg).toContain(darkModeColour("#ffffff"));
    expect(svg).not.toContain(CATEGORY_ACCENT.database);
  });
});

describe("darkModeColour", () => {
  it("applies invert(93%) hue-rotate(180deg): white turns near black, black near white, hue is kept", () => {
    expect(darkModeColour("#ffffff")).toBe("#121212");
    expect(darkModeColour("#000000")).toBe("#ededed");
    // Excalidraw's blue stroke reads as a lighter blue on the dark canvas.
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(darkModeColour("#1971c2").slice(i, i + 2), 16));
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
    expect(r + g + b).toBeGreaterThan(0x19 + 0x71 + 0xc2);
  });
});

describe("withBadges", () => {
  const scene = [
    shape("dns-1", "dns"),
    { id: "dns-1-label", type: "text", containerId: "dns-1", text: "DNS", x: 120, y: 70, width: 40, height: 25 },
    shape("dns-2", "dns", { x: 400 }),
    shape("db", "sql-db", { y: 300 }),
    shape("gone", "cache", { isDeleted: true }),
    shape("plain", null),
    { id: "arrow", type: "arrow", x: 0, y: 0, width: 10, height: 10, customData: { componentId: "dns" } },
  ];

  it("adds one badge image per live component shape at its badge box, after the drawing, which it leaves alone", () => {
    const before = structuredClone(scene);
    const { elements } = withBadges(scene);
    expect(scene).toEqual(before);
    expect(elements.slice(0, scene.length)).toEqual(scene);
    elements.slice(0, scene.length).forEach((element, i) => expect(element).toBe(scene[i]));

    const badges = elements.slice(scene.length) as Record<string, unknown>[];
    expect(badges.map((b) => (b.customData as { badgeOf: string }).badgeOf)).toEqual(["dns-1", "dns-2", "db"]);
    for (const badge of badges) {
      const of = scene.find((e) => e.id === (badge.customData as { badgeOf: string }).badgeOf)!;
      const box = badgeBox(of as ReturnType<typeof shape>);
      expect(badge).toMatchObject({
        type: "image",
        x: box.x,
        y: box.y,
        width: BADGE_SIZE,
        height: BADGE_SIZE,
        angle: 0,
        status: "saved",
        isDeleted: false,
        locked: true,
      });
      expect(badge.id).not.toBe(of.id);
    }
    expect(badges.map((b) => b.fileId)).toEqual([
      badgeFileId("dns", "light"),
      badgeFileId("dns", "light"),
      badgeFileId("sql-db", "light"),
    ]);
  });

  it("adds one SVG file per component drawn, the light badge, which Excalidraw's dark filter turns into the dark one", () => {
    const { files } = withBadges(scene);
    expect(Object.keys(files).sort()).toEqual([badgeFileId("dns", "light"), badgeFileId("sql-db", "light")].sort());
    const file = files[badgeFileId("dns", "light")];
    expect(file).toMatchObject({ id: badgeFileId("dns", "light"), mimeType: "image/svg+xml" });
    expect(typeof file.created).toBe("number");
    expect(file.dataURL).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(decode(file.dataURL)).toBe(componentBadgeSvg("dns", "light"));
  });

  it("takes the shape's opacity, so a faded shape has a faded badge", () => {
    const [, badge] = withBadges([shape("dns-1", "dns", { opacity: 40 })]).elements as Record<string, unknown>[];
    expect(badge.opacity).toBe(40);
  });

  it("adds nothing for a drawing without component shapes", () => {
    const plain = [shape("plain", null), shape("gone", "dns", { isDeleted: true })];
    expect(withBadges(plain)).toEqual({ elements: plain, files: {} });
  });

  it("turns a rotated shape's badge with it, around the shape's centre", () => {
    const turned = shape("lb", "load-balancer", { angle: Math.PI / 2 });
    const [, badge] = withBadges([turned]).elements as Record<string, number>[];
    const flat = centreOf(badgeBox(turned));
    const mid = { x: turned.x + turned.width / 2, y: turned.y + turned.height / 2 };
    // A quarter turn clockwise (screen coordinates): (dx, dy) becomes (-dy, dx).
    expect(badge.x + BADGE_SIZE / 2).toBeCloseTo(mid.x - (flat.y - mid.y));
    expect(badge.y + BADGE_SIZE / 2).toBeCloseTo(mid.y + (flat.x - mid.x));
    expect(badge.angle).toBeCloseTo(Math.PI / 2);
  });
});

describe("screenBadges", () => {
  const view = { scrollX: 20, scrollY: -10, zoom: { value: 2 }, editingTextElement: null };

  it("places each live component shape's badge on screen from the scroll and zoom", () => {
    const db = shape("db", "primary-db");
    const placed = screenBadges([db, shape("plain", null), shape("gone", "dns", { isDeleted: true })], view);
    const box = badgeBox(db);
    expect(placed).toEqual([
      {
        shapeId: "db",
        componentId: "primary-db",
        left: (box.x + 20) * 2,
        top: (box.y - 10) * 2,
        size: BADGE_SIZE * 2,
        angle: 0,
        opacity: 100,
      },
    ]);
  });

  it("takes the shape's opacity, so a faded shape has a faded badge, as in read-only views", () => {
    const placed = screenBadges([shape("faded", "cache", { opacity: 40 }), shape("solid", "cache")], view);
    expect(placed.map((b) => b.opacity)).toEqual([40, 100]);
  });

  it("hides the badge of a shape whose label is being edited", () => {
    const editing = { ...view, editingTextElement: { id: "a-label", containerId: "a" } };
    const placed = screenBadges([shape("a", "cache"), shape("b", "cache")], editing);
    expect(placed.map((b) => b.shapeId)).toEqual(["b"]);
  });
});

describe("outlines", () => {
  it("dashes Read Replica and makes Primary DB (Writes) bold", () => {
    expect(strokeFor("read-replica")).toEqual({ strokeStyle: "dashed" });
    expect(strokeFor("primary-db")).toEqual({ strokeWidth: 4 });
    expect(strokeFor("sql-db")).toEqual({});
    expect(strokeFor("cache")).toEqual({});
  });

  it("are applied wherever shapes are built", () => {
    const at = { x: 0, y: 0 };
    const of = (id: ComponentId) => componentSkeleton({ id, name: COMPONENT_NAME_BY_ID[id] }, at) as unknown as object;
    expect(of("read-replica")).toMatchObject({ strokeStyle: "dashed" });
    expect(of("primary-db")).toMatchObject({ strokeWidth: 4 });
    expect(of("sql-db")).not.toHaveProperty("strokeStyle");
    expect(of("sql-db")).not.toHaveProperty("strokeWidth");
  });
});
