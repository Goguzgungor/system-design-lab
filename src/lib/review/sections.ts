/** The review page's sections, in page order, as its in-page nav lists them. */
export const REVIEW_SECTIONS = [
  { id: "evaluation", label: "Evaluation" },
  { id: "compare", label: "Compare" },
  { id: "key-points", label: "Key points" },
  { id: "notes", label: "Notes" },
  { id: "reference", label: "Reference" },
] as const;

export type ReviewSection = (typeof REVIEW_SECTIONS)[number]["id"];

/**
 * Props for a review section's wrapper: a target of the in-page nav, focusable when jumped to, and
 * scrolled to below the sticky nav. A data attribute rather than an id: Next keeps a review left with
 * Back in the document (hidden), and its ids would repeat this one's.
 */
export function reviewSection(id: ReviewSection, className = "") {
  return { "data-review-section": id, tabIndex: -1, className: `scroll-mt-16 outline-none ${className}`.trim() };
}
