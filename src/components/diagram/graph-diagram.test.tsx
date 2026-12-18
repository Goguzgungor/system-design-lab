import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Graph } from "@/lib/content/schema";
import { GraphDiagram } from "./graph-diagram";

const graph: Graph = {
  title: "Write path",
  direction: "LR",
  nodes: [
    { id: "api", type: "app-server" },
    { id: "db", type: "sql-db" },
  ],
  edges: [{ from: "api", to: "db", style: "solid" }],
};

describe("GraphDiagram (first render)", () => {
  it("shows a loading skeleton sized like the diagram, the title as caption and Enlarge disabled", () => {
    const html = renderToStaticMarkup(<GraphDiagram graph={graph} />);
    expect(html).toContain('data-slot="graph-diagram"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/aspect-ratio:\s*[\d.]+ ?\/ ?[\d.]+/);
    // Labels never shrink below 11px inline: past that the drawing scrolls sideways.
    expect(html).toMatch(/min-width:\s*\d+px/);
    expect(html).toContain("overflow-x-auto");
    expect(html).toMatch(/<figcaption[^>]*><span[^>]*>Write path<\/span>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Enlarge<\/button>/);
  });

  it("parses a YAML string", () => {
    const yaml = "nodes:\n  - id: a\n    type: client\n  - id: b\n    type: cdn\nedges:\n  - from: a\n    to: b\n";
    const html = renderToStaticMarkup(<GraphDiagram graph={yaml} />);
    expect(html).toContain('data-slot="graph-diagram"');
    expect(html).not.toContain("graph-diagram-error");
  });

  it("shows the validation errors for an invalid graph instead of a diagram", () => {
    const yaml = "nodes:\n  - id: a\n    type: not-a-component\n";
    const html = renderToStaticMarkup(<GraphDiagram graph={yaml} />);
    expect(html).toContain('data-slot="graph-diagram-error"');
    expect(html).toContain("not-a-component");
    expect(html).not.toContain('data-slot="graph-diagram"');
    // Static content: not announced as an alert on page load.
    expect(html).toContain('role="note"');
    expect(html).not.toContain('role="alert"');
  });
});
