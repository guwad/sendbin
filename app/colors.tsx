import { Check } from "@phosphor-icons/react";
import { contrast, PRESETS, presetOf, themeVars, type Theme } from "./theme";

/** Ready-made themes and two color pickers. What is chosen shows right away. */
export function Colors({ value, change, note = "Your shared pages use these colors too." }: {
  value: Theme;
  change: (theme: Theme) => void;
  note?: string;
}) {
  const current = presetOf(value);
  // The accent also has to stand out from the page, or buttons disappear.
  const faint = contrast(value.accent, value.background) < 1.8;
  return (
    <div className="colors">
      <div className="themes" role="group" aria-label="Theme">
        {Object.entries(PRESETS).map(([name, theme]) => {
          const vars = themeVars(theme);
          return (
            <button key={name} type="button" aria-pressed={name === current} onClick={() => change(theme)}>
              <span style={{ background: theme.background, borderColor: vars["--n14"] }}>
                <i style={{ background: vars["--n8"] }} />
                <i style={{ background: theme.accent, color: vars["--on-accent"] }}>{name === current && <Check weight="bold" />}</i>
              </span>
              {name}
            </button>
          );
        })}
      </div>
      <div className="prefRow">
        <label>Accent <input type="color" value={value.accent} onChange={(e) => change({ ...value, accent: e.target.value })} /></label>
        <label>Background <input type="color" value={value.background} onChange={(e) => change({ ...value, background: e.target.value })} /></label>
      </div>
      <small>{faint ? "These two colors are very close, so buttons will be hard to see." : note}</small>
    </div>
  );
}
