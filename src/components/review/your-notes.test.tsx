import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { NoteSection } from "@/lib/attempts/types";
import { YourNotes } from "./your-notes";

const blank: Record<NoteSection, string> = { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" };
const render = (notes: Partial<Record<NoteSection, string>>) =>
  renderToStaticMarkup(<YourNotes notes={{ ...blank, ...notes }} />);

describe("YourNotes", () => {
  // Typed under a timer: no blank line between a list and the plain line after it.
  const requirements = [
    "Functional",
    "- Real-time 1:1 chat",
    "- Multi-device (phone + desktop)",
    "Non-functional",
    "- Low latency",
    "Out of scope: video calls",
  ].join("\n");
  const html = render({ requirements });

  it("keeps a plain line typed after a list out of the list's last item", () => {
    expect(html).toMatch(/<li[^>]*>Multi-device \(phone \+ desktop\)<\/li>/);
    expect(html).toMatch(/<p[^>]*>Non-functional<\/p>/);
    expect(html).toMatch(/<li[^>]*>Low latency<\/li>/);
    expect(html).toMatch(/<p[^>]*>Out of scope: video calls<\/p>/);
  });

  it("keeps a numbered item typed after a plain line a list item", () => {
    const flows = render({ deepDives: "1. Write path\nclient -> LB\n2. Read path" });
    expect(flows).toMatch(/<ol[^>]*>\s*<li[^>]*>Write path<\/li>\s*<\/ol>\s*<p[^>]*>client -&gt; LB<\/p>/);
    expect(flows).toMatch(/<ol start="2"[^>]*>\s*<li[^>]*>Read path<\/li>\s*<\/ol>/);
  });

  it("keeps each typed line on a line of its own", () => {
    expect(html).toMatch(/<p[^>]*>Functional<\/p>/);
    expect(render({ api: "POST /messages\nGET /messages?after=seq" })).toMatch(
      /POST \/messages<br\/>\s*GET \/messages\?after=seq/,
    );
  });
});
