"use client";

import { useEffect, useRef, useState } from "react";
import { REVIEW_SECTIONS, type ReviewSection } from "@/lib/review/sections";
import { cn } from "@/lib/utils";

/** Space kept above a section scrolled to, below the nav (scroll-mt-16 on the sections). */
const SECTION_OFFSET = 64;

/** The sections of the page the nav is on (its parent holds them). */
function sectionsOf(nav: HTMLElement | null): HTMLElement[] {
  return [...(nav?.parentElement?.querySelectorAll<HTMLElement>("[data-review-section]") ?? [])];
}

/**
 * The review page's sections as a bar that stays at the top: a long page (an evaluation, the
 * comparison, key points, notes, the reference) is one click from each part. The section in view is
 * marked. Sections are looked up inside this page only (see reviewSection in lib/review/sections).
 */
export function ReviewNav() {
  const navRef = useRef<HTMLElement>(null);
  // The section last jumped to: of sections side by side (key points and notes), it is the one marked.
  const pickedRef = useRef<ReviewSection | null>(null);
  const [current, setCurrent] = useState<ReviewSection | null>(null);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      // The last row of sections whose top has passed the nav's bottom edge.
      const line = nav.getBoundingClientRect().bottom + SECTION_OFFSET / 2;
      const passed = sectionsOf(nav)
        .map((section) => ({ id: section.dataset.reviewSection as ReviewSection, top: section.getBoundingClientRect().top }))
        .filter((s) => s.top <= line);
      const lastTop = Math.max(...passed.map((s) => s.top));
      const row = passed.filter((s) => Math.abs(s.top - lastTop) < 2).map((s) => s.id);
      const picked = pickedRef.current;
      setCurrent(picked && row.includes(picked) ? picked : (row[0] ?? null));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  function go(id: ReviewSection) {
    const section = sectionsOf(navRef.current).find((s) => s.dataset.reviewSection === id);
    if (!section) return;
    pickedRef.current = id;
    setCurrent(id);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    section.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    section.focus({ preventScroll: true });
  }

  return (
    <nav
      ref={navRef}
      aria-label="Review sections"
      className="sticky top-0 z-30 -mx-2 mt-6 flex h-11 items-center gap-1 overflow-x-auto border-b bg-background/95 px-2 backdrop-blur-sm"
    >
      {REVIEW_SECTIONS.map(({ id, label }) => (
        <a
          key={id}
          href={`#${id}`}
          aria-current={current === id ? "location" : undefined}
          onClick={(event) => {
            event.preventDefault();
            go(id);
          }}
          className={cn(
            "inline-flex h-7 shrink-0 items-center rounded-md px-2.5 text-[13px] text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
            current === id && "bg-muted font-medium text-foreground",
          )}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}
