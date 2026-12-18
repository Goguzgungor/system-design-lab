import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./markdown";

const render = (source: string) => renderToStaticMarkup(<Markdown source={source} />);

const GRAPH_BLOCK = [
  "```graph",
  "title: Read path",
  "nodes:",
  "  - id: client",
  "    type: client",
  "  - id: cache",
  "    type: cache",
  "edges:",
  "  - from: client",
  "    to: cache",
  "```",
].join("\n");

describe("Markdown", () => {
  it("renders headings, emphasis, lists and inline code", () => {
    const html = render("### Reads\n\nUse **Redis** and `GET /{code}`.\n\n- one\n- two");
    expect(html).toMatch(/<h3[^>]*>Reads<\/h3>/);
    expect(html).toMatch(/<strong[^>]*>Redis<\/strong>/);
    expect(html).toMatch(/<code[^>]*>GET \/\{code\}<\/code>/);
    expect(html.match(/<li[^>]*>/g)).toHaveLength(2);
  });

  it("renders GFM tables inside a horizontally scrollable wrapper", () => {
    const html = render("| Store | Reads |\n|---|---|\n| Redis | 100K/s |");
    expect(html).toMatch(/<div[^>]*overflow-x-auto[^>]*><table/);
    expect(html).toMatch(/<th[^>]*>Store<\/th>/);
    expect(html).toMatch(/<td[^>]*>100K\/s<\/td>/);
  });

  it("renders a graph code block as a diagram instead of code", () => {
    const html = render(`Intro\n\n${GRAPH_BLOCK}\n\nOutro`);
    expect(html).toContain('data-slot="graph-diagram"');
    expect(html).toContain("Read path");
    expect(html).not.toContain("<pre");
    expect(html).not.toContain("type: cache");
  });

  it("shows an inline error for an invalid graph block", () => {
    const html = render("```graph\nnodes: [\n```");
    expect(html).toContain('data-slot="graph-diagram-error"');
    expect(html).toContain("graph YAML");
  });

  it("renders other code blocks as monospace preformatted text with their language", () => {
    const html = render("```http\nGET /api/v1/links HTTP/1.1\n```");
    expect(html).toMatch(/<pre[^>]*font-mono/);
    expect(html).toContain("GET /api/v1/links HTTP/1.1");
    expect(html).toContain(">http<");
    expect(html).not.toContain("graph-diagram");
  });

  it("opens external links in a new tab and keeps internal links in place", () => {
    const html = render("[Redis](https://redis.io) and [questions](/questions)");
    const [external, internal] = html.match(/<a [^>]*>/g) ?? [];
    expect(external).toContain('href="https://redis.io"');
    expect(external).toContain('target="_blank"');
    expect(external).toContain('rel="noreferrer"');
    expect(internal).toContain('href="/questions"');
    expect(internal).not.toContain("target=");
  });

  it("keeps the classes remark-gfm adds: hidden footnote heading, task lists", () => {
    const footnote = render("A claim.[^1]\n\n[^1]: The source.");
    expect(footnote).toMatch(/<h2[^>]*class="[^"]*\bsr-only\b[^"]*"[^>]*>Footnotes<\/h2>/);
    const tasks = render("- [x] shard the table\n- [ ] add a cache");
    expect(tasks).toMatch(/<ul[^>]*class="[^"]*\bcontains-task-list\b/);
    expect(tasks.match(/<li[^>]*class="[^"]*\btask-list-item\b/g)).toHaveLength(2);
    expect(tasks).toContain('type="checkbox"');
  });

  it("does not render raw HTML from the source", () => {
    const html = render("<script>alert(1)</script>\n\nSafe text");
    expect(html).not.toContain("<script");
    expect(html).toContain("Safe text");
  });
});
