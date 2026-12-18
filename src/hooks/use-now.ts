import { useEffect, useState } from "react";

/**
 * The current time, ticking every `intervalMs` while `active`; null when inactive and until the first
 * tick after mounting, so the server render and hydration agree. The ticking stops while Next keeps the
 * page hidden (effects clean up) and starts again when it is shown.
 */
export function useNow(active: boolean, intervalMs = 1000): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const interval = setInterval(tick, intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [active, intervalMs]);
  return active ? now : null;
}
