import { describe, expect, it } from "vitest";
import { createLabelEditWatch, fitLabelInShape, labelRoom, MAX_FIT_WIDTH } from "./label-fit";
import { LINE_HEIGHT, textWidth } from "./text";

type El = Record<string, unknown>;

/** A palette shape with its label as Excalidraw left it after an edit (wrapped by its own rules). */
function labelled(
  type: "rectangle" | "ellipse",
  label: { originalText: string; text: string },
  extra: El = {},
  textExtra: El = {},
): [El, El] {
  const shape: El = {
    id: "shape",
    type,
    x: 100,
    y: 200,
    width: 180,
    height: 91,
    angle: 0,
    version: 3,
    isDeleted: false,
    customData: { componentId: type === "ellipse" ? "search-index" : "service" },
    boundElements: [{ type: "text", id: "shape-label" }],
    ...extra,
  };
  const lines = label.text.split("\n").length;
  const text: El = {
    id: "shape-label",
    type: "text",
    containerId: "shape",
    x: 130,
    y: 220,
    width: 117,
    height: lines * 25,
    angle: 0,
    version: 7,
    isDeleted: false,
    fontSize: 20,
    fontFamily: 5,
    lineHeight: LINE_HEIGHT,
    textAlign: "center",
    verticalAlign: "middle",
    ...label,
    ...textExtra,
  };
  return [shape, text];
}

const ELASTIC = { originalText: "Elasticsearch (hotels, geo)", text: "Elasticsear\nch (hotels,\ngeo)" };

const byId = (elements: unknown[]) => new Map((elements as El[]).map((e) => [e.id as string, e]));

describe("fitLabelInShape", () => {
  it("widens an ellipse until its longest word fits, keeping its middle, and wraps the label between words", () => {
    const scene = labelled("ellipse", ELASTIC);
    const fitted = fitLabelInShape(scene, "shape");
    expect(fitted).not.toBeNull();
    const out = byId(fitted!);
    const shape = out.get("shape")!;
    const text = out.get("shape-label")!;

    // The longest word, with a little room for the browser's measurement, fits Excalidraw's label room.
    expect(labelRoom("ellipse", shape.width as number)).toBeGreaterThanOrEqual(textWidth("Elasticsearch", 20) + 4);
    expect((shape.x as number) + (shape.width as number) / 2).toBeCloseTo(100 + 90);
    expect(shape.y).toBe(200);
    expect(shape.version).toBe(4);

    // Lines break only between words, and nothing is lost.
    const lines = (text.text as string).split("\n");
    expect(lines.join(" ")).toBe("Elasticsearch (hotels, geo)");
    expect(lines).toContain("Elasticsearch");
    expect(text.originalText).toBe(ELASTIC.originalText);
    expect(text.height).toBe(lines.length * 20 * LINE_HEIGHT);
    expect(text.width).toBeCloseTo(Math.max(...lines.map((l) => textWidth(l, 20))));
    expect(text.version).toBe(8);
    // Centred in the shape, as Excalidraw centres a label.
    expect((text.x as number) + (text.width as number) / 2).toBeCloseTo((shape.x as number) + (shape.width as number) / 2, 0);
    expect((text.y as number) + (text.height as number) / 2).toBeCloseTo((shape.y as number) + (shape.height as number) / 2, 0);
  });

  it("widens a rectangle the same way", () => {
    const scene = labelled("rectangle", { originalText: "Internationalisation", text: "Internationalis\nation" }, { height: 72 });
    const out = byId(fitLabelInShape(scene, "shape")!);
    expect(labelRoom("rectangle", out.get("shape")!.width as number)).toBeGreaterThanOrEqual(textWidth("Internationalisation", 20) + 4);
    expect(out.get("shape-label")!.text).toBe("Internationalisation");
  });

  it("leaves a label alone when every word already fits", () => {
    expect(fitLabelInShape(labelled("ellipse", { originalText: "Search Index", text: "Search\nIndex" }), "shape")).toBeNull();
  });

  it("measures words as Excalidraw breaks them: after a hyphen as well as at spaces", () => {
    const label = { originalText: "write-through-cache", text: "write-\nthrough-\ncache" };
    expect(fitLabelInShape(labelled("ellipse", label), "shape")).toBeNull();
  });

  it("grows a shape whose label no longer fits its height", () => {
    const label = { originalText: "Elasticsearch for hotels and geo search", text: "Elasticsear\nch for\nhotels and\ngeo search" };
    const out = byId(fitLabelInShape(labelled("rectangle", label, { width: 120, height: 40 }), "shape")!);
    const shape = out.get("shape")!;
    const text = out.get("shape-label")!;
    expect(shape.height as number).toBeGreaterThanOrEqual((text.height as number) + 10);
    expect((shape.y as number) + (shape.height as number) / 2).toBeCloseTo(200 + 20);
  });

  it("moves the ends of arrows bound to the shape out with its outline", () => {
    const [shape, text] = labelled("ellipse", ELASTIC, {
      boundElements: [
        { type: "text", id: "shape-label" },
        { type: "arrow", id: "in" },
        { type: "arrow", id: "out" },
      ],
    });
    // Into the shape's left side, and out of its right side.
    const into: El = { id: "in", type: "arrow", x: 0, y: 245, points: [[0, 0], [96, 0]], width: 96, height: 0, version: 1, endBinding: { elementId: "shape", focus: 0, gap: 4 } };
    const away: El = { id: "out", type: "arrow", x: 284, y: 245, points: [[0, 0], [100, 20]], width: 100, height: 20, version: 1, startBinding: { elementId: "shape", focus: 0, gap: 4 } };
    const out = byId(fitLabelInShape([shape, text, into, away], "shape")!);
    const grown = ((out.get("shape")!.width as number) - 180) / 2;
    const end = (a: El) => {
      const points = a.points as [number, number][];
      return { x: (a.x as number) + points[points.length - 1][0], y: (a.y as number) + points[points.length - 1][1] };
    };
    const start = (a: El) => ({ x: (a.x as number) + (a.points as [number, number][])[0][0], y: (a.y as number) + (a.points as [number, number][])[0][1] });

    const intoAfter = out.get("in")!;
    expect(start(intoAfter)).toEqual({ x: 0, y: 245 });
    expect(end(intoAfter).x).toBeCloseTo(96 - grown * (94 / 90), 0);
    expect(intoAfter.endBinding).toEqual(into.endBinding);
    expect(intoAfter.width).toBeCloseTo(end(intoAfter).x);

    const awayAfter = out.get("out")!;
    expect(start(awayAfter).x).toBeCloseTo(284 + grown * (94 / 90), 0);
    expect(end(awayAfter)).toEqual({ x: 384, y: 265 });
    expect((awayAfter.points as number[][])[0]).toEqual([0, 0]);
    expect(awayAfter.version).toBe(2);
  });

  it("leaves shapes that are not components, turned shapes and labels set to one side alone", () => {
    const [shape, text] = labelled("ellipse", ELASTIC);
    expect(fitLabelInShape([{ ...shape, customData: undefined }, text], "shape")).toBeNull();
    expect(fitLabelInShape([{ ...shape, angle: 0.3 }, text], "shape")).toBeNull();
    expect(fitLabelInShape([shape, { ...text, textAlign: "left" }], "shape")).toBeNull();
    expect(fitLabelInShape([shape, { ...text, isDeleted: true }], "shape")).toBeNull();
    expect(fitLabelInShape([shape, text], "missing")).toBeNull();
  });

  it("leaves a run of letters wider than any sensible shape to Excalidraw", () => {
    const word = "x".repeat(80);
    const label = { originalText: word, text: word.match(/.{1,12}/g)!.join("\n") };
    expect(textWidth(word, 20)).toBeGreaterThan(MAX_FIT_WIDTH);
    expect(fitLabelInShape(labelled("rectangle", label), "shape")).toBeNull();
  });

  it("does not change the scene it is given", () => {
    const scene = labelled("ellipse", ELASTIC);
    const before = structuredClone(scene);
    fitLabelInShape(scene, "shape");
    expect(scene).toEqual(before);
  });
});

