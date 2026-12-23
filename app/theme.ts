/** Everything in the app is mixed from two colors, so any pair works and text stays readable. */
export type Theme = { accent: string; background: string };

export const PRESETS: Record<string, Theme> = {
  Midnight: { background: "#0b0c0e", accent: "#998456" },
  Charcoal: { background: "#18191c", accent: "#998456" },
  Black: { background: "#000000", accent: "#998456" },
  Ocean: { background: "#0a1017", accent: "#4a90c4" },
  Forest: { background: "#0b110d", accent: "#5f9e68" },
  Violet: { background: "#0f0d16", accent: "#8f7cd6" },
  Rose: { background: "#130c10", accent: "#c56d8c" },
  Ember: { background: "#120d0a", accent: "#c8703f" },
  Paper: { background: "#f7f5f0", accent: "#8a6b2c" },
};
export const STANDARD = PRESETS.Midnight;

export const isTheme = (value: any): value is Theme =>
  [value?.accent, value?.background].every((color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color));
/** The name of a ready-made theme, or nothing for somebody's own colors. */
export const presetOf = (theme: Theme) =>
  Object.keys(PRESETS).find((name) =>
    PRESETS[name].accent === theme.accent.toLowerCase() && PRESETS[name].background === theme.background.toLowerCase());

const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (from: string, to: string, share: number) => {
  const [a, b] = [parts(from), parts(to)];
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * share).toString(16).padStart(2, "0")).join("");
};
const light = (hex: string) => {
  const [r, g, b] = parts(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const readable = (on: string) => (contrast(on, "#0b0c0e") >= contrast(on, "#ffffff") ? "#0b0c0e" : "#ffffff");
/** Moves a color towards the text color until it can be read on the background. */
function legible(color: string, ink: string, background: string, start: number) {
  let share = start;
  while (share < 1 && contrast(mix(color, ink, share), background) < 4.5) share += 0.05;
  return mix(color, ink, Math.min(1, share));
}

/** Greys as steps from the background (0) to the text color (100). style.css uses these. */
export const STEPS = [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 90, 95, 100];

export function themeVars({ accent, background }: Theme): Record<string, string> {
  const dark = light(background) < 0.18;
  // Grey text needs to be stronger on a light page to be as easy to read.
  // A little of the background is left in, so greys keep its tint.
  const ink = dark ? mix("#ffffff", background, 0.03) : mix("#0b0c0e", background, 0.06);
  return {
    "--scheme": dark ? "dark" : "light",
    "--ink": ink,
    "--accent": accent.toLowerCase(),
    "--accent-muted": mix(background, accent, dark ? 0.32 : 0.22),
    "--accent-text": legible(accent, ink, mix(background, accent, dark ? 0.32 : 0.22), dark ? 0.5 : 0.1),
    "--on-accent": readable(accent),
    "--danger": dark ? "#f0a3a3" : "#b0352c",
    ...Object.fromEntries(STEPS.map((step) => ["--n" + step, mix(background, ink, (dark || step < 30 ? step : Math.min(100, step * 1.18)) / 100)])),
  };
}
export const themeCss = (theme: Theme) =>
  ":root{" + Object.entries(themeVars(theme)).map(([name, value]) => name + ":" + value).join(";") + "}";
/** Shows a theme right away, for example while somebody is choosing one. */
export function showTheme(theme: Theme) {
  for (const [name, value] of Object.entries(themeVars(theme))) document.documentElement.style.setProperty(name, value);
}
