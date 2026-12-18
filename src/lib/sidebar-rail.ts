/**
 * The app sidebar collapses to its icon rail on the practice workspace, which needs the width. The URL
 * decides, as `<html data-sidebar="rail">` (the `rail` variant in globals.css): the inline script below
 * sets it before the first paint, and the sidebar keeps it in sync on client navigation. (A `:has()`
 * rule on the workspace's own markup would also match the copy Next keeps hidden after you leave.)
 */

const WORKSPACE_PATH = /^\/questions\/[^/]+\/attempts\/[^/]+\/?$/;

export function sidebarRailFor(pathname: string): boolean {
  return WORKSPACE_PATH.test(pathname);
}

/** Inline `<head>` script for the first paint of a full page load. */
export const SIDEBAR_RAIL_SCRIPT = `if(${WORKSPACE_PATH}.test(location.pathname))document.documentElement.dataset.sidebar="rail"`;
