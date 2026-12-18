import { icons, type LucideIcon } from "lucide-react";

/** "hard-drive" -> "HardDrive". */
export function pascalCase(kebab: string): string {
  return kebab.replace(/(^|-)([a-z0-9])/g, (_, __, c: string) => c.toUpperCase());
}

/** Lucide icon for a kebab-case name, or the neutral fallback for an unknown one. */
export function lucideIcon(name: string): LucideIcon {
  return (icons as Record<string, LucideIcon>)[pascalCase(name)] ?? icons.Box;
}
