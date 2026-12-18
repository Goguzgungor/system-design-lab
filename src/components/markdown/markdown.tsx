import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { GraphDiagram } from "@/components/diagram/graph-diagram";
import { cn } from "@/lib/utils";

type HastElement = NonNullable<ExtraProps["node"]>;
type HastChild = HastElement["children"][number];

/** react-markdown hands custom components the hast `node`; it must not reach the DOM. */
function dom<T extends ExtraProps>(props: T): Omit<T, "node"> {
  const rest = { ...props };
  delete rest.node;
  return rest;
}

function textOf(node: HastChild): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(textOf).join("");
  return "";
}

function languageOf(code: HastElement): string | null {
  const classes = code.properties.className;
  const lang = Array.isArray(classes)
    ? classes.map(String).find((c) => c.startsWith("language-"))
    : undefined;
  return lang ? lang.slice("language-".length) : null;
}

function CodeBlock({ code, language }: { code: string; language: string | null }) {
  const label = language && language !== "text" ? language : null;
  return (
    <div data-slot="code-block" className="my-4 overflow-hidden rounded-lg border bg-muted/40">
      {label && (
        <div className="flex h-7 items-center border-b px-3 text-[11px] font-medium tracking-wide text-muted-foreground uppercase select-none">
          {label}
        </div>
      )}
      <pre className="overflow-x-auto px-3.5 py-3 font-mono text-[12.5px] leading-5">
        <code>{code}</code>
      </pre>
    </div>
  );
}

// remark-gfm marks some elements with classes (footnote heading `sr-only`, task lists), so the
// overrides merge their own classes with the incoming ones.
const components: Components = {
  h1: (p) => <h1 {...dom(p)} className={cn(p.className, "mt-8 mb-3 text-xl font-semibold tracking-tight")} />,
  h2: (p) => <h2 {...dom(p)} className={cn(p.className, "mt-8 mb-3 text-lg font-semibold tracking-tight")} />,
  h3: (p) => <h3 {...dom(p)} className={cn(p.className, "mt-6 mb-2 text-[15px] font-semibold")} />,
  h4: (p) => <h4 {...dom(p)} className={cn(p.className, "mt-5 mb-1.5 text-sm font-semibold")} />,
  h5: (p) => <h5 {...dom(p)} className={cn(p.className, "mt-4 mb-1 text-sm font-medium")} />,
  h6: (p) => (
    <h6 {...dom(p)} className={cn(p.className, "mt-4 mb-1 text-sm font-medium text-muted-foreground")} />
  ),
  p: (p) => <p {...dom(p)} className={cn(p.className, "my-3")} />,
  ul: (p) => (
    <ul
      {...dom(p)}
      className={cn(
        p.className,
        "my-3 list-disc space-y-1 pl-5 marker:text-muted-foreground/60 [&_ol]:my-1 [&_ul]:my-1 [&.contains-task-list]:list-none [&.contains-task-list]:pl-1",
      )}
    />
  ),
  ol: (p) => (
    <ol
      {...dom(p)}
      className={cn(
        p.className,
        "my-3 list-decimal space-y-1 pl-5 marker:text-muted-foreground [&_ol]:my-1 [&_ul]:my-1",
      )}
    />
  ),
  li: (p) => <li {...dom(p)} className={cn(p.className, "pl-1 [&>input]:mr-1.5 [&>input]:align-middle")} />,
  strong: (p) => <strong {...dom(p)} className={cn(p.className, "font-semibold text-foreground")} />,
  del: (p) => <del {...dom(p)} className={cn(p.className, "text-muted-foreground")} />,
  blockquote: (p) => (
    <blockquote {...dom(p)} className={cn(p.className, "my-4 border-l-2 pl-4 text-muted-foreground")} />
  ),
  hr: (p) => <hr {...dom(p)} className={cn(p.className, "my-6")} />,
  a: (p) => {
    const external = /^https?:\/\//.test(p.href ?? "");
    return (
      <a
        {...dom(p)}
        {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
        className={cn(
          p.className,
          "font-medium underline decoration-foreground/30 underline-offset-2 transition-colors hover:decoration-foreground",
        )}
      />
    );
  },
  code: (p) => (
    <code
      {...dom(p)}
      className={cn(
        p.className,
        "rounded-[4px] bg-muted px-1 py-px font-mono text-[0.86em] text-foreground",
      )}
    />
  ),
  // Fenced blocks: `graph` becomes a diagram, everything else monospace text.
  pre: ({ node, children }) => {
    const code = node?.children[0];
    if (code?.type !== "element" || code.tagName !== "code") return <pre>{children}</pre>;
    const text = textOf(code).replace(/\n$/, "");
    const language = languageOf(code);
    if (language === "graph") return <GraphDiagram graph={text} />;
    return <CodeBlock code={text} language={language} />;
  },
  table: (p) => (
    <div className="my-4 overflow-x-auto rounded-lg border">
      <table {...dom(p)} className={cn(p.className, "w-full border-collapse text-[13px] leading-5")} />
    </div>
  ),
  thead: (p) => <thead {...dom(p)} className={cn(p.className, "bg-muted/50")} />,
  tbody: (p) => <tbody {...dom(p)} className={cn(p.className, "[&>tr:last-child>td]:border-b-0")} />,
  th: (p) => (
    <th {...dom(p)} className={cn(p.className, "border-b px-3 py-2 text-left align-bottom font-medium text-foreground")} />
  ),
  td: (p) => <td {...dom(p)} className={cn(p.className, "border-b px-3 py-2 align-top")} />,
  img: (p) => (
    // Content images are plain Markdown references with unknown sizes.
    // eslint-disable-next-line @next/next/no-img-element
    <img {...dom(p)} alt={p.alt ?? ""} className={cn(p.className, "my-4 max-w-full rounded-lg border")} />
  ),
};

/**
 * Renders content Markdown (GFM) with the app's typography. Raw HTML in the source is ignored.
 * Works in server and client components; `graph` blocks hydrate into diagrams on the client.
 */
export function Markdown({ source, className }: { source: string; className?: string }) {
  return (
    <div
      data-slot="markdown"
      className={cn("text-sm leading-6 text-foreground/90 [&>:first-child]:mt-0 [&>:last-child]:mb-0", className)}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
}
