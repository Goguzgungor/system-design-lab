import { formatDateTime, formatRelativeTime } from "@/lib/format";

/** "3h ago", with the absolute date and time on hover. `now` comes from the server render. */
export function RelativeTime({ iso, now, className }: { iso: string; now: number; className?: string }) {
  return (
    <time dateTime={iso} title={formatDateTime(iso)} className={className}>
      {formatRelativeTime(iso, now)}
    </time>
  );
}
