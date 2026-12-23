export type NameFormat = "random" | "date" | "uuid" | "name" | "gfycat"
export type CompressionFormat = "default" | "jpg" | "png" | "webp" | "avif"
export type EmbedMode = "default" | "none"

export type UploadOptions = {
  slug?: string
  format?: NameFormat
  expires?: number
  maxViews?: number
  compression?: number
  compressionFormat?: CompressionFormat
  password?: string
  domain?: string
  embedMode?: EmbedMode
  privateOnly?: boolean
}

export const EXPIRY_OPTIONS = [
  { value: "never", label: "Never expires", ms: undefined },
  { value: "1h", label: "1 hour", ms: 3600000 },
  { value: "24h", label: "24 hours", ms: 86400000 },
  { value: "7d", label: "7 days", ms: 604800000 },
  { value: "30d", label: "30 days", ms: 2592000000 },
] as const

export const NAME_FORMAT_OPTIONS: Array<{ value: NameFormat; label: string }> = [
  { value: "random", label: "Random (1OzXDF)" },
  { value: "gfycat", label: "Words (SwiftGoldenFox-x7Kp)" },
  { value: "date", label: "Date (2026-12-20_04-37-20-x7Kp)" },
  { value: "uuid", label: "UUID" },
  { value: "name", label: "Use file name" },
]

export const COMPRESSION_FORMAT_OPTIONS: Array<{
  value: CompressionFormat
  label: string
}> = [
  { value: "default", label: "Default (.jpg)" },
  { value: "jpg", label: ".jpg" },
  { value: "png", label: ".png" },
  { value: "webp", label: ".webp" },
  { value: "avif", label: ".avif" },
]

const ADJ = [
  "Amber", "Brisk", "Calm", "Crisp", "Dusk", "Faint", "Golden", "Hollow",
  "Ivory", "Keen", "Lucid", "Misty", "Noble", "Ochre", "Quiet", "Rapid",
  "Silver", "Solar", "Swift", "Velvet", "Vivid", "Warm",
]
const NOUN = [
  "Badger", "Cedar", "Comet", "Crane", "Falcon", "Finch", "Fox", "Harbor",
  "Heron", "Kestrel", "Lantern", "Lynx", "Maple", "Marten", "Osprey",
  "Otter", "Pebble", "Raven", "Ridge", "Sparrow", "Timber", "Wren",
]

/** Part of every made-up link, so nobody can find files by trying names. */
function random(length: number) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  let out = ""
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(8))) {
      if (byte < 248) out += chars[byte % chars.length]
      if (out.length === length) break
    }
  }
  return out
}

export function generateSlug(format: NameFormat, originalName: string): string {
  if (format === "uuid") return crypto.randomUUID()
  if (format === "date") {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}_${pad(d.getUTCHours())}-${pad(d.getUTCMinutes())}-${pad(d.getUTCSeconds())}-${random(4)}`
  }
  if (format === "name") {
    const base = originalName.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48)
    return base.length >= 2 ? base : generateSlug("random", originalName)
  }
  if (format === "gfycat") {
    const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)]
    return `${pick(ADJ)}${pick(ADJ)}${pick(NOUN)}-${random(4)}`
  }
  return random(6)
}
