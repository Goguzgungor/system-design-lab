import { describe, expect, it } from "vitest";
import { foreignRequestReason } from "./request-guard";

const check = (headers: Record<string, string>) => foreignRequestReason(new Headers(headers));

describe("foreignRequestReason", () => {
  it("lets the app's own requests through: fetch, sendBeacon, any local port, IPv6 loopback", () => {
    expect(check({ host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "sec-fetch-site": "same-origin" })).toBeNull();
    expect(check({ host: "localhost:3000", "sec-fetch-site": "same-origin" })).toBeNull();
    expect(check({ host: "[::1]:3000", origin: "http://[::1]:3000" })).toBeNull();
    expect(check({ host: "LOCALHOST:3000", origin: "http://localhost:5173", "sec-fetch-site": "same-site" })).toBeNull();
    // Typed into the address bar, or curl.
    expect(check({ host: "localhost:3000", "sec-fetch-site": "none" })).toBeNull();
    expect(check({ host: "127.0.0.1:3000" })).toBeNull();
  });

  it("refuses requests from other sites", () => {
    expect(check({ host: "localhost:3000", "sec-fetch-site": "cross-site" })).toMatch(/another site/);
    expect(check({ host: "localhost:3000", origin: "https://evil.example" })).toMatch(/another site/);
    expect(check({ host: "localhost:3000", origin: "null" })).toMatch(/another site/);
  });

  it("refuses requests addressed to another host name (another device, DNS rebinding)", () => {
    expect(check({ host: "evil.example:3000", origin: "http://evil.example:3000" })).toMatch(/host/);
    expect(check({ host: "192.168.1.20:3000" })).toMatch(/host/);
    expect(check({ host: "localhost.evil.example" })).toMatch(/host/);
  });
});
