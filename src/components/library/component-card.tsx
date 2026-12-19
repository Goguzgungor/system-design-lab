import { createElement } from "react";
import { Markdown } from "@/components/markdown/markdown";
import { Badge } from "@/components/ui/badge";
import { componentLook } from "@/lib/canvas/styles";
import { COMPONENT_SECTIONS } from "@/lib/content/constants";
import type { ComponentDoc } from "@/lib/content/parse";
import { lucideIcon } from "@/lib/icons";
import { componentCategoryLabel } from "@/lib/labels";
import { cn } from "@/lib/utils";

/**
 * A component's card. The library search reads its text from the page; `data-search-skip` marks the
 * labels every card repeats (category, section headings), which would otherwise match every card.
 */
export function ComponentCard({ doc }: { doc: ComponentDoc }) {
  const look = componentLook(doc.id);
  return (
    <article
      id={doc.id}
      className="scroll-mt-40 rounded-xl border bg-card p-4 text-card-foreground transition-shadow target:border-ring target:ring-3 target:ring-ring/40"
    >
      <header className="flex items-start gap-3">
        <span
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-lg text-[#1e1e1e]",
            // A hollow type (Client) keeps its outline, as on the canvas.
            look.tone === "hollow" && "border border-[#1e1e1e]/40",
          )}
          style={{ backgroundColor: look.backgroundColor }}
        >
          {createElement(lucideIcon(doc.icon), { className: "size-4.5", "aria-hidden": true })}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-base font-medium">{doc.name}</h3>
            <Badge variant="outline" data-search-skip>
              {componentCategoryLabel(doc.category)}
            </Badge>
          </div>
          {doc.aliases.length > 0 && (
            <p className="mt-0.5 text-xs text-muted-foreground">Related: {doc.aliases.join(", ")}</p>
          )}
        </div>
      </header>
      <Markdown source={doc.intro} className="mt-3 text-sm" />
      {doc.examples.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          <span className="font-medium">Examples:</span> {doc.examples.join(", ")}
        </p>
      )}
      <div className="mt-3 divide-y border-t">
        {COMPONENT_SECTIONS.map((heading) => (
          <details key={heading} className="group py-2">
            <summary data-search-skip className="cursor-pointer list-none text-sm font-medium text-muted-foreground select-none hover:text-foreground group-open:text-foreground [&::-webkit-details-marker]:hidden">
              <span className="mr-1.5 inline-block text-xs transition-transform group-open:rotate-90">&#9656;</span>
              {heading}
            </summary>
            <Markdown source={doc.sections[heading]} className="mt-2 pl-4 text-sm" />
          </details>
        ))}
      </div>
    </article>
  );
}
