import Link from "next/link";
import type { ReactNode } from "react";
import type { DashboardStats } from "@/lib/dashboard/stats";
import { cn } from "@/lib/utils";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The four headline numbers, as one strip of hairline-separated cells. */
export function StatsCards({ stats }: { stats: DashboardStats }) {
  const { total, solved, openQuestions, openAttempts, attempts, finishedAttempts, averageScore, evaluated } = stats;
  const share = total ? Math.round((solved / total) * 100) : 0;
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border lg:grid-cols-4">
      <Stat
        label="Solved"
        href="/questions?status=solved"
        value={
          <>
            {solved}
            <span className="ml-0.5 text-base font-normal text-muted-foreground">/{total}</span>
          </>
        }
        detail={total ? `${share}% of all questions` : "No questions yet"}
      />
      {/* Questions with an open attempt, including solved ones being practised again; the link lists exactly these. */}
      <Stat
        label="In progress"
        href="/questions?status=open"
        value={openQuestions}
        detail={openAttempts ? `${plural(openAttempts, "open attempt")}` : "Nothing open"}
      />
      <Stat label="Attempts" value={attempts} detail={`${finishedAttempts} finished`} />
      <Stat
        label="Average score"
        href={evaluated ? "/evaluations" : undefined}
        value={averageScore === null ? <span className="text-muted-foreground">—</span> : Math.round(averageScore)}
        detail={evaluated ? `Across ${plural(evaluated, "evaluation")}` : "No evaluations yet"}
      />
    </dl>
  );
}

function Stat({ label, value, detail, href }: { label: string; value: ReactNode; detail: string; href?: string }) {
  return (
    <div
      className={cn(
        "relative flex flex-col bg-background px-4 py-3.5",
        href && "transition-colors hover:bg-muted/40 has-focus-visible:bg-muted/40",
      )}
    >
      <dt className="text-[13px] text-muted-foreground">
        {href ? (
          // Stretched over the whole cell, so the cell is the click target.
          <Link
            href={href}
            className="outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring/60 focus-visible:after:ring-inset"
          >
            {label}
          </Link>
        ) : (
          label
        )}
      </dt>
      <dd className="mt-1.5 text-2xl leading-none font-semibold tracking-tight">{value}</dd>
      <dd className="mt-2 text-xs text-muted-foreground">{detail}</dd>
    </div>
  );
}
