import { DIFFICULTIES, type Difficulty } from "@/lib/content/constants";
import { difficultyLabel } from "@/lib/labels";
import { cn } from "@/lib/utils";

const TONE: Record<Difficulty, string> = {
  easy: "text-emerald-700 dark:text-emerald-400",
  medium: "text-amber-700 dark:text-amber-400",
  hard: "text-rose-700 dark:text-rose-400",
};

/** Three rising bars, one to three of them filled. */
export function DifficultyGlyph({ difficulty, className }: { difficulty: Difficulty; className?: string }) {
  const level = DIFFICULTIES.indexOf(difficulty) + 1;
  return (
    <svg viewBox="0 0 12 12" aria-hidden className={cn("size-3 shrink-0", TONE[difficulty], className)}>
      {[0, 1, 2].map((i) => {
        const height = 4 + i * 3;
        return (
          <rect
            key={i}
            x={0.75 + i * 4}
            y={11 - height}
            width={2.5}
            height={height}
            rx={0.75}
            className={i < level ? "fill-current" : "fill-foreground/15"}
          />
        );
      })}
    </svg>
  );
}

export function DifficultyBadge({ difficulty, className }: { difficulty: Difficulty; className?: string }) {
  return (
    <span
      data-slot="difficulty-badge"
      data-difficulty={difficulty}
      className={cn("inline-flex items-center gap-1.5 text-[13px] font-medium", TONE[difficulty], className)}
    >
      <DifficultyGlyph difficulty={difficulty} />
      {difficultyLabel(difficulty)}
    </span>
  );
}
