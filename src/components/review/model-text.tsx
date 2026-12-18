import { Markdown } from "@/components/markdown/markdown";
import { preserveLineBreaks } from "@/lib/review/notes";
import { cn } from "@/lib/utils";

/**
 * Text the interviewer wrote (a summary, a justification, feedback): Markdown, as the model writes
 * lists, emphasis and code in it, with its single line breaks kept. Compact spacing for the report.
 */
export function ModelText({ text, className }: { text: string; className?: string }) {
  return (
    <Markdown
      source={preserveLineBreaks(text)}
      className={cn(
        "text-[13px] leading-5 text-foreground [&_ol]:my-1.5 [&_p]:my-1.5 [&_pre]:my-2 [&_ul]:my-1.5",
        className,
      )}
    />
  );
}
