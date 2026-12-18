"use client";

import { CopyIcon, EllipsisIcon, LoaderCircleIcon, SquarePenIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { EvaluationResult } from "@/components/attempts/evaluation-result";
import { StatusIcon } from "@/components/questions/question-status";
import { RelativeTime } from "@/components/relative-time";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { createAttemptRequest, deleteAttemptRequest } from "@/lib/api/attempts-client";
import type { Attempt } from "@/lib/attempts/types";
import { formatDuration, isOverTimeLimit } from "@/lib/format";
import { attemptHref, reviewHref } from "@/lib/routes";
import { cn } from "@/lib/utils";

/** What the table needs from an attempt; map on the server so notes never reach the client. */
export type AttemptRow = Pick<Attempt, "id" | "status" | "createdAt" | "elapsedSeconds" | "evaluation" | "finishedEmpty">;

interface NumberedAttempt {
  attempt: AttemptRow;
  /** 1 = the first attempt ever made on this question. */
  number: number;
}

/** Previous attempts on one question, newest first, with open / review / duplicate / delete. */
export function AttemptsTable({
  slug,
  attempts,
  timeLimitMinutes,
  now,
}: {
  slug: string;
  /** Newest first. */
  attempts: AttemptRow[];
  timeLimitMinutes: number;
  now: number;
}) {
  const router = useRouter();
  // Kept after the dialog closes so its text doesn't change during the closing animation.
  const [toDelete, setToDelete] = useState<NumberedAttempt | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, startDelete] = useTransition();
  const [duplicating, startDuplicate] = useTransition();

  if (attempts.length === 0) {
    return (
      <div className="rounded-xl border border-dashed px-5 py-5">
        <p className="text-sm font-medium">No attempts yet</p>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Starting one opens the canvas and notes with a {timeLimitMinutes}-minute timer. Every attempt stays listed
          here with its time and score.
        </p>
      </div>
    );
  }

  const numbered: NumberedAttempt[] = attempts.map((attempt, i) => ({ attempt, number: attempts.length - i }));

  function duplicate({ attempt, number }: NumberedAttempt) {
    startDuplicate(async () => {
      try {
        const copy = await createAttemptRequest(slug, attempt.id);
        toast.success(`Duplicated attempt ${number}`, { description: "Its diagram, notes and revealed clarifying questions were copied into a new attempt." });
        router.push(attemptHref(slug, copy.id));
      } catch (err) {
        toast.error(`Couldn't duplicate attempt ${number}`, { description: (err as Error).message });
        router.refresh(); // The list may be out of date (e.g. the attempt was deleted elsewhere).
      }
    });
  }

  function confirmDelete() {
    if (!toDelete) return;
    const { attempt, number } = toDelete;
    startDelete(async () => {
      try {
        await deleteAttemptRequest(slug, attempt.id);
        setConfirmOpen(false);
        toast.success("Attempt deleted");
        router.refresh();
      } catch (err) {
        toast.error(`Couldn't delete attempt ${number}`, { description: (err as Error).message });
        router.refresh();
      }
    });
  }

  return (
    <>
      <div className="overflow-hidden rounded-xl border">
        <Table aria-label="Attempts" className="table-fixed">
          <TableHeader className="bg-muted/40">
            <TableRow className="text-xs hover:bg-transparent [&>th]:h-9 [&>th]:font-medium [&>th]:text-muted-foreground">
              <TableHead className="w-24 pl-4">Attempt</TableHead>
              <TableHead className="w-24">Started</TableHead>
              <TableHead className="w-20">Time</TableHead>
              <TableHead className="w-36">Status</TableHead>
              <TableHead>Evaluation</TableHead>
              <TableHead className="w-32 pr-3 text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {numbered.map((item) => {
              const { attempt, number } = item;
              const finished = attempt.status === "finished";
              const overLimit = isOverTimeLimit(attempt.elapsedSeconds, timeLimitMinutes);
              return (
                <TableRow key={attempt.id} className="text-[13px]">
                  <TableCell className="pl-4">
                    <Link
                      href={attemptHref(slug, attempt.id)}
                      className="font-medium underline-offset-4 outline-none hover:underline focus-visible:underline"
                    >
                      Attempt {number}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    <RelativeTime iso={attempt.createdAt} now={now} />
                  </TableCell>
                  <TableCell
                    className={cn("tabular-nums", overLimit ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}
                    title={overLimit ? `Over the ${timeLimitMinutes}-minute limit` : `Limit ${timeLimitMinutes} min`}
                  >
                    {formatDuration(attempt.elapsedSeconds)}
                  </TableCell>
                  <TableCell>
                    {finished && attempt.finishedEmpty ? (
                      // Doesn't make the question solved (see computeProgress).
                      <span
                        className="inline-flex flex-wrap items-center gap-x-1.5"
                        title="Nothing drawn and no notes: doesn't count towards Solved"
                      >
                        <StatusIcon status="in-progress" />
                        Finished <span className="text-muted-foreground">· empty</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        <StatusIcon status={finished ? "solved" : "in-progress"} />
                        {finished ? "Finished" : "In progress"}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="truncate">
                    <EvaluationResult evaluation={attempt.evaluation} />
                  </TableCell>
                  <TableCell className="pr-3">
                    <div className="flex items-center justify-end gap-1">
                      <Link
                        href={finished ? reviewHref(slug, attempt.id) : attemptHref(slug, attempt.id)}
                        className={buttonVariants({ variant: finished ? "ghost" : "outline", size: "sm" })}
                      >
                        {finished ? "Review" : "Resume"}
                      </Link>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`More actions for attempt ${number}`}
                              disabled={duplicating}
                            />
                          }
                        >
                          {duplicating ? <LoaderCircleIcon className="animate-spin" /> : <EllipsisIcon />}
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-auto min-w-40">
                          {finished && (
                            <DropdownMenuItem render={<Link href={attemptHref(slug, attempt.id)} />}>
                              <SquarePenIcon />
                              Open attempt
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem onClick={() => duplicate(item)}>
                            <CopyIcon />
                            Duplicate
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => {
                              setToDelete(item);
                              setConfirmOpen(true);
                            }}
                          >
                            <Trash2Icon />
                            Delete attempt
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <Dialog open={confirmOpen} onOpenChange={(open) => !deleting && setConfirmOpen(open)}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Delete attempt {toDelete?.number}?</DialogTitle>
            <DialogDescription>
              Its diagram, notes and evaluation are removed from disk. This can&apos;t be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={deleting} />}>Cancel</DialogClose>
            <Button variant="destructive" onClick={confirmDelete} disabled={deleting}>
              {deleting && <LoaderCircleIcon className="animate-spin" />}
              Delete attempt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
