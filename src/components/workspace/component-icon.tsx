import "server-only";
import type { LucideProps } from "lucide-react";
import { createElement } from "react";
import { lucideIcon } from "@/lib/icons";

/**
 * A component's lucide icon by its frontmatter name (kebab-case). Rendered on the server and passed to
 * client components as an element, so the browser never downloads the whole icon set.
 */
export function ComponentIcon({ name, ...props }: { name: string } & LucideProps) {
  return createElement(lucideIcon(name), { "aria-hidden": true, ...props });
}
