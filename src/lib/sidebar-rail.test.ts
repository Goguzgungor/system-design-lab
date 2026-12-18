import { describe, expect, it } from "vitest";
import { attemptHref, reviewHref } from "./routes";
import { SIDEBAR_RAIL_SCRIPT, sidebarRailFor } from "./sidebar-rail";

/** Runs the inline script for a URL and returns the `data-sidebar` it leaves on <html>. */
function runRailScript(pathname: string): string | undefined {
  const dataset: Record<string, string> = {};
  new Function("location", "document", SIDEBAR_RAIL_SCRIPT)({ pathname }, { documentElement: { dataset } });
  return dataset.sidebar;
}

describe("sidebarRailFor", () => {
  it("is true on the practice workspace and the review, which both need the width", () => {
    expect(sidebarRailFor(attemptHref("url-shortener", "20261218-043415-e9vr"))).toBe(true);
    expect(sidebarRailFor(`${attemptHref("url-shortener", "20261218-043415-e9vr")}/`)).toBe(true);
    expect(sidebarRailFor(reviewHref("url-shortener", "20261218-043415-e9vr"))).toBe(true);
    expect(sidebarRailFor(`${reviewHref("url-shortener", "20261218-043415-e9vr")}/`)).toBe(true);
  });

  it("is false elsewhere", () => {
    expect(sidebarRailFor("/questions/url-shortener")).toBe(false);
    expect(sidebarRailFor("/questions/url-shortener/attempts")).toBe(false);
    expect(sidebarRailFor(`${reviewHref("url-shortener", "20261218-043415-e9vr")}/more`)).toBe(false);
    expect(sidebarRailFor("/")).toBe(false);
  });
});

describe("SIDEBAR_RAIL_SCRIPT", () => {
  it("marks <html> before the first paint on a workspace or a review", () => {
    expect(runRailScript(attemptHref("url-shortener", "20261218-043415-e9vr"))).toBe("rail");
    expect(runRailScript(reviewHref("url-shortener", "20261218-043415-e9vr"))).toBe("rail");
    expect(runRailScript("/components")).toBeUndefined();
  });
});
