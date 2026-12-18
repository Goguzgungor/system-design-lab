/**
 * The app serves one person on this Mac (`npm run dev` / `start` listen on 127.0.0.1 only). These checks
 * also keep other web pages out: a site open in the browser could otherwise post to the API on localhost
 * (a text/plain POST needs no CORS preflight), or reach it under its own host name (DNS rebinding) and
 * read or change attempts, or start evaluations on the owner's Claude subscription.
 */

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isLocal(hostAndPort: string): boolean {
  try {
    return LOCAL_HOSTNAMES.has(new URL(`http://${hostAndPort}`).hostname);
  } catch {
    return false;
  }
}

function isLocalOrigin(origin: string): boolean {
  try {
    return LOCAL_HOSTNAMES.has(new URL(origin).hostname);
  } catch {
    // "null" (a sandboxed frame, a file) or garbage.
    return false;
  }
}

/**
 * Why a request must be refused, or null when it may be served: it has to be addressed to a loopback host
 * name (any port) and must not come from another site (`Sec-Fetch-Site: cross-site`, or an `Origin` that
 * isn't a loopback host). Requests without those headers (curl, the address bar) are served.
 */
export function foreignRequestReason(headers: Headers): string | null {
  const host = headers.get("host");
  if (host !== null && !isLocal(host)) return `Requests to host "${host}" are not served; open the app on localhost`;
  const origin = headers.get("origin");
  if (headers.get("sec-fetch-site") === "cross-site" || (origin !== null && !isLocalOrigin(origin))) {
    return "Requests from another site are not served";
  }
  return null;
}
