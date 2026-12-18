export const THEME_STORAGE_KEY = "theme";

export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = "light" | "dark";

export const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

export function parseThemePreference(value: string | null | undefined): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  if (preference === "system") return systemPrefersDark ? "dark" : "light";
  return preference;
}

/**
 * Inline `<head>` script: sets the `dark` class and `color-scheme` on `<html>` before the first paint,
 * then keeps them in sync with OS changes (while the preference is "system") and with other tabs.
 */
export const THEME_SCRIPT = `(function(){
var k=${JSON.stringify(THEME_STORAGE_KEY)},r=document.documentElement,m=window.matchMedia(${JSON.stringify(DARK_MEDIA_QUERY)});
function apply(){var p=null;try{p=window.localStorage.getItem(k)}catch(e){}
var d=p==="dark"||(p!=="light"&&m.matches);r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light"}
apply();
m.addEventListener("change",apply);
window.addEventListener("storage",function(e){if(e.key===k||e.key===null)apply()});
})()`;