describe("createLabelEditWatch", () => {
  /** The scene's labels, by the shape they are in (as Excalidraw keeps the typed text: originalText). */
  const scene = (labels: Record<string, string>) =>
    Object.entries(labels).map(([shape, text]) => ({
      id: `${shape}-label`,
      type: "text",
      containerId: shape,
      originalText: text,
      text: text.replace(" ", "\n"),
      isDeleted: false,
    }));

  it("names the shape once its label's edit ends with a new text, and nothing otherwise", () => {
    const watch = createLabelEditWatch();
    expect(watch(null, scene({ shape: "Search" }))).toBeNull();
    expect(watch({ id: "shape-label", containerId: "shape" }, scene({ shape: "Search" }))).toBeNull();
    expect(watch({ id: "shape-label", containerId: "shape" }, scene({ shape: "Elastic" }))).toBeNull();
    expect(watch(null, scene({ shape: "Elasticsearch (hotels)" }))).toBe("shape");
    expect(watch(null, scene({ shape: "Elasticsearch (hotels)" }))).toBeNull();
    // Free text has no shape to fit.
    expect(watch({ id: "free", containerId: null }, [])).toBeNull();
    expect(watch(null, [])).toBeNull();
  });

  it("leaves a label alone when its edit ends with the text it started with", () => {
    const watch = createLabelEditWatch();
    watch({ id: "shape-label", containerId: "shape" }, scene({ shape: "Elasticsearch (hotels)" }));
    watch({ id: "shape-label", containerId: "shape" }, scene({ shape: "Elasticsearch (hotels) x" }));
    expect(watch(null, scene({ shape: "Elasticsearch (hotels)" }))).toBeNull();
  });

  it("names a shape whose new label was typed in", () => {
    const watch = createLabelEditWatch();
    // Excalidraw adds the label's text element as the edit starts.
    watch({ id: "shape-label", containerId: "shape" }, []);
    expect(watch(null, scene({ shape: "Elasticsearch" }))).toBe("shape");
  });

  it("names the previous shape when editing moves straight to another label", () => {
    const watch = createLabelEditWatch();
    watch({ id: "a-label", containerId: "a" }, scene({ a: "One", b: "Two" }));
    expect(watch({ id: "b-label", containerId: "b" }, scene({ a: "One more", b: "Two" }))).toBe("a");
    expect(watch(undefined, scene({ a: "One more", b: "Two more" }))).toBe("b");
  });
});
