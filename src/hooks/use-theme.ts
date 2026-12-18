import { useLayoutEffect, useSyncExternalStore } from "react";
import {
  DARK_MEDIA_QUERY,
  THEME_STORAGE_KEY,
  parseThemePreference,
  resolveTheme,
  type ResolvedTheme,
  type ThemePreference,
} from "@/lib/theme";

// Client-side counterpart of THEME_SCRIPT (src/lib/theme.ts), which applies the theme before paint
// and follows OS and cross-tab changes. These hooks read and change it from React.

const PREFERENCE_CHANGE_EVENT = "theme-preference-change";

function readPreference(): ThemePreference {
  try {
    return parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

function applyTheme(preference: ThemePreference): void {
  const theme = resolveTheme(preference, window.matchMedia(DARK_MEDIA_QUERY).matches);
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

/** Switches the theme at once: colour transitions are suspended so the whole UI flips in one frame. */
export function setThemePreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage unavailable (private mode): the choice still applies to this page.
  }
  const freeze = document.createElement("style");
  freeze.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.appendChild(freeze);
  applyTheme(preference);
  window.dispatchEvent(new Event(PREFERENCE_CHANGE_EVENT));
  void window.getComputedStyle(document.body).opacity; // flush styles before transitions come back
  requestAnimationFrame(() => freeze.remove());
}

function subscribePreference(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener(PREFERENCE_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(PREFERENCE_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** The stored choice: "light", "dark" or "system". Renders as "system" on the server. */
export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribePreference, readPreference, () => "system");
}

function readResolvedTheme(): ResolvedTheme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function subscribeResolvedTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

/** The theme actually shown (the `dark` class on `<html>`). Renders as "light" on the server. */
export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribeResolvedTheme, readResolvedTheme, () => "light");
}

/**
 * React's development remount resets the `<html>` attributes it manages, dropping the class the
 * inline script set. Re-apply the stored theme before paint; a no-op in production.
 */
export function useReapplyStoredTheme(): void {
  useLayoutEffect(() => applyTheme(readPreference()), []);
}
