import { CheckIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { VerdictBadge } from "@/components/attempts/evaluation-result";
import type { Verdict } from "@/lib/attempts/types";
import { COMPONENT_NAME_BY_ID } from "@/lib/content/constants";
import type { EvaluationResult, GapSeverity, RubricScore } from "@/lib/evaluation/types";
import { dimensionRows, sortGapsBySeverity, unreadableThreadNotes } from "@/lib/evaluation/view";
import { formatDateTime } from "@/lib/format";
import { gapSeverityLabel, rubricScoreLabel } from "@/lib/labels";
import { componentHref, componentsMentioned } from "@/lib/review/component-links";
import { cn } from "@/lib/utils";
import { shownEvidence } from "@/lib/evaluation/evidence";
import { EvidenceQuote } from "./evidence-quote";
import { ModelText } from "./model-text";

const RING_TONE: Record<Verdict, string> = {
  "strong-hire": "stroke-emerald-500",
  hire: "stroke-emerald-500",
  "no-hire": "stroke-amber-500",
  "strong-no-hire": "stroke-rose-500",
};

const RING_RADIUS = 30;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** The 0–100 score as a ring, colored by verdict. */
export function ScoreRing({ score, verdict }: { score: number; verdict: Verdict }) {
  const value = Math.round(Math.min(100, Math.max(0, score)));
  return (
    <div role="img" aria-label={`Score ${value} of 100`} className="relative grid size-20 shrink-0 place-items-center">
      <svg viewBox="0 0 72 72" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx="36" cy="36" r={RING_RADIUS} fill="none" strokeWidth="6" className="stroke-muted" />
        {value > 0 && (
          <circle
            cx="36"
            cy="36"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={RING_LENGTH}
            strokeDashoffset={RING_LENGTH * (1 - value / 100)}
            className={RING_TONE[verdict]}
          />
        )}
      </svg>
      <span className="text-xl leading-none font-semibold tabular-nums">{value}</span>
    </div>
  );
}

const SCORE_TONE: Record<RubricScore, string> = {
  1: "bg-rose-500",
  2: "bg-amber-500",
  3: "bg-emerald-500/70",
  4: "bg-emerald-500",
};

const SEVERITY_TONE: Record<GapSeverity, string> = {
  critical: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
  major: "bg-amber-500/12 text-amber-800 dark:text-amber-300",
  minor: "bg-muted text-muted-foreground",
};

function ReportHeading({ children }: { children: ReactNode }) {
  return <h3 className="text-[13px] font-medium">{children}</h3>;
}

/** Library components a gap names, to read up on. */
function ComponentLinks({ text }: { text: string }) {
  const ids = componentsMentioned(text);
  if (ids.length === 0) return null;
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      In the library:{" "}
      {ids.map((id, i) => (
        <span key={id}>
          {i > 0 && ", "}
          <Link
            href={componentHref(id)}
            className="font-medium text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground"
          >
            {COMPONENT_NAME_BY_ID[id]}
          </Link>
        </span>
      ))}
    </p>
  );
}

/**
 * One evaluation result: score, verdict and summary (with what it went without, when a conversation thread
 * couldn't be read), the rubric dimensions (with what held each back and
 * the key point or gap that backs it), strengths, gaps (with the candidate's words they rest on), depth
 * beyond the bar and alternatives.
 */
