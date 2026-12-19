/**
 * Changing scene elements outside Excalidraw (framework-free). Excalidraw tells an edited element by its
 * version: a changed copy gets the next version, a new random `versionNonce` and a fresh `updated`
 * time, as Excalidraw's own `newElementWith` does.
 */

type El = Record<string, unknown>;

/** A copy of `el` with `changes` applied (a key set to undefined is removed) and its version bumped. */
export function changedElement<T extends El>(el: T, changes: Record<string, unknown>): T {
  const next: El = { ...el };
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  next.version = (typeof el.version === "number" ? el.version : 0) + 1;
  next.versionNonce = randomNonce(el.versionNonce);
  next.updated = Date.now();
  return next as T;
}

function randomNonce(previous: unknown): number {
  for (;;) {
    const nonce = Math.floor(Math.random() * 2 ** 31);
    if (nonce !== previous) return nonce;
  }
}
