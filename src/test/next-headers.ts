/**
 * Stands in for `next/headers` in tests (see vitest.config.mts): route handlers run outside a Next request
 * there. `headers()` returns what the test set, by default a plain request to localhost.
 */
const DEFAULT: HeadersInit = { host: "localhost:3000" };

let current = new Headers(DEFAULT);

export async function headers(): Promise<Headers> {
  return current;
}

export function setTestRequestHeaders(init: HeadersInit = DEFAULT): void {
  current = new Headers(init);
}
