"use client";

import { CircleAlertIcon, CircleCheckIcon, LoaderCircleIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { getEvaluatorStatusRequest } from "@/lib/api/evaluation-client";
import type { EvaluatorStatus } from "@/lib/evaluation/types";
import { cliErrorHint } from "@/lib/evaluation/view";
import { cn } from "@/lib/utils";

export type EvaluatorCheck =
  | { state: "checking" }
  /** The status could not be fetched (server unreachable, error response). */
  | { state: "failed"; error: string }
  | { state: "checked"; status: EvaluatorStatus };

/**
 * Whether the Claude Code CLI can run here (`claude --version`, cached by the server), asked each time the
 * page is shown. `retry` asks again after a failed check.
 */
export function useEvaluatorStatus(): { check: EvaluatorCheck; unavailable: boolean; retry: () => void } {
  const [check, setCheck] = useState<EvaluatorCheck>({ state: "checking" });
  const [round, setRound] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    getEvaluatorStatusRequest(controller.signal).then(
      (status) => {
        if (!controller.signal.aborted) setCheck({ state: "checked", status });
      },
      (err: unknown) => {
        if (!controller.signal.aborted) setCheck({ state: "failed", error: err instanceof Error ? err.message : String(err) });
      },
    );
    return () => controller.abort();
  }, [round]);
  const retry = useCallback(() => {
    setCheck({ state: "checking" });
    setRound((n) => n + 1);
  }, []);
  return { check, unavailable: check.state === "checked" && !check.status.available, retry };
}

const Cli = () => <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">claude</code>;

function FixText({ hint }: { hint: "login" | "install" }) {
  return hint === "login" ? (
    <>
      Run <Cli /> in a terminal once to log in, then try again.
    </>
  ) : (
    <>
      Install Claude Code (or set CLAUDE_BIN to its path), then run <Cli /> once in a terminal to log in.
    </>
  );
}

/**
 * How to fix a CLI error, when it is one the user can fix: log in, or install the CLI. `only` limits it to
 * one kind (e.g. login, where the status line already covers installing).
 */
export function CliErrorFix({ error, only, className }: { error: string; only?: "login" | "install"; className?: string }) {
  const hint = cliErrorHint(error);
  if (!hint || (only && hint !== only)) return null;
  return (
    <p className={cn("text-[13px] text-muted-foreground", className)}>
      <FixText hint={hint} />
    </p>
  );
}

/** "Claude Code 2.1.3 is ready", or why it can't run and how to fix that. */
export function EvaluatorStatusLine({
  check,
  onRetry,
  className,
}: {
  check: EvaluatorCheck;
  onRetry: () => void;
  className?: string;
}) {
  if (check.state === "checking") {
    return (
      <p className={cn("flex items-center gap-1.5 text-[13px] text-muted-foreground", className)}>
        <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        Checking Claude Code…
      </p>
    );
  }
  if (check.state === "failed") {
    return (
      <p className={cn("flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground", className)}>
        <CircleAlertIcon className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        <span>Couldn&apos;t check Claude Code: {check.error}</span>
        <button
          type="button"
          onClick={onRetry}
          className="font-medium text-foreground underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          Retry
        </button>
      </p>
    );
  }
  const { status } = check;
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
  const error = status.error ?? "Claude Code is not available.";
  return (
    <div role="alert" className={cn("flex gap-2 text-[13px]", className)}>
      <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0">
        <p className="font-medium text-destructive">The evaluator can&apos;t run: {error}</p>
        <p className="mt-0.5 text-muted-foreground">
          <FixText hint={cliErrorHint(error) === "login" ? "login" : "install"} />
        </p>
      </div>
    </div>
  );
}
