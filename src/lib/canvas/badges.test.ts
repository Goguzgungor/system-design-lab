import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COMPONENT_IDS, COMPONENT_NAME_BY_ID, type ComponentId } from "@/lib/content/constants";
import { parseQuestion } from "@/lib/content/parse";
import { COMPONENT_LABEL_FONT_SIZE, newComponentSize } from "@/lib/workspace/new-component";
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
import { LABEL_FONT_SIZE, referenceSkeletons } from "./layout";
import { CATEGORY_ACCENT, componentLook } from "./styles";
import { LINE_HEIGHT, textWidth, wrapText } from "./text";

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

/** Excalidraw's adaptive corner radius for a rounded rectangle (a quarter of its short side, at most 32). */
const cornerRadius = (width: number, height: number) => Math.min(Math.min(width, height) / 4, 32);

type Box = { minX: number; minY: number; maxX: number; maxY: number };

/** Whether a circle and a box share some area. */
const circleMeetsBox = (c: { x: number; y: number; r: number }, b: Box) =>
  Math.hypot(Math.max(b.minX - c.x, 0, c.x - b.maxX), Math.max(b.minY - c.y, 0, c.y - b.maxY)) < c.r;

/**
 * The boxes of a shape's label lines, relative to the shape, centred in it as Excalidraw lays out bound
 * text (centre aligned, middle), wrapped by `wrapText` to the label room less a little slack.
 */
function labelLines(type: string, size: { width: number; height: number }, text: string, fontSize: number): Box[] {
  const room = type === "ellipse" ? Math.round((size.width / 2) * Math.SQRT2) - 10 : size.width - 10;
  const lines = wrapText(text, fontSize, room - 4).text.split("\n");
  const lineHeight = fontSize * LINE_HEIGHT;
  const top = size.height / 2 - (lines.length * lineHeight) / 2;
  return lines.map((line, i) => {
    const width = textWidth(line, fontSize);
    return {
      minX: size.width / 2 - width / 2,
      maxX: size.width / 2 + width / 2,
      minY: top + i * lineHeight,
      maxY: top + (i + 1) * lineHeight,
    };
  });
}

const decode = (dataURL: string) => atob(dataURL.slice(dataURL.indexOf(",") + 1));

describe("badgeBox", () => {
  it("is large enough to read at 50% zoom", () => {
    expect(BADGE_SIZE).toBeGreaterThanOrEqual(36);
    expect(BADGE_SIZE).toBeLessThanOrEqual(40);
    expect(badgeBox({ type: "rectangle", x: 0, y: 0, width: 180, height: 72 }).size).toBe(BADGE_SIZE);
  });

  it("sits on a box's top-left corner, over a rounded corner's outline as well as a sharp one's", () => {
    const centre = centreOf(badgeBox({ type: "rectangle", x: 10, y: 20, width: 180, height: 72 }));
    expect(centre).toEqual({ x: 10, y: 20 });
    // Where a rounded corner's arc turns is inside the badge, so the badge straddles the outline.
    for (const [width, height] of [
      [180, 72],
      [140, 134],
      [400, 300],
    ]) {
      const arc = cornerRadius(width, height) * (1 - Math.SQRT1_2);
      expect(Math.hypot(arc, arc)).toBeLessThan(BADGE_SIZE / 2);
    }
  });

  it("straddles an ellipse's outline at its upper left, mostly outside it", () => {
    const ellipse = { type: "ellipse", x: 10, y: 20, width: 180, height: 84 };
    const centre = centreOf(badgeBox(ellipse));
    const [cx, cy, a, b] = [10 + 90, 20 + 42, 90, 42];
    expect(centre.x).toBeLessThan(cx);
    expect(centre.y).toBeLessThan(cy);
    // Outside the outline, within the badge's radius of it (along the ray from the ellipse's centre).
    const k = Math.hypot((centre.x - cx) / a, (centre.y - cy) / b);
    expect(k).toBeGreaterThan(1);
    expect(Math.hypot(centre.x - cx, centre.y - cy) * (1 - 1 / k)).toBeLessThan(BADGE_SIZE / 2);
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

  it.each(COMPONENT_IDS)("keeps clear of the name of a %s added from the palette", (id) => {
    const look = componentLook(id);
    const size = newComponentSize({ id, name: COMPONENT_NAME_BY_ID[id] });
    const box = badgeBox({ type: look.shape, x: 0, y: 0, ...size });
    const circle = { ...centreOf(box), r: box.size / 2 };
    for (const line of labelLines(look.shape, size, COMPONENT_NAME_BY_ID[id], COMPONENT_LABEL_FONT_SIZE)) {
      expect(circleMeetsBox(circle, line), JSON.stringify(line)).toBe(false);
    }
  });

  it("keeps clear of every label and every other shape in the reference diagrams, both ways round", () => {
    const dir = path.resolve(import.meta.dirname, "../../../content/questions");
    const files = fs.readdirSync(dir).filter((n) => n.endsWith(".md") && !n.startsWith("_"));
    expect(files.length).toBeGreaterThanOrEqual(40);
    type RefShape = { id: string; type: string; x: number; y: number; width: number; height: number; label: { text: string } };
    for (const file of files) {
      const parsed = parseQuestion(file, fs.readFileSync(path.join(dir, file), "utf8"));
      if (!parsed.value) throw new Error(parsed.errors.join("; "));
      for (const direction of ["LR", "TB"] as const) {
        const skeletons = referenceSkeletons(parsed.value.graph, { direction }) as unknown as RefShape[];
        const shapes = skeletons.filter((s) => s.type !== "arrow");
        for (const shape of shapes) {
          const box = badgeBox(shape);
          const circle = { ...centreOf(box), r: box.size / 2 };
          for (const line of labelLines(shape.type, shape, shape.label.text, LABEL_FONT_SIZE)) {
            const at = { minX: line.minX + shape.x, maxX: line.maxX + shape.x, minY: line.minY + shape.y, maxY: line.maxY + shape.y };
            expect(circleMeetsBox(circle, at), `${file} ${direction} ${shape.id}`).toBe(false);
          }
          for (const other of shapes) {
            if (other === shape) continue;
            const bounds = { minX: other.x, minY: other.y, maxX: other.x + other.width, maxY: other.y + other.height };
            expect(circleMeetsBox(circle, bounds), `${file} ${direction} ${shape.id} over ${other.id}`).toBe(false);
          }
        }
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

  it("lets the icon fill most of the badge, so it still reads when the badge is small", () => {
    const [, scale] = componentBadgeSvg("load-balancer", "light").match(/scale\(([\d.]+)\)/) ?? [];
    // Lucide draws in a 24-unit box.
    expect(24 * Number(scale)).toBeGreaterThanOrEqual(0.68 * BADGE_SIZE);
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
