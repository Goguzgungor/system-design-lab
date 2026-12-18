import Link from "next/link";
import { Score, VerdictBadge } from "@/components/attempts/evaluation-result";
import type { RevisitItem } from "@/lib/dashboard/quality";
import type { WeakArea } from "@/lib/dashboard/weakest";
import { questionHref } from "@/lib/routes";

const REVISIT_SHOWN = 4;
const MAX_RUBRIC_SCORE = 4;

/** Questions whose best evaluation is below Hire or under 60, lowest score first. */
export function RevisitPanel({ items }: { items: RevisitItem[] }) {
  const shown = items.slice(0, REVISIT_SHOWN);
  const more = items.length - shown.length;
  return (
    <section aria-labelledby="revisit-heading" className="flex min-w-0 flex-col gap-3">
      <div className="flex h-6 items-center justify-between gap-3">
        <h2 id="revisit-heading" className="text-sm font-medium">
          Revisit
        </h2>
        {items.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{items.length}</span>}
      </div>
      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-3.5">
          <p className="text-[13px] text-muted-foreground">
            Nothing to revisit. Questions land here when their best evaluation is below Hire or under 60.
          </p>
        </div>
      ) : (
        <>
          <ul className="divide-y overflow-hidden rounded-xl border">
            {shown.map(({ question, bestScore, bestVerdict }) => (
              <li
                key={question.slug}
                className="relative flex items-center gap-2.5 px-3.5 py-2 text-[13px] hover:bg-muted/40"
              >
                <Link
                  href={questionHref(question.slug)}
                  title={question.title}
                  className="min-w-0 flex-1 truncate font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring/60 focus-visible:after:ring-inset"
                >
                  {question.title}
                </Link>
                {bestVerdict && <VerdictBadge verdict={bestVerdict} />}
                <Score score={Math.round(bestScore)} className="w-12 text-right" />
              </li>
            ))}
          </ul>
          {more > 0 && (
            <p className="text-xs text-muted-foreground">
              and {more} more.{" "}
              <Link href="/evaluations" className="underline underline-offset-4 hover:text-foreground">
                All evaluations
              </Link>
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** The rubric dimensions with the lowest average, over the latest evaluation of each question. */
export function WeakestAreasPanel({ areas }: { areas: WeakArea[] }) {
  const evaluations = Math.max(0, ...areas.map((a) => a.count));
  return (
    <section aria-labelledby="weakest-heading" className="flex min-w-0 flex-col gap-3">
      <div className="flex h-6 items-center justify-between gap-3">
        <h2 id="weakest-heading" className="text-sm font-medium">
          Weakest areas
        </h2>
        {areas.length > 0 && (
          <span className="text-xs text-muted-foreground">
            average of 4 · {evaluations} {evaluations === 1 ? "evaluation" : "evaluations"}
          </span>
        )}
      </div>
      {areas.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-3.5">
          <p className="text-[13px] text-muted-foreground">
            Shows up after your first evaluation: the rubric dimensions you score lowest on.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-3 rounded-xl border px-3.5 py-3">
          {areas.map((area) => (
            <li key={area.id} className="flex flex-col gap-1.5 text-[13px]">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate" title={`${area.label}, over ${area.count} ${area.count === 1 ? "evaluation" : "evaluations"}`}>
                  {area.label}
                </span>
                <span className="shrink-0 font-medium tabular-nums">{area.average.toFixed(1)}</span>
              </div>
              <div
                role="meter"
                aria-label={`${area.label}, average score`}
                aria-valuemin={1}
                aria-valuemax={MAX_RUBRIC_SCORE}
                aria-valuenow={Number(area.average.toFixed(1))}
                className="h-1 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-amber-500"
                  style={{ width: `${(area.average / MAX_RUBRIC_SCORE) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
