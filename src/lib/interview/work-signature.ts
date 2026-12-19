import { NOTE_SECTIONS, type NoteSection } from "@/lib/attempts/types";

type ElementLike = { id?: unknown; version?: unknown; isDeleted?: unknown; customData?: { sdlMarker?: unknown } };

/** A live element of the candidate's own drawing: not deleted, not one of the canvas assistant's "?" markers. */
function isOwnLiveElement(element: unknown): element is ElementLike {
  if (typeof element !== "object" || element === null) return false;
  const e = element as ElementLike;
  return e.isDeleted !== true && !e.customData?.sdlMarker;
}

/** cyrb53: a fast 53-bit string hash; plenty to tell one state of the work from the next. */
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * A fingerprint of the candidate's work, the notes and the drawing, for "has the work changed since the
 * interviewer last looked?". Excalidraw bumps an element's version on every edit, so an element counts
 * by its id and version. Deleted elements and "?" markers (`customData.sdlMarker`) don't count.
 */
export function workSignature(notes: Record<NoteSection, string>, elements: readonly unknown[]): string {
  const drawing = elements
    .filter(isOwnLiveElement)
    .map((e) => `${String(e.id)}@${String(e.version)}`)
    .sort();
  return hash(JSON.stringify([NOTE_SECTIONS.map((section) => notes[section] ?? ""), drawing]));
}
