"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Back/forward shows a page from the router's cache, so attempt lists and statuses could be stale after
 * working in another tab or page. The router keeps the previous page mounted but hidden; when it is shown
 * again its effects re-run, and this re-fetches the page's server data. (React's development-only effect
 * replay happens within the same tick, which the delay check ignores.)
 */
export function RefreshOnReturn() {
  const router = useRouter();
  const hiddenAt = useRef<number | null>(null);
  useEffect(() => {
    if (hiddenAt.current !== null && Date.now() - hiddenAt.current > 100) router.refresh();
    return () => {
      hiddenAt.current = Date.now();
    };
  }, [router]);
  return null;
}
