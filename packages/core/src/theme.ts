/** The color themes and grays published by shadcn/ui. packages/ui/src/themes.css has the values. */
export const THEME_COLORS = [
  "neutral", "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal",
  "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose",
] as const;
export const THEME_BASES = ["neutral", "stone", "zinc", "mauve", "olive", "mist", "taupe"] as const;
export const THEME_MODES = ["light", "dark", "system"] as const;
export type ThemeColor = (typeof THEME_COLORS)[number];
export type ThemeBase = (typeof THEME_BASES)[number];
export type ThemeMode = (typeof THEME_MODES)[number];
