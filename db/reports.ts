import { and, count, desc, eq } from "drizzle-orm"
import { randomUUID } from "node:crypto"
import { suffix } from "../app/reader-kind"
import { getItem, itemByShare } from "./items"
import { database } from "./runtime"
import { items, reports, user } from "./schema"

export const REASONS = ["malware", "illegal", "copyright", "personal", "other"]

/** Notes a complaint about a shared file. Returns false when the link leads nowhere. */
export async function report(token: string, reason: string, message: string) {
  const ext = suffix(token)
  const found = await itemByShare(token.slice(0, token.length - ext.length))
  if (!found || found.item.trash || found.item.passwordHash) return false
  if (ext && (found.item.type === "folder" || suffix(found.item.name).toLowerCase() !== ext.toLowerCase())) return false
  if (found.item.shareExpiresAt && Date.now() > found.item.shareExpiresAt) return false
  // A link without views left can still be reported, because whoever used up the last view has just seen the file.
  let parent = found.item.parent
  const seen = new Set<string>()
  while (parent !== "root") {
    const folder = seen.has(parent) ? undefined : await getItem(found.owner, parent)
    if (!folder || folder.trash) return false
    seen.add(parent)
    parent = folder.parent
  }
  const open = and(eq(reports.owner, found.owner), eq(reports.item, found.item.id))
  // Enough to judge a file by. More would only fill the list.
  const [{ total }] = await database().select({ total: count() }).from(reports).where(open)
  if (total < 10)
    await database().insert(reports).values({ id: randomUUID(), owner: found.owner, item: found.item.id, reason, message: message || null })
  return true
}

export async function listReports() {
  return database()
    .select({
      id: reports.id, reason: reports.reason, message: reports.message, at: reports.at,
      owner: user.name, ownerId: user.id, role: user.role,
      item: items.id, name: items.name, type: items.type, size: items.size, share: items.share,
    })
    .from(reports)
    .innerJoin(items, and(eq(items.owner, reports.owner), eq(items.id, reports.item)))
    .innerJoin(user, eq(user.id, reports.owner))
    .orderBy(desc(reports.at))
    .limit(200)
}
export async function countReports() {
  const [{ total }] = await database().select({ total: count() }).from(reports)
  return total
}
/** Closes every report about one file. */
export async function closeReports(owner: string, item: string) {
  await database().delete(reports).where(and(eq(reports.owner, owner), eq(reports.item, item)))
}
