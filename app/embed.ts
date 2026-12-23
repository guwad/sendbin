export const defaults = {
  // Empty follows the name of the installation.
  site: "",enabled:true,
  showMime: false,
  previewText: true,
  viewCaption: "",
  captionAlign: "left",
  publicUploads: false,
  title: "{name}",
  description: "{type} · {size}",
  color: "#998456",
  media: true,
}
/** What administrators can set for everybody who has not picked their own. */
export const SHARED = ["title", "description", "color", "media"] as const
export type SharedEmbed = Pick<typeof defaults, (typeof SHARED)[number]>
export const isSharedEmbed = (value: any): value is SharedEmbed =>
  typeof value?.title === "string" && !!value.title.trim() && value.title.length <= 150 &&
  typeof value.description === "string" && value.description.length <= 300 &&
  typeof value.color === "string" && /^#[a-f0-9]{6}$/i.test(value.color) && typeof value.media === "boolean"
export function render(
  settings: typeof defaults,
  file: { name: string; type: string; size: number },
) {
  const tokens: Record<string, string> = {
    name: file.name,
    type: file.type.split("/").pop()!.toUpperCase(),
    size:
      file.size >= 1048576
        ? (file.size / 1048576).toFixed(1) + " MB"
        : Math.ceil(file.size / 1024) + " KB",
  }
  const fill = (s: string) =>
    s.replace(/\{(name|type|size)\}/g, (_, key) => tokens[key])
  return {
    ...settings,
    viewCaption: fill(settings.viewCaption || ""),
    title: fill(settings.title),
    description: fill(settings.description),
  }
}
