import { describe, expect, it } from "vitest";
import { LABEL_FONT_SIZE as REFERENCE_LABEL_FONT_SIZE } from "@/lib/canvas/layout";
import { SIZE_FOR, componentLook, shapeFor } from "@/lib/canvas/styles";
import { LINE_HEIGHT, wrapText } from "@/lib/canvas/text";
import { COMPONENT_CATEGORY_BY_ID, COMPONENT_IDS, COMPONENT_NAME_BY_ID } from "@/lib/content/constants";
import { COMPONENT_LABEL_FONT_SIZE, newComponentSize, newComponentSkeleton } from "./new-component";

/** Excalidraw's room for a label inside a shape (getBoundTextMaxWidth / getBoundTextMaxHeight, 0.18). */
const PADDING = 5;
const roomFor = (shape: "rectangle" | "ellipse", size: { width: number; height: number }) =>
  shape === "ellipse"
    ? {
        width: Math.round((size.width / 2) * Math.SQRT2) - PADDING * 2,
        height: Math.round((size.height / 2) * Math.SQRT2) - PADDING * 2,
      }
    : { width: size.width - PADDING * 2, height: size.height - PADDING * 2 };

/** Room for small differences between this measurement and the browser's. */
const SLACK = 4;

const component = (id: (typeof COMPONENT_IDS)[number]) => ({ id, name: COMPONENT_NAME_BY_ID[id] });

describe("newComponentSkeleton", () => {
  it("labels a new shape with the component's name at font size M (20), larger than the old S (16)", () => {
    expect(COMPONENT_LABEL_FONT_SIZE).toBe(20);
    const skeleton = newComponentSkeleton(component("rate-limiter"), { x: 40, y: 60 }) as unknown as Record<
      string,
      unknown
    >;
    expect(skeleton.label).toEqual({ text: "Rate Limiter", fontSize: 20 });
    expect(skeleton).toMatchObject({
      type: "rectangle",
      x: 40,
      y: 60,
      backgroundColor: componentLook("rate-limiter").backgroundColor,
      customData: { componentId: "rate-limiter" },
    });
  });

  it("sizes the shape with newComponentSize", () => {
    for (const id of ["sql-db", "batch-processor"] as const) {
      const skeleton = newComponentSkeleton(component(id), { x: 0, y: 0 }) as unknown as Record<string, unknown>;
      expect({ width: skeleton.width, height: skeleton.height }).toEqual(newComponentSize(component(id)));
    }
  });

  it("leaves reference drawings' labels as they were (S, 16)", () => {
    expect(REFERENCE_LABEL_FONT_SIZE).toBe(16);
  });
});

describe("newComponentSize", () => {
  it.each(COMPONENT_IDS)("fits the name of %s inside its shape, wrapped, without overflow", (id) => {
    const shape = shapeFor(COMPONENT_CATEGORY_BY_ID[id]);
    const size = newComponentSize(component(id));
    const room = roomFor(shape, size);
    const label = wrapText(COMPONENT_NAME_BY_ID[id], COMPONENT_LABEL_FONT_SIZE, room.width - SLACK);
    expect(label.width + SLACK).toBeLessThanOrEqual(room.width);
    expect(label.height + SLACK).toBeLessThanOrEqual(room.height);
    // At most two lines: a name never turns into a column of words.
    expect(label.height).toBeLessThanOrEqual(2 * COMPONENT_LABEL_FONT_SIZE * LINE_HEIGHT);
  });

  it("never makes a shape smaller than the default, and keeps rectangles at the default", () => {
    for (const id of COMPONENT_IDS) {
      const shape = shapeFor(COMPONENT_CATEGORY_BY_ID[id]);
      const size = newComponentSize(component(id));
      const base = SIZE_FOR(shape);
      expect(size.width).toBeGreaterThanOrEqual(base.width);
      expect(size.height).toBeGreaterThanOrEqual(base.height);
      if (shape === "rectangle") expect(size).toEqual(base);
    }
  });

  it("grows a shape for a long name rather than letting it overflow", () => {
    const long = { id: "service" as const, name: "Extraordinarily Long Internal Microservice Name" };
    const size = newComponentSize(long);
    const room = roomFor("rectangle", size);
    const label = wrapText(long.name, COMPONENT_LABEL_FONT_SIZE, room.width - SLACK);
    expect(label.height + SLACK).toBeLessThanOrEqual(room.height);
    expect(size.height).toBeGreaterThan(SIZE_FOR("rectangle").height);
  });
});
