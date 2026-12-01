export type Theme = "light" | "dark";

export const THEME_KEY = "tally-theme";
export const THEME_EVENT = "tally:theme";

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

/** Flips data-theme on <html>, persists it and notifies listeners (charts) via `tally:theme`. */
export function toggleTheme(): void {
  const next: Theme = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // Storage can be unavailable (private mode); the theme still applies for this page.
  }
  document.dispatchEvent(new CustomEvent<Theme>(THEME_EVENT, { detail: next }));
}
