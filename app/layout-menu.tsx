import { useRef } from "react";
import { Popover } from "@base-ui/react/popover";
import { Switch } from "@base-ui/react/switch";
import {
  ListBullets,
  List,
  Rows,
  GridFour,
  Images,
  Columns,
  CaretDown,
} from "@phosphor-icons/react";
const icons = {
  Details: ListBullets,
  List,
  Cards: Rows,
  Grid: GridFour,
  Photos: Images,
  Columns,
};
export type Layout = keyof typeof icons;
export const initial = {
  start: "Files",
  extensions: true,
  thumbnails: true,
  adaptive: false,
  drop: "Review",
  paste: "Review",
  domain: "",
  viewer: "Window",
  muted: true,
  navigation: true,
  warn: true,
};
export function LayoutMenu({
  mode,
  choose,
  zoom,
  scale,
  options,
  update,
  split,
  divide,
}: {
  mode: Layout;
  choose: (v: Layout) => void;
  zoom: number;
  scale: (v: number) => void;
  options: typeof initial;
  update: (o: typeof initial) => void;
  split: boolean;
  divide: (v: boolean) => void;
}) {
  const Icon = icons[mode] || GridFour;
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Popover.Root>
      <Popover.Trigger
        className="layoutTrigger"
        aria-label="Layout"
        title="Layout"
      >
        <Icon />
        <CaretDown size={12} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={7} style={{ zIndex: 8 }}>
          <Popover.Popup className="layouts" ref={popup} initialFocus={popup}>
            <Popover.Title>Layout</Popover.Title>
            <div className="modes">
              {Object.entries(icons).map(([key, Symbol]) => (
                <button
                  key={key}
                  className={key === "Columns" ? "columnsToggle" : ""}
                  aria-pressed={key === "Columns" ? split : mode === key}
                  onClick={() =>
                    key === "Columns" ? divide(!split) : choose(key as Layout)
                  }
                >
                  <Symbol size={21} />
                  {key}
                </button>
              ))}
            </div>
            <div className="sizing">
              Size{" "}
              <input
                type="range"
                aria-label="Item size"
                min={94}
                max={240}
                value={zoom}
                onChange={(e) => scale(+e.target.value)}
              />
            </div>
            {(["extensions", "thumbnails", "adaptive"] as const).map(
              (key, i) => (
                <Switch.Root
                  key={key}
                  className={"option " + key}
                  checked={options[key]}
                  onCheckedChange={(v) => update({ ...options, [key]: v })}
                >
                  <span>
                    {["File extensions", "Thumbnails", "Adaptive layout"][i]}
                  </span>
                  <i>
                    <Switch.Thumb />
                  </i>
                </Switch.Root>
              ),
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
