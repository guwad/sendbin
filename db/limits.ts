import { eq } from "drizzle-orm"
import { policy, type Limits } from "../app/api/library/storage"
import { database } from "./runtime"
import { user } from "./schema"

type Row = { role: string; storageLimit: number | null; fileLimit: number | null }

/** A personal limit wins, then the member default. Zero means unlimited. */
export function limitsOf(row: Row): Limits {
  if (row.role === "owner") return { bytes: 0, files: 0 }
  const rules = row.role === "user" ? policy() : { storage: 0, files: 0 }
  return {
    bytes: (row.storageLimit ?? rules.storage) * 1048576,
    files: row.fileLimit ?? rules.files,
  }
}

export async function limitsFor(id: string) {
  const [row] = await database()
    .select({ role: user.role, storageLimit: user.storageLimit, fileLimit: user.fileLimit })
    .from(user)
    .where(eq(user.id, id))
  if (!row) throw Error("Unknown user")
  return limitsOf(row)
}
