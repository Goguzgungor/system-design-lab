"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { patchAttemptRequest } from "@/lib/api/attempts-client";
import { CATEGORY_STYLE } from "@/lib/canvas/styles";
import { COMPONENT_CATEGORY_BY_ID, COMPONENT_NAME_BY_ID, type ComponentId } from "@/lib/content/constants";
import type { KeyPoint } from "@/lib/content/schema";
import { shownEvidence } from "@/lib/evaluation/evidence";
import type { EvaluationResult, KeyPointStatus } from "@/lib/evaluation/types";
import { keyPointCoverage } from "@/lib/evaluation/view";
import { keyPointStatusLabel, keyPointWeightLabel } from "@/lib/labels";
import { componentHref } from "@/lib/review/component-links";
import { createLatestSync, selfCheckProgress } from "@/lib/review/self-check";
import { cn } from "@/lib/utils";
import { EvidenceQuote } from "./evidence-quote";

const STATUS_TONE: Record<KeyPointStatus, string> = {
  covered: "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300",
  partial: "bg-amber-500/12 text-amber-800 dark:text-amber-300",
  missing: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
};

const PILL = "inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap";

/**
 * The interviewer's assessment of one key point, with the candidate's words it rests on, beside the owner's
 * own tick. `prompted`: addressed only after the interviewer named it, labelled beside the status.
 */
function Assessment({
  status,
  prompted,
  reason,
  evidence,
  interview,
}: {
  status: KeyPointStatus;
  prompted?: boolean;
  reason: string;
  evidence: { evidence?: string; verbatim?: boolean };
  /** The evaluation graded an interview too (see `EvidenceQuote`). */
  interview?: boolean;
}) {
  return (
    <div className="mt-2 flex items-start gap-2 text-[13px] leading-5">
      <span className="flex shrink-0 flex-col items-start gap-1">
        <span data-status={status} title="The interviewer's assessment" className={cn(PILL, STATUS_TONE[status])}>
          {keyPointStatusLabel(status)}
        </span>
        {prompted && (
          <span
            data-prompted
            title="Raised only after the interviewer pointed it out"
            className={cn(PILL, "border border-dashed border-foreground/25 text-muted-foreground")}
          >
            After a prompt
          </span>
        )}
      </span>
      <div className="min-w-0">
        <p className="text-muted-foreground">{reason}</p>
        {/* "Not found" only beside a missing status; beside covered or partial it would contradict it. */}
        <EvidenceQuote shown={shownEvidence(evidence, status === "missing")} interview={interview} className="mt-1" />
      </div>
    </div>
  );
}

const WEIGHT_TONE: Record<KeyPoint["weight"], string> = {
  3: "bg-foreground/10 text-foreground",
  2: "bg-muted text-muted-foreground",
  1: "border border-dashed text-muted-foreground",
};

function WeightBadge({ weight }: { weight: KeyPoint["weight"] }) {
  return (
    <span
      data-slot="weight-badge"
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap",
        WEIGHT_TONE[weight],
      )}
    >
      {keyPointWeightLabel(weight)}
    </span>
  );
}

/** A component from the attempt's diagram, with its category colour as on the canvas; opens its library card. */
function ComponentChip({ id }: { id: ComponentId }) {
  return (
    <Link
      href={componentHref(id)}
      title={`${COMPONENT_NAME_BY_ID[id]} in the component library`}
      className="inline-flex h-5 items-center gap-1.5 rounded-md border bg-background px-1.5 text-[11px] font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <span
        aria-hidden
        className="size-2 rounded-full border border-foreground/25"
        style={{ backgroundColor: CATEGORY_STYLE[COMPONENT_CATEGORY_BY_ID[id]].background }}
      />
      {COMPONENT_NAME_BY_ID[id]}
    </Link>
  );
}

/**
 * The question's key points as a self-check: the owner ticks what the attempt covered (saved to
 * the attempt at once; a failed save rolls back with a toast). Components from the diagram that
 * relate to a point are shown with it as a hint, and the interviewer's assessment once there is one.
 */
