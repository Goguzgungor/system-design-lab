"use client";

import { CircleAlertIcon, CircleCheckIcon, LoaderCircleIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { getEvaluatorStatusRequest } from "@/lib/api/evaluation-client";
import type { EvaluatorStatus } from "@/lib/evaluation/types";
import { cliErrorHint, type CliErrorHint } from "@/lib/evaluation/view";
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

const Code = ({ children }: { children: ReactNode }) => (
  <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{children}</code>
);
const Cli = () => <Code>claude</Code>;

/** What to do after a run with `model` (unknown: undefined) ran out of time. */
function TimeoutText({ model }: { model?: string }) {
  const longer = (
    <>
      start the app with a higher <Code>CLAUDE_TIMEOUT_MS</Code>
    </>
  );
  if (model === "sonnet") return <>Sonnet ran out of time: try again, or {longer}.</>;
  const why =
    model === "opus" ? "Opus can take several minutes" : model ? `The run with ${model} ran out of time` : "The run ran out of time";
  return (
    <>
      {why}: switch the model to sonnet in{" "}
      <Link href="/settings" className="font-medium text-foreground underline underline-offset-4 hover:no-underline">
        Settings
      </Link>{" "}
      for a faster run, or {longer}.
    </>
  );
}

function FixText({ hint, model }: { hint: CliErrorHint; model?: string }) {
  if (hint === "login") {
    return (
      <>
        Run <Cli /> in a terminal once to log in, then try again.
      </>
    );
  }
  if (hint === "timeout") return <TimeoutText model={model} />;
  return (
    <>
      Install Claude Code (or set CLAUDE_BIN to its path), then run <Cli /> once in a terminal to log in.
    </>
  );
}

/**
 * How to fix a CLI error, when it is one the user can fix: log in, install the CLI, or give a slow run
 * more room. `only` limits it to some kinds (e.g. not installing, where the status line covers that).
 * `model` is the model of the failed run, named in the timeout advice.
 */
export function CliErrorFix({
  error,
  only,
  model,
  className,
}: {
  error: string;
  only?: readonly CliErrorHint[];
  model?: string;
  className?: string;
}) {
  const hint = cliErrorHint(error);
  if (!hint || (only && !only.includes(hint))) return null;
  return (
    <p className={cn("text-[13px] text-muted-foreground", className)}>
      <FixText hint={hint} model={model} />
    </p>
  );
}

/**
 * "Claude Code 2.1.3 is ready", or why it can't run and how to fix that. `interviewer`: where the candidate
 * reads it (the review's evaluation card), the check and the ready line name the interviewer, not the tool
 * behind it; Settings keeps the technical wording. Why it can't run, and the fix, stay technical: that is
 * what the owner has to act on.
 */
export function EvaluatorStatusLine({
  check,
  onRetry,
  interviewer = false,
  className,
}: {
  check: EvaluatorCheck;
  onRetry: () => void;
  interviewer?: boolean;
  className?: string;
}) {
  const subject = interviewer ? "the interviewer" : "Claude Code";
  if (check.state === "checking") {
    return (
      <p className={cn("flex items-center gap-1.5 text-[13px] text-muted-foreground", className)}>
        <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        Checking {subject}…
      </p>
    );
  }
  if (check.state === "failed") {
    return (
      <p className={cn("flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground", className)}>
        <CircleAlertIcon className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        <span>
          Couldn&apos;t check {subject}: {check.error}
        </span>
        <RetryButton onClick={onRetry}>Retry</RetryButton>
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
        {interviewer ? "Interviewer ready" : <>Claude Code {version} is ready</>}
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
          <FixText hint={cliErrorHint(error) === "login" ? "login" : "install"} />{" "}
          {/* After installing or logging in; the server checks a missing CLI again after 2 seconds. */}
          <RetryButton onClick={onRetry}>Check again</RetryButton>
        </p>
      </div>
    </div>
  );
}

function RetryButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="font-medium text-foreground underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {children}
    </button>
  );
}
