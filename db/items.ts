import { and, count, desc, eq, gt, inArray, lt, sql } from "drizzle-orm"
import type { Item } from "../app/api/library/storage"
import { suffix } from "../app/reader-kind"
import { database } from "./runtime"
import { items, legacyFiles, links, removedItems, user } from "./schema"

type Row = typeof items.$inferSelect
type Database = ReturnType<typeof database>
type Handle = Pick<Database, "select" | "insert" | "update" | "delete">

/** Leaves out empty values, so rows look the same as they did in the JSON index. */
function toItem({ owner, revision, ...row }: Row): Item {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== null && value !== false),
  ) as unknown as Item
}

function toRow(owner: string, item: Item, revision = 0): Row {
  return {
    owner,
    revision,
    id: item.id,
    parent: item.parent,
    name: item.name,
    type: item.type,
    size: item.size,
    time: Math.round(item.time),
    star: !!item.star,
    trash: !!item.trash,
    legacyPublic: !!item.legacyPublic,
    share: item.share ?? null,
    shareExpiresAt: item.shareExpiresAt ?? null,
    maxViews: item.maxViews ?? null,
    views: item.views ?? null,
    domain: item.domain ?? null,
    passwordHash: item.passwordHash ?? null,
    embedMode: item.embedMode ?? null,
    embed: item.embed ?? null,
    tags: item.tags?.length ? item.tags : null,
    blob: item.blob ?? null,
  }
}

export async function listItems(owner: string) {
  const rows = await database()
    .select()
    .from(items)
    .where(eq(items.owner, owner))
    .orderBy(desc(items.time), items.id)
  return rows.map(toItem)
}

export async function getItem(owner: string, id: string) {
  const [row] = await database()
    .select()
    .from(items)
    .where(and(eq(items.owner, owner), eq(items.id, id)))
  return row && toItem(row)
}

export async function itemsIn(owner: string, parent: string) {
  const rows = await database()
    .select()
    .from(items)
    .where(and(eq(items.owner, owner), eq(items.parent, parent)))
    .orderBy(desc(items.time), items.id)
  return rows.map(toItem)
}

/** Names and sizes for administrators. Never the link, which would let them open the file. */
export async function searchItems(owner: string, text: string, limit = 50) {
  return database()
    .select({
      id: items.id,
      name: items.name,
      type: items.type,
      size: items.size,
      time: items.time,
      trash: items.trash,
      shared: sql<boolean>`${items.share} is not null`,
    })
    .from(items)
    .where(
      and(
        eq(items.owner, owner),
        sql`${items.type} <> 'folder'`,
        text ? sql`strpos(lower(${items.name}), lower(${text})) > 0` : undefined,
      ),
    )
    .orderBy(desc(items.time), items.id)
    .limit(limit)
}

/** Links are unique across every user, so a link also tells us whose file it is. */
export async function itemByShare(share: string) {
  const [row] = await database().select().from(items).where(eq(items.share, share))
  return row && { owner: row.owner, item: toItem(row) }
}

/** Whether an ending already leads somewhere, as a file, a short link or an old address. */
export async function nameTaken(name: string) {
  const [row] = await database().execute<{ taken: boolean }>(sql`select
    exists (select 1 from ${items} where ${items.share} = ${name}) or
    exists (select 1 from ${links} where ${links.code} = ${name}) or
    exists (select 1 from ${legacyFiles}
      where ${legacyFiles.name} = ${name} or split_part(${legacyFiles.name}, '.', 1) = ${name}) as taken`)
    .then((result) => result.rows)
  return row.taken
}

/** The current link of a file that an old address points to. Ends for good once it is revoked. */
export async function legacyLink(address: string) {
  // Most services accept the code with or without the file extension.
  const bare = address.replace(/\.[a-z0-9]{1,12}$/i, "")
  const rows = await database()
    .select({ address: legacyFiles.name, share: items.share, name: items.name, direct: legacyFiles.direct })
    .from(legacyFiles)
    .innerJoin(items, and(eq(items.owner, legacyFiles.owner), eq(items.id, legacyFiles.item)))
    .where(and(inArray(legacyFiles.name, [address, bare]), eq(items.legacyPublic, true)))
  const row = rows.find((found) => found.address === address) ?? rows[0]
  return row?.share ? { token: row.share + suffix(row.name), direct: row.direct } : undefined
}

export async function legacyNames(owner: string) {
  const rows = await database()
    .select({ name: legacyFiles.name, item: legacyFiles.item })
    .from(legacyFiles)
    // Only Zipline names work under /u/ and /raw/, which is what the dashboard copies.
    .where(and(eq(legacyFiles.owner, owner), eq(legacyFiles.direct, false), sql`${legacyFiles.name} like '%.%' and ${legacyFiles.name} not like '%/%'`))
  return new Map(rows.map((row) => [row.item, row.name]))
}

export async function usageOf(owner?: string) {
  const files = database()
    .select({
      owner: items.owner,
      count: count().as("count"),
      // Identical files are stored once for each user.
      size: sql<number>`max(${items.size})`.as("size"),
    })
    .from(items)
    .where(and(sql`${items.type} <> 'folder'`, owner ? eq(items.owner, owner) : undefined))
    .groupBy(items.owner, sql`coalesce(${items.blob}, ${items.id})`)
    .as("files")
  const rows = await database()
    .select({
      owner: files.owner,
      files: sql<string>`sum(${files.count})`,
      bytes: sql<string>`sum(${files.size})`,
    })
    .from(files)
    .groupBy(files.owner)
  return new Map(
    rows.map((row) => [row.owner, { files: Number(row.files), bytes: Number(row.bytes) }]),
  )
}

