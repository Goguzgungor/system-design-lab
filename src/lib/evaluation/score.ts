import type { KeyPoint } from "@/lib/content/schema";
import type { KeyPointStatus } from "./types";

const COVERAGE_VALUE: Record<KeyPointStatus, number> = { covered: 1, partial: 0.5, missing: 0 };

/**
 * 0–100: half from the rubric dimensions (mean score mapped 1→0, 4→1), half from key-point coverage
 * weighted by each key point's weight. Key points the model did not assess count as missing.
 */
export function computeScore(
  dimensions: readonly { score: number }[],
  keyPoints: readonly KeyPoint[],
  coverage: readonly { id: string; status: KeyPointStatus }[],
): number {
  const mean = dimensions.reduce((sum, d) => sum + d.score, 0) / Math.max(dimensions.length, 1);
  const dimPct = dimensions.length ? (mean - 1) / 3 : 0;

  const statusById = new Map(coverage.map((c) => [c.id, c.status]));
  let earned = 0;
  let total = 0;
  for (const kp of keyPoints) {
    total += kp.weight;
    earned += kp.weight * COVERAGE_VALUE[statusById.get(kp.id) ?? "missing"];
  }
  const kpPct = total ? earned / total : 0;

  return Math.round(100 * (0.5 * dimPct + 0.5 * kpPct));
}
