import { count, eq } from "drizzle-orm"
import fs from "node:fs"
import path from "node:path"
import type { Item } from "../app/api/library/storage"
import { userDir } from "../app/space"
import { putItems } from "./items"
import { database } from "./runtime"
import { items, user } from "./schema"

/** Libraries whose file list still has to move into the database. */
export async function pendingImports() {
  const people = await database().select({ id: user.id }).from(user)
  return people.filter(({ id }) => fs.existsSync(path.join(userDir(id), "index.json")))
}

/** Moves each JSON file list into the database once, and keeps the original beside it. */
export async function importIndexes() {
  for (const { id } of await pendingImports()) {
    const dir = userDir(id)
    const source = path.join(dir, "index.json")
    const rows: Item[] = JSON.parse(fs.readFileSync(source, "utf8"))
    await database().transaction(async (tx) => {
      const existing = await tx.select({ n: count() }).from(items).where(eq(items.owner, id))
      // A crash after saving but before the rename leaves both. The database is newer.
      if (existing[0].n) return
      await putItems(tx, id, rows)
      const saved = await tx.select({ n: count() }).from(items).where(eq(items.owner, id))
      if (saved[0].n !== rows.length) throw Error("File list import does not match")
    })
    fs.renameSync(source, path.join(dir, "index.imported.json"))
    console.log("Moved " + rows.length + " items into the database")
  }
}
