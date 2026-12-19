/** The review page's sections, in page order, as its in-page nav lists them. */
export const REVIEW_SECTIONS = [
  { id: "evaluation", label: "Evaluation" },
  // Shown only when something was said in the interview.
  { id: "interview", label: "Interview" },
  { id: "compare", label: "Compare" },
  { id: "key-points", label: "Key points" },
  { id: "notes", label: "Notes" },
  { id: "reference", label: "Reference" },
] as const;

export type ReviewSection = (typeof REVIEW_SECTIONS)[number]["id"];

/**
 * A review section's element id, the target of a link to it ("…/review#notes-<attempt id>"). It names
 * the attempt: Next keeps a review left with Back in the document (hidden), and plain ids would repeat.
 */
export function reviewSectionId(attemptId: string, id: ReviewSection): string {
  return `${id}-${attemptId}`;
}

/**
 * Props for a review section's wrapper: a target of the in-page nav and of links (see
 * reviewSectionId), focusable when jumped to, and scrolled to below the sticky nav.
 */
export function reviewSection(attemptId: string, id: ReviewSection, className = "") {
  return {
    id: reviewSectionId(attemptId, id),
    "data-review-section": id,
    tabIndex: -1,
    className: `scroll-mt-16 outline-none ${className}`.trim(),
  };
}
