import "server-only";
import { BoxIcon, icons, type LucideProps } from "lucide-react";

const pascal = (kebab: string) => kebab.replace(/(^|-)([a-z0-9])/g, (_, __, c: string) => c.toUpperCase());

/**
 * A component's lucide icon by its frontmatter name (kebab-case). Rendered on the server and passed to
 * client components as an element, so the browser never downloads the whole icon set.
 */
export function ComponentIcon({ name, ...props }: { name: string } & LucideProps) {
  const Icon = icons[pascal(name) as keyof typeof icons] ?? BoxIcon;
  return <Icon aria-hidden {...props} />;
}
