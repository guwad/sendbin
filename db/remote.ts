import { and, count, eq, inArray, sql } from "drizzle-orm"
import { database } from "./runtime"
import { items, remoteFiles } from "./schema"

type State = typeof remoteFiles.$inferSelect["state"]
const one = (library: string, blob: string) =>
  and(eq(remoteFiles.library, library), eq(remoteFiles.blob, blob))

export async function remoteRow(library: string, blob: string) {
  const [row] = await database().select().from(remoteFiles).where(one(library, blob))
  return row
}

export async function setMoving(library: string, blob: string, size: number) {
  await database()
    .insert(remoteFiles)
    .values({ library, blob, size, state: "moving" })
    .onConflictDoUpdate({ target: [remoteFiles.library, remoteFiles.blob], set: { size, state: "moving" } })
}

/** Only succeeds while it is still wanted, so data deleted during the move is not kept. */
export async function setStored(library: string, blob: string) {
  const rows = await database()
    .update(remoteFiles)
    .set({ state: "stored" })
    .where(and(one(library, blob), eq(remoteFiles.state, "moving")))
    .returning({ blob: remoteFiles.blob })
  return rows.length > 0
}

/** Marks data for removal from the bucket. All of a library when no names are given. */
export async function setGone(library: string, blobs?: string[]) {
  if (blobs && !blobs.length) return
  await database()
    .update(remoteFiles)
    .set({ state: "gone" })
    .where(and(eq(remoteFiles.library, library), blobs && inArray(remoteFiles.blob, blobs)))
}

export async function forget(library: string, blob: string) {
  await database().delete(remoteFiles).where(and(one(library, blob), eq(remoteFiles.state, "gone")))
}

export async function rowsIn(state: State, limit?: number) {
  const query = database().select().from(remoteFiles).where(eq(remoteFiles.state, state))
  return limit ? query.limit(limit) : query
}

export async function remoteSizes(library: string) {
  const rows = await database()
    .select({ blob: remoteFiles.blob, size: remoteFiles.size })
    .from(remoteFiles)
    .where(and(eq(remoteFiles.library, library), eq(remoteFiles.state, "stored")))
  return new Map(rows.map((row) => [row.blob, row.size]))
}

export async function remoteTotals() {
  const [row] = await database()
    .select({ files: count(), bytes: sql<string>`coalesce(sum(${remoteFiles.size}), 0)` })
    .from(remoteFiles)
    .where(eq(remoteFiles.state, "stored"))
  return { files: row.files, bytes: Number(row.bytes) }
}

/** Every piece of stored data that a file refers to. */
export async function storedBlobs() {
  return database()
    .select({ owner: items.owner, blob: sql<string>`${items.blob}`, size: sql<number>`max(${items.size})`.mapWith(Number) })
    .from(items)
    .where(sql`${items.blob} is not null`)
    .groupBy(items.owner, items.blob)
}

export async function blobTypes(owner: string, blobs: string[]) {
  const rows = blobs.length ? await database()
    .select({ blob: items.blob, type: items.type })
    .from(items)
    .where(and(eq(items.owner, owner), inArray(items.blob, blobs))) : []
  return new Map(rows.map((row) => [row.blob!, row.type]))
}
