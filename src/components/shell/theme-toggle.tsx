"use client";

import { MonitorIcon, MoonIcon, SunIcon, type LucideIcon } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { setThemePreference, useReapplyStoredTheme, useThemePreference } from "@/hooks/use-theme";
import { parseThemePreference, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";

const OPTIONS: { value: ThemePreference; label: string; icon: LucideIcon }[] = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
];

/** Light / dark / system switch. Stacks vertically when the sidebar is collapsed to icons. */
export function ThemeToggle({ className }: { className?: string }) {
  const preference = useThemePreference();
  useReapplyStoredTheme();

  return (
    <ToggleGroup
      aria-label="Theme"
      value={[preference]}
      onValueChange={([next]) => {
        // Pressing the active option again empties the group; keep the current choice.
        if (next) setThemePreference(parseThemePreference(next));
      }}
      spacing={0.5}
      className={cn(
        "flex-row rounded-lg border border-sidebar-border bg-sidebar p-0.5 rail:flex-col",
        className,
      )}
    >
      {OPTIONS.map(({ value, label, icon: Icon }) => (
        <Tooltip key={value}>
          <TooltipTrigger
            render={
              <ToggleGroupItem
                value={value}
                aria-label={label}
                size="sm"
                className="size-7 min-w-0 rounded-md px-0 text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs dark:aria-pressed:bg-sidebar-accent"
              />
            }
          >
            <Icon />
          </TooltipTrigger>
          <TooltipContent side="top">{label}</TooltipContent>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}
