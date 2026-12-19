"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { clampSplit, interviewShare, splitAfterKey, splitBounds } from "@/lib/workspace/side-split";
import { cn } from "@/lib/utils";
import { useSideSplit } from "./use-side-split";

/** What the notes get to show or collapse themselves. */
export interface NotesCollapse {
  /** Only the notes' tab strip shows; the interview has the rest of the height. */
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
}

/** Split shares are kept to a tenth of a percent. */
const tenth = (share: number) => Math.round(share * 10) / 10;

/**
 * The side panel, split between the interview (above) and the notes (below) by a divider that can be
 * dragged, or moved from the keyboard: up and down (page keys further), Home and End; Enter collapses the
 * notes, and a double-click goes back to the default split (see `DEFAULT_INTERVIEW_SHARE`). Neither goes
 * below a usable height. The notes can collapse to their tab strip, giving the interview the whole height
 * (see `NotesCollapse`). The split and the collapse are remembered (see `useSideSplit`).
 */
export function SideSplit({ interview, notes }: { interview: ReactNode; notes: (collapse: NotesCollapse) => ReactNode }) {
  const [split, setSplit] = useSideSplit();
  const containerRef = useRef<HTMLDivElement>(null);
  const interviewId = useId();
  const [height, setHeight] = useState(0);
  // While the divider is dragged: the pointer, where the panel is, and the share so far (kept on release).
  const dragRef = useRef<{ pointerId: number; top: number; height: number } | null>(null);
  const [dragShare, setDragShare] = useState<number | null>(null);
  const dragShareRef = useRef<number | null>(null);
  const dividerRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  // Set when Enter collapsed the notes: keyboard focus follows the divider to the notes' toggle and back.
  const keyboardCollapse = useRef(false);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setHeight(el.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const collapsedNow = split.notesCollapsed;
  useEffect(() => {
    if (!keyboardCollapse.current) return;
    if (collapsedNow) notesRef.current?.querySelector<HTMLElement>("[data-notes-toggle]")?.focus();
    else {
      keyboardCollapse.current = false;
      dividerRef.current?.focus();
    }
  }, [collapsedNow]);

  const measured = () => containerRef.current?.getBoundingClientRect().height ?? height;
  const collapsed = split.notesCollapsed;
  const share = clampSplit(dragShare ?? interviewShare(split), height);
  const { min, max } = splitBounds(height);
  const setCollapsed = (next: boolean) => setSplit({ ...split, notesCollapsed: next });
  // A share is kept only once the candidate picks one; the default (null) follows the app's default.
  const setShare = (next: number | null) => setSplit({ ...split, interview: next === null ? null : tenth(next) });

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      keyboardCollapse.current = true;
      setCollapsed(true);
      return;
    }
    const next = splitAfterKey(share, event.key, measured());
    if (next === null) return;
    event.preventDefault();
    setShare(next);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    dragRef.current = { pointerId: event.pointerId, top: rect.top, height: rect.height };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    // No text selection while dragging.
    event.preventDefault();
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId || !(drag.height > 0)) return;
    const next = clampSplit(((event.clientY - drag.top) / drag.height) * 100, drag.height);
    dragShareRef.current = next;
    setDragShare(next);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    const next = dragShareRef.current;
    dragShareRef.current = null;
    setDragShare(null);
    if (next !== null) setShare(next);
  }

  return (
    <div ref={containerRef} data-slot="side-split" className="flex h-full min-h-0 flex-col">
      <div
        id={interviewId}
        className="min-h-0 overflow-hidden"
        style={collapsed ? { flexGrow: 1, flexShrink: 1, flexBasis: 0 } : { flexGrow: 0, flexShrink: 0, flexBasis: `${share}%` }}
      >
        {interview}
      </div>
      {!collapsed && (
        <div
          ref={dividerRef}
          role="separator"
          aria-label="Resize the interview and the notes"
          aria-orientation="horizontal"
          aria-controls={interviewId}
          aria-valuenow={Math.round(share)}
          aria-valuemin={Math.round(min)}
          aria-valuemax={Math.round(max)}
          tabIndex={0}
          data-dragging={dragShare !== null || undefined}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={() => setShare(null)}
          className={cn(
            "relative h-px w-full shrink-0 cursor-row-resize touch-none bg-border outline-none select-none",
            // A taller grab area than the line.
            "after:absolute after:inset-x-0 after:top-1/2 after:h-2 after:-translate-y-1/2",
            "hover:bg-ring/60 focus-visible:ring-1 focus-visible:ring-ring data-dragging:bg-ring",
          )}
        />
      )}
      {/* Collapsed, the divider is gone: a line still sets the notes' strip apart. */}
      <div ref={notesRef} className={cn("min-h-0", collapsed ? "flex-none border-t" : "flex-1")}>{notes({ collapsed, setCollapsed })}</div>
    </div>
  );
}