export function KeypointChecklist({
  slug,
  attemptId,
  keyPoints,
  selfCheck,
  hints,
  evaluation,
}: {
  slug: string;
  attemptId: string;
  keyPoints: KeyPoint[];
  selfCheck: Record<string, boolean>;
  /** Key point id → components of the diagram that signal it. */
  hints: Record<string, ComponentId[]>;
  /** The current evaluation's assessment of each key point; none counts as missing, as in the score. */
  evaluation?: Pick<EvaluationResult, "keyPoints" | "gradedInterview">;
}) {
  const headingId = useId();
  const [checked, setChecked] = useState(selfCheck);
  const [sync] = useState(() =>
    createLatestSync({
      initial: selfCheck,
      save: async (value) => (await patchAttemptRequest(slug, attemptId, { selfCheck: value })).selfCheck,
      onError: (stored, error) => {
        setChecked(stored);
        toast.error("Couldn't save your self-check", {
          description: error instanceof Error ? error.message : String(error),
        });
      },
    }),
  );

  function toggle(id: string, value: boolean) {
    const next = { ...checked, [id]: value };
    setChecked(next);
    sync.push(next);
  }

  const progress = selfCheckProgress(keyPoints, checked);
  const assessed = evaluation && new Map(evaluation.keyPoints.map((k) => [k.id, k]));
  const coverage = assessed && keyPointCoverage(keyPoints.map((kp) => assessed.get(kp.id)?.status ?? "missing"));

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2 id={headingId} className="text-sm font-medium">
            Key points
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Tick each point your design covered. Hints name related components found in your diagram.
          </p>
          {coverage && (
            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
              Interviewer:{" "}
              <span className="text-foreground">{`${coverage.covered} covered · ${coverage.partial} partial · ${coverage.missing} missing`}</span>
            </p>
          )}
        </div>
        {/* Not the shared Progress: its root appends a visually hidden "x" text node that reaches innerText and screen readers. */}
        <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:min-w-52">
          {/* Wraps only between the two halves. */}
          <p className="w-full text-xs text-muted-foreground tabular-nums">
            <span className="font-medium whitespace-nowrap text-foreground">
              {`${progress.essential.checked} of ${progress.essential.total} essential covered`}
            </span>{" "}
            · <span className="whitespace-nowrap">{`${progress.all.checked} of ${progress.all.total} in all`}</span>
          </p>
          <div
            role="progressbar"
            aria-label="Key points covered"
            aria-valuemin={0}
            aria-valuemax={progress.all.total}
            aria-valuenow={progress.all.checked}
            aria-valuetext={`${progress.all.checked} of ${progress.all.total} key points covered`}
            className="h-1 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary transition-all"
              style={{ width: `${progress.all.total ? (progress.all.checked / progress.all.total) * 100 : 0}%` }}
            />
          </div>
        </div>
      </div>

      <ul className="divide-y overflow-hidden rounded-xl border">
        {keyPoints.map((kp) => {
          const found = hints[kp.id] ?? [];
          const isChecked = checked[kp.id] === true;
          const assessment = assessed?.get(kp.id);
          return (
            <li key={kp.id}>
              <label
                className={cn(
                  "flex cursor-pointer gap-3 px-4 py-3.5 transition-colors hover:bg-muted/40",
                  isChecked && "bg-muted/25",
                )}
              >
                <Checkbox
                  checked={isChecked}
                  onCheckedChange={(value) => toggle(kp.id, value)}
                  className="mt-0.5"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-sm leading-5 font-medium">{kp.title}</span>
                    <WeightBadge weight={kp.weight} />
                  </div>
                  <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{kp.description}</p>
                  {found.length > 0 && (
                    <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      Your diagram has:
                      {found.map((id) => (
                        <ComponentChip key={id} id={id} />
                      ))}
                    </p>
                  )}
                  {assessed && (
                    <Assessment
                      status={assessment?.status ?? "missing"}
                      prompted={assessment?.prompted}
                      reason={assessment?.reason ?? "Not assessed by the interviewer."}
                      evidence={assessment ?? {}}
                      interview={evaluation?.gradedInterview}
                    />
                  )}
                </div>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
