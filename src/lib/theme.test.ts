import { describe, expect, it } from "vitest";
import { THEME_SCRIPT, THEME_STORAGE_KEY, parseThemePreference, resolveTheme } from "./theme";

type Listener = (event: { key?: string | null }) => void;

/** Runs the inline theme script against a minimal fake browser. */
function runThemeScript({ stored, systemDark }: { stored?: string | null | Error; systemDark: boolean }) {
  const classes = new Set<string>();
  const style: { colorScheme?: string } = {};
  const windowListeners: Record<string, Listener[]> = {};
  const mediaListeners: Listener[] = [];
  const media = {
    matches: systemDark,
    addEventListener: (_type: string, fn: Listener) => mediaListeners.push(fn),
  };
  const storage = {
    value: stored,
    getItem(key: string) {
      if (this.value instanceof Error) throw this.value;
      return key === THEME_STORAGE_KEY ? (this.value ?? null) : null;
    },
  };
  const fakeWindow = {
    localStorage: storage,
    matchMedia: () => media,
    addEventListener: (type: string, fn: Listener) => (windowListeners[type] ??= []).push(fn),
  };
  const fakeDocument = {
    documentElement: {
      classList: {
        toggle: (name: string, force: boolean) => (force ? classes.add(name) : classes.delete(name)),
      },
      style,
    },
  };
  new Function("window", "document", THEME_SCRIPT)(fakeWindow, fakeDocument);
  return {
    isDark: () => classes.has("dark"),
    colorScheme: () => style.colorScheme,
    setStored: (value: string | null) => (storage.value = value),
    changeSystem: (dark: boolean) => {
      media.matches = dark;
      mediaListeners.forEach((fn) => fn({}));
    },
    storageEvent: (key: string | null) => windowListeners.storage?.forEach((fn) => fn({ key })),
  };
}

describe("parseThemePreference", () => {
  it("accepts light and dark and treats anything else as system", () => {
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("system")).toBe("system");
    expect(parseThemePreference(null)).toBe("system");
    expect(parseThemePreference("purple")).toBe("system");
  });
});

describe("resolveTheme", () => {
  it("uses the explicit preference or follows the system", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });
});

describe("THEME_SCRIPT", () => {
  it("applies a stored dark preference over a light system", () => {
    const page = runThemeScript({ stored: "dark", systemDark: false });
    expect(page.isDark()).toBe(true);
    expect(page.colorScheme()).toBe("dark");
  });

  it("applies a stored light preference over a dark system", () => {
    const page = runThemeScript({ stored: "light", systemDark: true });
    expect(page.isDark()).toBe(false);
    expect(page.colorScheme()).toBe("light");
  });

  it("follows the system when nothing is stored", () => {
    expect(runThemeScript({ stored: null, systemDark: true }).isDark()).toBe(true);
    expect(runThemeScript({ stored: null, systemDark: false }).isDark()).toBe(false);
  });

  it("falls back to the system when localStorage is unavailable", () => {
    const page = runThemeScript({ stored: new Error("SecurityError"), systemDark: true });
    expect(page.isDark()).toBe(true);
  });

  it("keeps following system changes while the preference is system", () => {
    const page = runThemeScript({ stored: "system", systemDark: false });
    page.changeSystem(true);
    expect(page.isDark()).toBe(true);
    expect(page.colorScheme()).toBe("dark");
  });

  it("ignores system changes when a theme is chosen explicitly", () => {
    const page = runThemeScript({ stored: "light", systemDark: false });
    page.changeSystem(true);
    expect(page.isDark()).toBe(false);
  });

  it("re-applies when another tab changes the stored theme", () => {
    const page = runThemeScript({ stored: "light", systemDark: false });
    page.setStored("dark");
    page.storageEvent("unrelated");
    expect(page.isDark()).toBe(false);
    page.storageEvent(THEME_STORAGE_KEY);
    expect(page.isDark()).toBe(true);
  });
});
