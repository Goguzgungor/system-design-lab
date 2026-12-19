"use client";

import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * A button that can be held back for a `heldFor` reason, shown as its tooltip. While held it does nothing
 * but stays focusable and hoverable (a disabled button gets neither), so the reason can be read. Without a
 * reason it is a plain `Button`.
 */
export function HeldButton({ heldFor, className, ...props }: ComponentProps<typeof Button> & { heldFor: string | null }) {
  if (!heldFor) return <Button className={className} {...props} />;
  const { children, ...rest } = props;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button {...rest} disabled focusableWhenDisabled className={cn("aria-disabled:opacity-50", className)} />}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{heldFor}</TooltipContent>
    </Tooltip>
  );
}