export async function blobsInUse(owner: string, blobs: string[]) {
  if (!blobs.length) return new Set<string>()
  const found = new Set<string>()
  for (let i = 0; i < blobs.length; i += 1000) {
    const rows = await database()
      .selectDistinct({ blob: items.blob })
      .from(items)
      .where(and(eq(items.owner, owner), inArray(items.blob, blobs.slice(i, i + 1000))))
    for (const row of rows) found.add(row.blob!)
  }
  return found
}

/** Goes up with every change, so an open dashboard only downloads the list when it is different. */
export async function revisionOf(owner: string) {
  const [row] = await database()
    .select({ revision: user.revision })
    .from(user)
    .where(eq(user.id, owner))
  return row?.revision ?? 0
}

/** What is different since a revision, for a dashboard that already has the rest. */
export async function changesSince(owner: string, revision: number) {
  // Read first, so a change made in between is sent again instead of being missed.
  const now = await revisionOf(owner)
  const [rows, gone] = await Promise.all([
    database().select().from(items).where(and(eq(items.owner, owner), gt(items.revision, revision))),
    database()
      .select({ id: removedItems.id })
      .from(removedItems)
      .where(and(eq(removedItems.owner, owner), gt(removedItems.revision, revision))),
  ])
  return { revision: now, items: rows.map(toItem), removed: gone.map((row) => row.id) }
}

/** Dashboards that were away for a day load everything again, so a month is plenty. */
export async function clearRemoved() {
  await database().delete(removedItems).where(lt(removedItems.at, new Date(Date.now() - 30 * 86400000)))
}

/** The rows one edit can touch or needs to check, instead of the whole library. */
export async function itemsFor(owner: string, ids: string[], action: string, value: unknown) {
  const list = (values: string[]) => sql.join(values.map((id) => sql`${id}`), sql`, `)
  const wanted = new Set(ids)
  if (action === "purge") {
    const start = value === "all" ? sql`` : ids.length ? sql`and id in (${list(ids)})` : sql`and false`
    const { rows } = await database().execute<{ id: string }>(sql`with recursive gone as (
      select id from ${items} where owner_id = ${owner} and trash ${start}
      union select i.id from ${items} i join gone on i.owner_id = ${owner} and i.parent = gone.id
    ) select id from gone`)
    wanted.clear()
    for (const row of rows) wanted.add(row.id)
  }
  const place = action === "folder" ? ids[0] : action === "move" ? value : undefined
  if (typeof place === "string") {
    const { rows } = await database().execute<{ id: string }>(sql`with recursive above as (
      select id, parent from ${items} where owner_id = ${owner} and id = ${place}
      union select i.id, i.parent from ${items} i join above on i.owner_id = ${owner} and i.id = above.parent
    ) select id from above`)
    for (const row of rows) wanted.add(row.id)
  }
  const found: Item[] = []
  const all = [...wanted]
  for (let i = 0; i < all.length; i += 1000)
    found.push(...(await database().select().from(items)
      .where(and(eq(items.owner, owner), inArray(items.id, all.slice(i, i + 1000))))).map(toItem))
  return found
}

export async function applyChanges(owner: string, put: Item[], remove: string[] = []) {
  if (!put.length && !remove.length) return
  await database().transaction(async (tx) => {
    // This also makes changes to one library wait for each other, so revisions become visible in order.
    const [touched] = await tx
      .update(user)
      .set({ revision: sql`${user.revision} + 1` })
      .where(eq(user.id, owner))
      .returning({ revision: user.revision })
    if (!touched) throw Error("Library is closed")
    const { revision } = touched
    for (let i = 0; i < remove.length; i += 1000) {
      const part = remove.slice(i, i + 1000)
      await tx.delete(items).where(and(eq(items.owner, owner), inArray(items.id, part)))
      await tx
        .insert(removedItems)
        .values(part.map((id) => ({ owner, id, revision })))
        .onConflictDoUpdate({ target: [removedItems.owner, removedItems.id], set: { revision, at: new Date() } })
    }
    // An import can bring back something that was deleted before.
    for (let i = 0; i < put.length; i += 1000)
      await tx
        .delete(removedItems)
        .where(and(eq(removedItems.owner, owner), inArray(removedItems.id, put.slice(i, i + 1000).map((item) => item.id))))
    await putItems(tx, owner, put, revision)
  })
}

export async function putItems(db: Handle, owner: string, put: Item[], revision = 0) {
  // Views are left alone, because someone may open the link while it is being edited.
  const { owner: _owner, id: _id, views: _views, ...columns } = toRow(owner, {} as Item)
  const updated = Object.fromEntries(
    Object.keys(columns).map((key) => [
      key,
      sql.raw(`excluded."${items[key as keyof typeof columns].name}"`),
    ]),
  )
  // Only a new link starts over.
  updated.views = sql`case when excluded.share is not null and ${items.share} is distinct from excluded.share then 0 else ${items.views} end`
  for (let i = 0; i < put.length; i += 500)
    await db
      .insert(items)
      .values(put.slice(i, i + 500).map((item) => toRow(owner, item, revision)))
      .onConflictDoUpdate({ target: [items.owner, items.id], set: updated })
}

/** Counts one view unless the limit is already reached. */
export async function countView(owner: string, id: string) {
  const rows = await database()
    .update(items)
    .set({ views: sql`coalesce(${items.views}, 0) + 1` })
    .where(
      and(
        eq(items.owner, owner),
        eq(items.id, id),
        sql`coalesce(${items.views}, 0) < ${items.maxViews}`,
      ),
    )
    .returning({ id: items.id })
  return rows.length > 0
}

export function isDuplicate(error: unknown): boolean {
  const { code, cause } = (error ?? {}) as { code?: string; cause?: unknown }
  return code === "23505" || (!!cause && isDuplicate(cause))
}
