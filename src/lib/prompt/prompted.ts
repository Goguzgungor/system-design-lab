/**
 * What counts as a prompted point, shown as "after a prompt" on the review: one definition for the
 * evaluation (which marks key points with it) and the debrief (which judges a challenge to the mark).
 * Bullet lines, in the instructions' own form.
 */
export const PROMPTED_RULES = [
  '- A point is prompted ("after a prompt") only when the interviewer named the specific missing thing or problem (for example "you have a dual write to Kafka" or "what holds the room while payment runs?") and the candidate addressed it only afterwards. When the conversation shows they had already written, drawn or said it before the interviewer named it, or doesn\'t show that it came only afterwards, it is their own.',
  '- Generic probing ("walk me through failure handling", "how does this scale?") is normal interviewing: a good answer to it is the candidate\'s own, not prompted.',
  "- Scope and facts the interviewer gave as answers (clarifications, assumptions, numbers) are never held against the candidate, in Requirements or anywhere else: they set the scope.",
] as const;
