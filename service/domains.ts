function defaultOrigin() {
  const value =
    process.env.HOST_LINK_DOMAIN?.trim() ||
    process.env.BETTER_AUTH_URL?.trim() ||
    "http://localhost:3481"
  return new URL(value.includes("://") ? value : `https://${value}`)
}

export function allowedLinkDomains(): string[] {
  const out = new Set<string>([defaultOrigin().host.toLowerCase()])
  const extra = (process.env.HOST_ALLOWED_DOMAINS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  for (const d of extra) {
    try {
      out.add(new URL(d.includes("://") ? d : `https://${d}`).host.toLowerCase())
    } catch {
      // ignore invalid domain entries
    }
  }
  return Array.from(out)
}

export function resolveLinkOrigin(requestedDomain?: string | null): string | null {
  const main = defaultOrigin()
  if (!requestedDomain || !requestedDomain.trim()) return main.origin
  let host: string
  try {
    const raw = requestedDomain.trim().toLowerCase()
    host = new URL(raw.includes("://") ? raw : `https://${raw}`).host.toLowerCase()
  } catch {
    return null
  }
  // Home servers are often plain http, so the main address keeps its own protocol.
  if (host === main.host.toLowerCase()) return main.origin
  if (!allowedLinkDomains().includes(host)) return null
  const proto = host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http:" : "https:"
  return `${proto}//${host}`
}

/** A separate address for the files themselves, when one is set. It must not be one people sign in on. */
export function filesOrigin(): string | null {
  const value = process.env.HOST_FILES_URL?.trim()
  if (!value) return null
  try {
    const url = new URL(value)
    if (!/^https?:$/.test(url.protocol) || allowedLinkDomains().includes(url.host.toLowerCase())) return null
    return url.origin
  } catch {
    return null
  }
}
