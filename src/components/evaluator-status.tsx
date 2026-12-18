"use client";

import { CircleAlertIcon, CircleCheckIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { getEvaluatorStatusRequest } from "@/lib/api/evaluation-client";
import type { EvaluatorStatus } from "@/lib/evaluation/types";
import { cn } from "@/lib/utils";

/**
 * Whether the Claude Code CLI can run here (`claude --version`), checked each time the page is shown.
 * Null while checking, or when the check itself could not be made (the server is unreachable).
 */
export function useEvaluatorStatus(): EvaluatorStatus | null {
  const [status, setStatus] = useState<EvaluatorStatus | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    getEvaluatorStatusRequest(controller.signal).then(
      (next) => {
        if (!controller.signal.aborted) setStatus(next);
      },
      () => {
        // Unknown: starting an evaluation will say what is wrong.
      },
    );
    return () => controller.abort();
  }, []);
  return status;
}

/** "Claude Code 2.1.3 is ready", or why it can't run and how to fix that. */
export function EvaluatorStatusLine({ status, className }: { status: EvaluatorStatus | null; className?: string }) {
  if (!status) {
    return (
      <p className={cn("flex items-center gap-1.5 text-[13px] text-muted-foreground", className)}>
        <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        Checking Claude Code…
      </p>
    );
  }
  if (status.available) {
    // `claude --version` prints e.g. "2.1.3 (Claude Code)".
    const version = status.version?.replace(/\s*\(Claude Code\)\s*$/i, "");
    return (
      <p className={cn("flex items-center gap-1.5 text-[13px] text-muted-foreground", className)}>
        <CircleCheckIcon className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
        Claude Code {version} is ready
      </p>
    );
  }
  return (
    <div role="alert" className={cn("flex gap-2 text-[13px]", className)}>
      <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0">
        <p className="font-medium text-destructive">The evaluator can&apos;t run: {status.error ?? "Claude Code is not available."}</p>
        <p className="mt-0.5 text-muted-foreground">
          Install Claude Code and run <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">claude</code> once to
          log in.
        </p>
      </div>
    </div>
  );
}
