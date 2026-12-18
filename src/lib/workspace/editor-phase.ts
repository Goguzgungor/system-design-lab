/**
 * Which of Excalidraw's `onChange` calls are the user's changes (framework-free).
 *
 * Next keeps a page you navigate away from mounted but hidden (React Activity). Hiding unmounts
 * Excalidraw's editor class, which empties its scene; showing it again re-runs its initialisation from
 * `initialData`. So the canvas moves through phases:
 * - "waiting": mounted or revealed, but Excalidraw hasn't asked for `initialData` yet. Its scene may be
 *   the empty one it swaps in when hidden, so changes are ignored.
 * - "loading": `initialData` was handed over; the next change is that scene being opened (the baseline).
 * - "ready": changes whose signature differs from the last one are the user's and get saved.
 */

export type EditorPhase = "waiting" | "loading" | "ready";

/** What an `onChange` call is: to ignore, the opened scene, no change to saved content, or a change. */
export type ChangeKind = "ignore" | "baseline" | "unchanged" | "changed";

export function createEditorPhase() {
  let phase: EditorPhase = "waiting";
  let signature: string | null = null;
  return {
    get phase(): EditorPhase {
      return phase;
    },
    /** The editor was hidden or unmounted: what it reports next is its emptied scene. */
    hidden() {
      phase = "waiting";
    },
    /** Excalidraw asked for `initialData`: its next change is that scene opening. */
    opening() {
      phase = "loading";
    },
    /** Classifies an `onChange`; `signatureOf` (see `sceneSignature`) is only computed when needed. */
    change(signatureOf: () => string): ChangeKind {
      if (phase === "waiting") return "ignore";
      const next = signatureOf();
      if (phase === "loading") {
        phase = "ready";
        signature = next;
        return "baseline";
      }
      if (next === signature) return "unchanged";
      signature = next;
      return "changed";
    },
  };
}
