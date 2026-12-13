import type { Settings } from "../store/settings";

function normalizeHex(hex: string): string {
  let value = hex.trim().replace("#", "");
  if (value.length === 3) value = value.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(value)) value = "e0a24c";
  return `#${value.toLowerCase()}`;
}

export function hexToRgb(hex: string): [number, number, number] {
  const value = normalizeHex(hex).slice(1);
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function inkOn(hex: string): string {
  return luminance(hex) > 0.32 ? "#1a1206" : "#ffffff";
}

export function mix(hex: string, target: string, amount: number): string {
  const a = hexToRgb(hex);
  const b = hexToRgb(target);
  const mixed = a.map((v, i) => Math.round(v + (b[i] - v) * amount));
  return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function resolveTheme(mode: Settings["theme"]): "dark" | "light" {
  if (mode === "system") {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
  }
  return mode === "light" ? "light" : "dark";
}

/** Writes the current settings onto the document root as data attributes and CSS vars. */
export function applySettings(settings: Settings) {
  const root = document.documentElement;
  const theme = resolveTheme(settings.theme);
  root.dataset.theme = theme;
  root.dataset.density = settings.density;
  root.dataset.bg = settings.background;
  root.dataset.motion = settings.reduceMotion ? "reduced" : "full";
  root.style.colorScheme = theme;

  root.style.setProperty("--accent", settings.accent);
  root.style.setProperty("--accent-soft", withAlpha(settings.accent, 0.15));
  root.style.setProperty("--accent-ink", inkOn(settings.accent));
  root.style.setProperty("--accent-strong", theme === "light" ? mix(settings.accent, "#1f1b16", 0.36) : settings.accent);

  const r = settings.radius;
  root.style.setProperty("--r-sm", `${r}px`);
  root.style.setProperty("--r-md", `${r + 4}px`);
  root.style.setProperty("--r-lg", `${r + 8}px`);
  root.style.setProperty("--r-xl", `${r + 12}px`);
}
