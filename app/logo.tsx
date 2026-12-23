import { brand } from "./brand";

/** The installation's own logo, or a folded paper plane in three shades of the accent color. */
export function Logo({ size = 28, standard }: { size?: number; standard?: boolean }) {
  const { name, logo } = brand();
  if (logo && !standard) return <img className="mark" src={"/brand-logo?v=" + logo} width={size} height={size} alt={name} />;
  return (
    <svg className="mark" width={size} height={size} viewBox="5 5 38 36" role="img" aria-label={name}>
      <g strokeWidth="1.6" strokeLinejoin="round">
        <path className="markLit" d="M40 8.5L7.5 20.5l10 5z" />
        <path className="markFold" d="M40 8.5L17.5 25.5l1.9 12 5.4-8.2z" />
        <path className="markShade" d="M40 8.5L22.6 27.6l10.6 8.2z" />
      </g>
    </svg>
  );
}
