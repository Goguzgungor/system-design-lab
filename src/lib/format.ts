/**
 * Date and duration formatting. `now` is passed in (from the server render) so server and client
 * produce the same text and hydration never disagrees.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const dateTime = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const shortDateWithYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** "just now", "5m ago", "3h ago", "2d ago", then "Dec 8" (or "Nov 3, 2025" in another year). */
export function formatRelativeTime(iso: string, now: number): string {
  const date = new Date(iso);
  const diff = now - date.getTime();
  if (diff < MINUTE) return "just now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}d ago`;
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return (sameYear ? shortDate : shortDateWithYear).format(date);
}

/** "Dec 18, 2026, 14:05" in local time. */
export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}

/** Elapsed seconds as whole minutes: "0 min", "<1 min", "12 min", "65 min". */
export function formatDuration(seconds: number): string {
  if (seconds <= 0) return "0 min";
  if (seconds < 60) return "<1 min";
  return `${Math.floor(seconds / 60)} min`;
}

/** A running time to the second: "42 s", "2 min 5 s". */
export function formatElapsedSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** Whether an attempt has used more than its question's time limit (to the second, not the shown minute). */
export function isOverTimeLimit(elapsedSeconds: number, timeLimitMinutes: number): boolean {
  return elapsedSeconds > timeLimitMinutes * 60;
}
