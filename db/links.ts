import { and, count, desc, eq, gt, isNull, or, sql } from "drizzle-orm"
import { generateSlug } from "../app/upload-options"
import { isDuplicate, nameTaken } from "./items"
import { database } from "./runtime"
import { links, user } from "./schema"

export const MAX_LINKS = 10000

export function listLinks(owner: string) {
  return database()
    .select({
      code: links.code,
      destination: links.destination,
      clicks: links.clicks,
      createdAt: links.createdAt,
      expiresAt: links.expiresAt,
    })
    .from(links)
    .where(eq(links.owner, owner))
    .orderBy(desc(links.createdAt), links.code)
}

export function webAddress(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) return null
  try {
    const url = new URL(value.trim())
    return /^https?:$/.test(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

/** Returns the new code, or an HTTP status when it cannot be made. */
export async function shorten(options: {
  owner: string
  destination: unknown
  code?: unknown
  days?: unknown
}): Promise<string | number> {
  const destination = webAddress(options.destination)
  const wanted = typeof options.code === "string" ? options.code.trim() : ""
  const days = Number(options.days || 0)
  if (!destination || (wanted && !/^[a-zA-Z0-9_-]{2,64}$/.test(wanted))) return 400
  if (!Number.isInteger(days) || days < 0 || days > 3650) return 400
  const [{ total }] = await database()
    .select({ total: count() })
    .from(links)
    .where(eq(links.owner, options.owner))
  if (total >= MAX_LINKS) return 413
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = wanted || generateSlug("random", "")
    if (await nameTaken(code)) {
      if (wanted) return 409
      continue
    }
    try {
      await database().insert(links).values({
        code,
        owner: options.owner,
        destination,
        expiresAt: days ? new Date(Date.now() + days * 86400000) : null,
      })
      return code
    } catch (error) {
      if (!isDuplicate(error)) throw error
      if (wanted) return 409
    }
  }
  return 409
}

export async function removeLink(owner: string, code: string) {
  const rows = await database()
    .delete(links)
    .where(and(eq(links.owner, owner), eq(links.code, code)))
    .returning({ code: links.code })
  return rows.length > 0
}

/** Addresses that browsers, search engines and other services ask for by themselves. */
export const siteFile = (code: string) =>
  /^((robots|ads|app-ads|security|humans|llms|llms-full)\.txt|(favicon|index|apple-touch-icon[^.]*)\..+|sitemap[^.]*\.(xml|txt)(\.gz)?|(manifest|browserconfig|crossdomain|clientaccesspolicy|bingsiteauth)\.(json|xml)|(site|manifest)\.webmanifest|(sw|service-worker)\.js|(google|yandex_)[0-9a-f]+\.html)$/i.test(code)

/** Where a short link goes. Counts the click, unless the link has expired or run out. */
export async function followLink(code: string, countClick = true) {
  const allowed = siteFile(code)
    ? sql`exists (select 1 from ${user} where ${user.id} = ${links.owner} and ${user.role} in ('owner', 'admin'))`
    : undefined
  const usable = and(
    eq(links.code, code),
    allowed,
    or(isNull(links.expiresAt), gt(links.expiresAt, new Date())),
    or(isNull(links.maxClicks), sql`${links.clicks} < ${links.maxClicks}`),
  )
  const [row] = countClick
    ? await database()
        .update(links)
        .set({ clicks: sql`${links.clicks} + 1` })
        .where(usable)
        .returning({ destination: links.destination })
    : await database()
        .select({ destination: links.destination })
        .from(links)
        .where(usable)
  return row?.destination
}
