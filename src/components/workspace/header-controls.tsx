"use client";

import { CheckIcon, CloudAlertIcon, CopyPlusIcon, LoaderCircleIcon, RotateCwIcon } from "lucide-react";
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
 * Shown once another tab saved a newer drawing: this tab's drawing is no longer saved (its notes still
 * are) until the page is reloaded. When this tab's drawing has edits of its own (`hasChanges`), they can
 * be copied to a new attempt, and reloading asks first, as it discards them.
 */
export function SceneConflictNotice({
  hasChanges,
  onCopy,
  onReload,
}: {
  hasChanges: boolean;
  /** Resolves false when copying failed. */
  onCopy: () => Promise<boolean>;
  onReload: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [copying, setCopying] = useState(false);
  // Nothing left to discard (the drawing was copied): nothing to confirm either. Next keeps this page
  // after the copy opens, and Back must not bring the dialog back.
  if (!hasChanges && confirming) setConfirming(false);
  async function copy() {
    setCopying(true);
    const copied = await onCopy();
    setCopying(false);
    if (copied) setConfirming(false);
  }
  const copyLabel = (
    <>
      {copying ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <CopyPlusIcon />}
      Copy my version
    </>
  );
  return (
    <div role="status" className="flex items-center gap-2 text-[12px] whitespace-nowrap text-amber-700 dark:text-amber-400">
      <CloudAlertIcon aria-hidden className="size-3.5" />
      Changed in another tab — reload to continue
      {hasChanges && (
        <Tooltip>
          <TooltipTrigger
            render={<Button size="xs" variant="outline" disabled={copying} aria-busy={copying} onClick={copy} />}
          >
            {copyLabel}
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-72">
            Keep the drawing as it is in this tab: copy it, with your notes, to a new attempt of this question.
          </TooltipContent>
        </Tooltip>
      )}
      <Button size="xs" variant="outline" onClick={() => (hasChanges ? setConfirming(true) : onReload())}>
        <RotateCwIcon />
        Reload
      </Button>
      <Dialog open={confirming} onOpenChange={(next) => !copying && setConfirming(next)}>
        <DialogContent showCloseButton={!copying} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Discard the drawing in this tab?</DialogTitle>
            <DialogDescription>
              Your changes in this tab will be discarded: the drawing was changed in another tab, and reloading
              shows that version. To keep yours, copy it to a new attempt.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={copying} />}>Keep working</DialogClose>
            <Button variant="outline" disabled={copying} aria-busy={copying} onClick={copy}>
              {copyLabel}
            </Button>
            <Button variant="destructive" disabled={copying} onClick={onReload}>
              Discard and reload
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * The Finish button and its confirmation. `onFinish` resolves to false when finishing failed. `isEmpty`
 * and `hasUnsent` are asked when the dialog opens: an empty attempt (nothing drawn, no notes, nothing
 * typed to the interviewer) gets a warning, as it doesn't count towards solving the question; so does a
 * message still in the box to the interviewer, which finishing would leave unsaid.
 */
export function FinishDialog({
  onFinish,
  isEmpty,
  hasUnsent,
}: {
  onFinish: () => Promise<boolean>;
  isEmpty: () => boolean;
  hasUnsent: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [unsent, setUnsent] = useState(false);
  const [finishing, setFinishing] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !finishing && setOpen(next)}>
      <Button
        size="sm"
        onClick={() => {
          setEmpty(isEmpty());
          setUnsent(hasUnsent());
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
              You haven&apos;t drawn anything, written notes or told the interviewer about your design. Finish
              anyway? An empty attempt doesn&apos;t count as solving the question.
            </DialogDescription>
          ) : (
            <DialogDescription>
              Your design and notes are saved and become read-only. Next you compare them with the reference
              solution.
            </DialogDescription>
          )}
          {unsent && (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              You have an unsent message to the interviewer: send it first, or finish without it.
            </p>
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
