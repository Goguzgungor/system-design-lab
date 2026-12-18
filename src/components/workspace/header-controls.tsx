"use client";

import { CheckIcon, CloudAlertIcon, LoaderCircleIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { SaveState } from "@/lib/workspace/save-queue";

/** "Saved" / "Saving…" / "Unsaved — retrying" in the workspace header. */
export function SaveStatus({ state, confirmed }: { state: SaveState; confirmed: boolean }) {
  const [Icon, label] =
    state === "error"
      ? [CloudAlertIcon, "Unsaved — retrying"]
      : state === "idle"
        ? [CheckIcon, "Saved"]
        : [LoaderCircleIcon, "Saving…"];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            role="status"
            data-state={state}
            className={cn(
              "flex h-7 items-center gap-1.5 px-1 text-[12px] whitespace-nowrap text-muted-foreground transition-colors",
              state === "error" && "text-amber-700 dark:text-amber-400",
              confirmed && state === "idle" && "text-foreground",
            )}
          />
        }
      >
        <Icon
          aria-hidden
          className={cn("size-3.5", state !== "idle" && state !== "error" && "animate-spin motion-reduce:animate-none")}
        />
        {label}
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {state === "error"
          ? "The server did not accept the last save; trying again every few seconds."
          : "Saves automatically. Ctrl/⌘ S saves now."}
      </TooltipContent>
    </Tooltip>
  );
}

/** The Finish button and its confirmation. `onFinish` resolves to false when finishing failed. */
export function FinishDialog({ onFinish }: { onFinish: () => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !finishing && setOpen(next)}>
      <Button size="sm" onClick={() => setOpen(true)}>
        Finish
      </Button>
      <DialogContent showCloseButton={!finishing}>
        <DialogHeader>
          <DialogTitle>Finish this attempt?</DialogTitle>
          <DialogDescription>
            Your design and notes are saved and become read-only. Next you compare them with the reference
            solution.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={finishing} />}>Keep working</DialogClose>
          <Button
            disabled={finishing}
            aria-busy={finishing}
            onClick={async () => {
              setFinishing(true);
              // Stays busy while the review page opens.
              if (!(await onFinish())) setFinishing(false);
            }}
          >
            {finishing && <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />}
            Finish attempt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
