/** App URLs in one place. */

export const questionHref = (slug: string) => `/questions/${slug}`;
export const attemptHref = (slug: string, attemptId: string) => `/questions/${slug}/attempts/${attemptId}`;
export const reviewHref = (slug: string, attemptId: string) => `${attemptHref(slug, attemptId)}/review`;
