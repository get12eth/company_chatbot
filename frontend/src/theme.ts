export type Theme = "light" | "dark";

const STORAGE_KEY = "rag_theme";

export function getSavedTheme(): Theme | null {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    return val === "dark" || val === "light" ? val : null;
  } catch {
    return null;
  }
}

export function getCurrentTheme(): Theme {
  const attr = document.documentElement.dataset.theme;
  if (attr === "dark" || attr === "light") return attr;
  const saved = getSavedTheme();
  if (saved) return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(theme: Theme, persist = true): void {
  document.documentElement.dataset.theme = theme;
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* ignore storage errors */
    }
  }
}

export function initTheme(): void {
  const saved = getSavedTheme();
  const initial: Theme =
    saved ?? (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  applyTheme(initial, false);

  const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
  mq?.addEventListener("change", (e) => {
    if (!getSavedTheme()) {
      applyTheme(e.matches ? "dark" : "light", false);
    }
  });
}
