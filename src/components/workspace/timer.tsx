"use client";

import { PauseIcon, PlayIcon, TimerIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  countdown,
  createStopwatch,
  formatClock,
  timerCue,
  type Countdown,
  type Stopwatch,
  type TimerCue,
} from "@/lib/workspace/timer";

/**
 * The attempt's stopwatch, counting up from the stored seconds. It runs only while the workspace is
 * mounted and the tab is visible, unless the user paused it.
 */
export function useStopwatch(initialSeconds: number): Stopwatch {
  const [stopwatch] = useState(() => createStopwatch(initialSeconds, () => performance.now(), ["hidden"]));
  useEffect(() => {
    const sync = () =>
      document.visibilityState === "hidden" ? stopwatch.pause("hidden") : stopwatch.resume("hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      stopwatch.pause("hidden");
    };
  }, [stopwatch]);
  return stopwatch;
}

const TONE: Record<Countdown["tone"], string> = {
  normal: "text-foreground",
  warning: "text-amber-600 dark:text-amber-400",
  over: "text-red-600 dark:text-red-400",
};

function announce(cue: TimerCue) {
  if (cue === "five-minutes-left") {
    toast.info("5 minutes left", { description: "Time to wrap up: check the requirements and note your trade-offs." });
  } else {
    toast.warning("Time's up", { description: "Finish when you're ready; the timer keeps counting the overrun." });
  }
}

/**
 * Time left against the question's limit (amber from 5 minutes left, red once over), with pause/resume.
 * A toast says when 5 minutes are left and when the time is up (once each, as the clock passes them).
 */
export function Timer({ stopwatch, timeLimitMinutes }: { stopwatch: Stopwatch; timeLimitMinutes: number }) {
  const [elapsed, setElapsed] = useState(() => stopwatch.elapsedSeconds());
  const [paused, setPaused] = useState(() => stopwatch.isPausedBy("user"));
  // The count last shown; kept while the page is hidden, so coming back doesn't repeat a cue.
  const shownRef = useRef<number | null>(null);

  useEffect(() => {
    const update = () => {
      const now = stopwatch.elapsedSeconds();
      const cue = timerCue(shownRef.current ?? now, now, timeLimitMinutes);
      shownRef.current = now;
      if (cue) announce(cue);
      setElapsed(now);
      setPaused(stopwatch.isPausedBy("user"));
    };
    const unsubscribe = stopwatch.subscribe(update);
    const interval = window.setInterval(update, 250);
    return () => {
      unsubscribe();
      window.clearInterval(interval);
    };
  }, [stopwatch, timeLimitMinutes]);

  const { seconds, tone } = countdown(elapsed, timeLimitMinutes);
  const clock = `${formatClock(seconds)} ${tone === "over" ? "over" : "left"}`;
  const toggleLabel = paused ? "Resume timer" : "Pause timer";

  return (
    <div className="flex items-center">
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              role="timer"
              aria-label={`${clock}${paused ? ", paused" : ""}`}
              data-tone={tone}
              className={cn(
                "flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] font-medium tabular-nums",
                TONE[tone],
                paused && "opacity-55",
              )}
            />
          }
        >
          <TimerIcon className="size-3.5" aria-hidden />
          {clock}
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {formatClock(elapsed)} of {timeLimitMinutes} min{paused ? " · paused" : ""}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={toggleLabel}
              onClick={() => (paused ? stopwatch.resume("user") : stopwatch.pause("user"))}
            />
          }
        >
          {paused ? <PlayIcon /> : <PauseIcon />}
        </TooltipTrigger>
        <TooltipContent side="bottom">{toggleLabel}</TooltipContent>
      </Tooltip>
    </div>
  );
}
