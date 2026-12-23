import { Menu } from "@base-ui/react/menu"
import { Check, SortAscending, SortDescending, CaretDown } from "@phosphor-icons/react"
const groups = [
  ["Name", "Name", "Reverse"],
  ["Date added", "Oldest", "Newest"],
  ["Size", "Smallest", "Largest"],
]
export function SortMenu({
  order,
  change,
}: {
  order: string
  change: (s: string) => void
}) {
  const [field, asc, desc] =
    groups.find((g) => g.slice(1).includes(order)) || groups[0]
  const up = order === asc,
    Icon = up ? SortAscending : SortDescending
  return (
    <Menu.Root>
      <Menu.Trigger
        className="sortby"
        aria-label={
          "Sort by " + field + ", " + (up ? "ascending" : "descending")
        }
      >
        <Icon />
        <span>{field}</span>
        <CaretDown size={12} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={6} align="end" style={{ zIndex: 8 }}>
          <Menu.Popup className="profile sortmenu">
            <small>Sort by</small>
            <Menu.RadioGroup
              value={field}
              onValueChange={(v) => {
                const g = groups.find((x) => x[0] === v)!
                change(g[v === "Name" ? 1 : 2])
              }}
            >
              {groups.map(([key]) => (
                <Menu.RadioItem closeOnClick key={key} value={key}>
                  {key}
                  <Menu.RadioItemIndicator>
                    <Check weight="bold" />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            <hr />
            <Menu.RadioGroup value={order} onValueChange={change}>
              {[asc, desc].map((v, i) => (
                <Menu.RadioItem closeOnClick key={v} value={v}>
                  {i ? "Descending" : "Ascending"}
                  <Menu.RadioItemIndicator>
                    <Check weight="bold" />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