export function EvaluationReport({ result }: { result: EvaluationResult }) {
  const gaps = sortGapsBySeverity(result.gaps);
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
        <ScoreRing score={result.score} verdict={result.verdict} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <VerdictBadge verdict={result.verdict} />
            <span className="text-xs text-muted-foreground tabular-nums">
              {result.model} · {formatDateTime(result.createdAt)} · took {Math.round(result.durationMs / 1000)} s
            </span>
          </div>
          <ModelText text={result.summary} className="mt-2 max-w-prose text-sm leading-6 text-pretty" />
          {unreadableThreadNotes(result).map((note) => (
            <p key={note} className="mt-2 max-w-prose text-[13px] text-amber-700 dark:text-amber-400">
              {note}
            </p>
          ))}
        </div>
      </div>

      <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex flex-col gap-3">
          <ReportHeading>Rubric</ReportHeading>
          <ul className="flex flex-col gap-4">
            {dimensionRows(result).map((d) => (
              <li key={d.id}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[13px] font-medium">{d.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    <span className="font-medium text-foreground">{d.score}</span>/4 · {rubricScoreLabel(d.score)}
                  </span>
                </div>
                <div
                  role="meter"
                  aria-label={d.label}
                  aria-valuemin={1}
                  aria-valuemax={4}
                  aria-valuenow={d.score}
                  aria-valuetext={`${d.score} of 4, ${rubricScoreLabel(d.score).toLowerCase()}`}
                  className="mt-1.5 grid grid-cols-4 gap-1"
                >
                  {[1, 2, 3, 4].map((step) => (
                    <span
                      key={step}
                      className={cn("h-1.5 rounded-full", step <= d.score ? SCORE_TONE[d.score] : "bg-muted")}
                    />
                  ))}
                </div>
                <ModelText text={d.justification} className="mt-2 text-muted-foreground" />
                {/* Only shortcomings a key point or a gap backs are saved; older evaluations have none. */}
                {d.shortcomings.length > 0 && (
                  <div className="mt-1.5 text-xs leading-5">
                    <p className="font-medium text-foreground/80">Held back by</p>
                    <ul className="mt-0.5 flex flex-col gap-0.5">
                      {d.shortcomings.map((s, i) => (
                        <li key={i} className="flex gap-1.5 text-muted-foreground">
                          <span aria-hidden>·</span>
                          <span>
                            {s.what} <span className="text-muted-foreground/80">({s.basisLabel ?? s.basis})</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-7">
          <div className="flex flex-col gap-2.5">
            <ReportHeading>Strengths</ReportHeading>
            {result.strengths.length ? (
              <ul className="flex flex-col gap-2">
                {result.strengths.map((s, i) => (
                  <li key={i} className="flex gap-2 text-[13px] leading-5">
                    <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted-foreground">None noted.</p>
            )}
          </div>

          <div className="flex flex-col gap-2.5">
            <ReportHeading>Gaps</ReportHeading>
            {gaps.length ? (
              <ul className="flex flex-col gap-3">
                {gaps.map((g, i) => (
                  <li key={i} className="text-[13px] leading-5">
                    <div className="flex items-start justify-between gap-3">
                      <span className="font-medium">{g.title}</span>
                      <span
                        className={cn(
                          "inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[11px] font-medium",
                          SEVERITY_TONE[g.severity],
                        )}
                      >
                        {gapSeverityLabel(g.severity)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-muted-foreground">{g.detail}</p>
                    <EvidenceQuote shown={shownEvidence(g, true)} interview={result.gradedInterview} className="mt-1.5" />
                    <ComponentLinks text={`${g.title} ${g.detail}`} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted-foreground">None noted.</p>
            )}
          </div>

          {/* Evaluations saved before this list existed have none; an empty list needs no heading. */}
          {result.beyondTheBar?.length ? (
            <div className="flex flex-col gap-2.5">
              <div>
                <ReportHeading>Beyond the bar</ReportHeading>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Depth from the reference that this interview doesn&rsquo;t expect at this level. Worth learning;
                  the interviewer is told not to count these against your score.
                </p>
              </div>
              <ul className="flex flex-col gap-3">
                {result.beyondTheBar.map((b, i) => (
                  <li key={i} className="text-[13px] leading-5">
                    <span className="font-medium">{b.title}</span>
                    <p className="mt-0.5 text-muted-foreground">{b.detail}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="flex flex-col gap-2.5">
            <ReportHeading>Valid alternatives</ReportHeading>
            {result.validAlternatives.length ? (
              <ul className="flex flex-col gap-3">
                {result.validAlternatives.map((a, i) => (
                  <li key={i} className="text-[13px] leading-5">
                    <span className="font-medium">{a.title}</span>
                    <p className="mt-0.5 text-muted-foreground">{a.detail}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted-foreground">No departures from the reference to call out.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
