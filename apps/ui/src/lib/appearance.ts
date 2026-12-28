export const themeFonts = {
  default: '"Inter Variable", "Vazirmatn Variable", sans-serif',
  vazirmatn: '"Vazirmatn Variable", "Inter Variable", sans-serif',
  system: 'system-ui, "Vazirmatn Variable", sans-serif',
  serif: 'Georgia, "Vazirmatn Variable", serif',
  mono: 'ui-monospace, "Vazirmatn Variable", monospace',
} as const;

export type ThemeFont = keyof typeof themeFonts;
export type MessageDensity = "cozy" | "compact";

export interface ThemePalette {
  base: "dark" | "light";
  accent: string;
  background: string;
  text: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  palette: ThemePalette;
}

export const defaultPalette: ThemePalette = {
  base: "dark", accent: "#5865f2", background: "#1e2028", text: "#eef0f6",
};

export const themePresets: readonly ThemePreset[] = [
  { id: "obsidian", name: "Obsidian", palette: { base: "dark", accent: "#6366f1", background: "#14161e", text: "#eef1f8" } },
  { id: "midnight", name: "Midnight", palette: { base: "dark", accent: "#38bdf8", background: "#0f172a", text: "#e2e8f0" } },
  { id: "nord", name: "Nord", palette: { base: "dark", accent: "#88c0d0", background: "#2e3440", text: "#eceff4" } },
  { id: "amoled", name: "AMOLED", palette: { base: "dark", accent: "#818cf8", background: "#050608", text: "#f4f6fb" } },
  { id: "forest", name: "Forest", palette: { base: "dark", accent: "#34d399", background: "#131c18", text: "#e6f2ec" } },
  { id: "daylight", name: "Daylight", palette: { base: "light", accent: "#4f46e5", background: "#f8fafc", text: "#0f172a" } },
];

const isColor = (value: unknown): value is string => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);

export function readTheme(value: string) {
  if (value.length > 2000) throw new Error("Theme code is too long.");
  const parsed = JSON.parse(value);
  if (!parsed || parsed.version !== 1 || !parsed.palette) throw new Error("Invalid Tiscord theme.");
  const { base, accent, background, text } = parsed.palette;
  if ((base !== "light" && base !== "dark") || !isColor(accent) || !isColor(background) || !isColor(text)
    || !Object.hasOwn(themeFonts, parsed.font) || typeof parsed.avatarRadius !== "number"
    || !Number.isInteger(parsed.avatarRadius) || parsed.avatarRadius < 0 || parsed.avatarRadius > 50) {
    throw new Error("Invalid colors, font, or avatar shape in theme.");
  }
  return {
    theme: "custom" as const,
    palette: { base, accent, background, text } as ThemePalette,
    font: parsed.font as ThemeFont,
    avatarRadius: parsed.avatarRadius as number,
  };
}

export interface AppearanceOptions {
  fontScale?: number;
  density?: MessageDensity;
  highContrast?: boolean;
}

export function applyAppearance(
  theme: "dark" | "light" | "custom",
  palette: ThemePalette,
  font: ThemeFont,
  radius: number,
  options?: AppearanceOptions,
) {
  const root = document.documentElement;
  const custom = theme === "custom";
  root.dataset.theme = custom ? palette.base : theme;
  root.style.setProperty("--app-font", themeFonts[font] ?? themeFonts.default);
  root.style.setProperty("--avatar-radius", `${Math.max(0, Math.min(50, radius))}%`);
  if (options?.fontScale !== undefined) {
    const px = Math.max(12, Math.min(20, Math.round(options.fontScale)));
    root.style.setProperty("--app-font-size", `${px}px`);
  }
  if (options?.density !== undefined) {
    root.dataset.density = options.density;
  }
  if (options?.highContrast !== undefined) {
    root.dataset.contrast = options.highContrast ? "high" : "normal";
  }
  const { background, accent, text } = palette;
  const tone = palette.base === "dark" ? "black" : "white";
  const surface = (percent: number) => `color-mix(in srgb, ${background}, ${text} ${percent}%)`;
  const foreground = (percent: number) => `color-mix(in srgb, ${text}, ${background} ${percent}%)`;
  const colors = {
    "--bg-main": background,
    "--bg-rail": `color-mix(in srgb, ${background}, ${tone} 16%)`,
    "--bg-side": surface(4), "--bg-elev": surface(8), "--bg-input": surface(5),
    "--bg-hover": surface(12), "--bg-active": surface(17),
    "--border": surface(16), "--border-strong": surface(27),
    "--txt": text, "--txt-2": foreground(24), "--mut": foreground(36),
    "--acc": accent, "--acc-hover": `color-mix(in srgb, ${accent}, black 15%)`,
    "--acc-soft": `color-mix(in srgb, ${accent} 18%, transparent)`,
  };
  for (const [property, value] of Object.entries(colors)) {
    if (custom) root.style.setProperty(property, value);
    else root.style.removeProperty(property);
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute(
    "content", custom ? background : theme === "light" ? "#ffffff" : "#1e2028",
  );
}
