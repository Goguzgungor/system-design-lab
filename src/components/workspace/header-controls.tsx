"use client";

import { CheckIcon, CloudAlertIcon, LoaderCircleIcon, RotateCwIcon } from "lucide-react";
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
import type { SaveError, SaveState } from "@/lib/workspace/save-queue";

/**
 * "Saved" / "Saving…" / "Unsaved — retrying" (the server is unreachable or failing) / "Not saved" (the
 * server rejected the change; the reason is in the tooltip) in the workspace header.
 */
export function SaveStatus({
  state,
  error,
  confirmed,
}: {
  state: SaveState;
  error: SaveError | null;
  confirmed: boolean;
}) {
  const rejected = state === "error" && error?.retrying === false;
  const [Icon, label] =
    state === "error"
      ? [CloudAlertIcon, rejected ? "Not saved" : "Unsaved — retrying"]
      : state === "idle"
        ? [CheckIcon, "Saved"]
        : [LoaderCircleIcon, "Saving…"];
  const hint =
    state !== "error"
      ? "Saves automatically. Ctrl/⌘ S saves now."
      : rejected
        ? `Not saved: ${error.message.replace(/\.$/, "")}. Your next edit is tried again.`
        : `Couldn't reach the server${error ? ` (${error.message})` : ""}; trying again every few seconds. Keep this tab open until it is back.`;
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
              rejected && "text-destructive dark:text-destructive",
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
      <TooltipContent side="bottom" className="max-w-80">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Shown instead of the save status once another tab saved a newer drawing: this tab's drawing is no
 * longer saved (its notes still are) until the page is reloaded.
 */
export function SceneConflictNotice() {
  return (
    <div role="status" className="flex items-center gap-2 text-[12px] whitespace-nowrap text-amber-700 dark:text-amber-400">
      <CloudAlertIcon aria-hidden className="size-3.5" />
      Changed in another tab — reload to continue
      <Button size="xs" variant="outline" onClick={() => window.location.reload()}>
        <RotateCwIcon />
        Reload
      </Button>
    </div>
  );
}

/**
 * The Finish button and its confirmation. `onFinish` resolves to false when finishing failed. `isEmpty`
 * is asked when the dialog opens: an empty attempt (nothing drawn, no notes) gets a warning, as it
 * doesn't count towards solving the question.
 */
export function FinishDialog({ onFinish, isEmpty }: { onFinish: () => Promise<boolean>; isEmpty: () => boolean }) {
  const [open, setOpen] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [finishing, setFinishing] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !finishing && setOpen(next)}>
      <Button
        size="sm"
        onClick={() => {
          setEmpty(isEmpty());
          setOpen(true);
        }}
      >
        Finish
      </Button>
      <DialogContent showCloseButton={!finishing}>
        <DialogHeader>
          <DialogTitle>{empty ? "Finish an empty attempt?" : "Finish this attempt?"}</DialogTitle>
          {empty ? (
            <DialogDescription>
              You haven&apos;t drawn anything or written notes. Finish anyway? An empty attempt doesn&apos;t
              count as solving the question.
            </DialogDescription>
          ) : (
            <DialogDescription>
              Your design and notes are saved and become read-only. Next you compare them with the reference
              solution.
            </DialogDescription>
          )}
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
            {empty ? "Finish anyway" : "Finish attempt"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
