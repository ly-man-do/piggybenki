import type { ThemeBase, ThemeColor, ThemeMode } from "@piggybenki/core";
import { useSyncExternalStore } from "react";

export interface Theme { theme: ThemeMode; themeColor: ThemeColor; themeBase: ThemeBase }
const root = document.documentElement;
const system = matchMedia("(prefers-color-scheme: dark)");
let mode: string | null = localStorage.getItem("savve-theme");

/** Changes the colors all at once. Without this, each control would fade from the old theme at its own speed. */
function apply(change: () => void) {
  root.classList.add("theme-changing");
  change();
  void getComputedStyle(root).color;
  requestAnimationFrame(() => root.classList.remove("theme-changing"));
}
const applyMode = () => root.classList.toggle("dark", mode === "dark" || (mode !== "light" && system.matches));
/** Shows a theme now, and keeps a copy in this browser so public/theme.js can apply it before the next page paints. */
export function showTheme({ theme, themeColor, themeBase }: Theme) {
  mode = theme;
  apply(() => { applyMode(); root.dataset.color = themeColor; root.dataset.base = themeBase; });
  localStorage.setItem("savve-theme", theme);
  localStorage.setItem("savve-color", themeColor);
  localStorage.setItem("savve-base", themeBase);
}
system.addEventListener("change", () => apply(applyMode));

const watch = (notify: () => void) => {
  const observer = new MutationObserver(notify);
  observer.observe(root, { attributeFilter: ["class", "data-color", "data-base"] });
  return () => observer.disconnect();
};
export const useIsDark = () => useSyncExternalStore(watch, () => root.classList.contains("dark"));
/** Changes whenever the colors on screen do, for charts that need actual values. */
export const useThemeKey = () => useSyncExternalStore(watch, () => `${root.classList.contains("dark")} ${root.dataset.color} ${root.dataset.base}`);
