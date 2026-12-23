import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import { inside, type Person, type SourceFile } from "./core"
import { isDump, readDump } from "./dump"

type Row = Record<string, any>

/** Reads from a copy, so the original is never touched and may sit in a read-only folder. */
function open<T>(file: string, work: (all: (sql: string) => Row[], tables: Set<string>) => T): T {
  // Loaded here, so Node does not warn about it every time Host starts.
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite")
  const query = (db: InstanceType<typeof DatabaseSync>) => {
    try {
      const all = (sql: string) => db.prepare(sql).all() as Row[]
      return work(all, new Set(all("select name from sqlite_master where type = 'table'").map((row) => row.name)))
    } finally {
      db.close()
    }
  }
  const start = Buffer.alloc(65536)
  const handle = fs.openSync(file, "r")
  fs.readSync(handle, start)
  fs.closeSync(handle)
  if (start.subarray(0, 15).toString() !== "SQLite format 3") {
    if (!isDump(start.toString())) throw Error("That is not an SQLite database or a MySQL export (.sql).")
    // The same questions work for both once the rows are in a temporary database.
    const db = new DatabaseSync(":memory:")
    const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'
    for (const [name, { columns, rows }] of readDump(file)) {
      db.exec(`create table ${quote(name)} (${columns.map(quote).join(", ")})`)
      const add = db.prepare(`insert into ${quote(name)} values (${columns.map(() => "?").join(", ")})`)
      db.exec("begin")
      for (const row of rows) add.run(...row)
      db.exec("commit")
    }
    return query(db)
  }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "host-import-"))
  try {
    const copy = path.join(folder, "source.db")
    fs.copyFileSync(file, copy)
    // Recent changes can still be in the write-ahead log.
    if (fs.existsSync(file + "-wal")) fs.copyFileSync(file + "-wal", copy + "-wal")
    return query(new DatabaseSync(copy))
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
}

/** XBackBone stores times as UTC text without saying so. Chibisafe uses milliseconds. */
function time(value: unknown) {
  if (typeof value === "number") return value
  const parsed = Date.parse(String(value ?? "").replace(" ", "T") + "Z")
  return Number.isFinite(parsed) ? parsed : Date.now()
}

/** XBackBone 3 and 4 with SQLite: the database file and the storage folder. */
export function readXBackBone(file: string, storage: string): Person[] {
  return open(file, (all, tables) => {
    if (tables.has("resources")) return newer(all, storage)
    if (!tables.has("uploads") || !tables.has("users")) throw Error("This is not an XBackBone database")
    const tags = new Map<number, string[]>()
    if (tables.has("uploads_tags"))
      for (const row of all("select u.upload_id as id, t.name from uploads_tags u join tags t on t.id = u.tag_id"))
        tags.set(row.id, [...(tags.get(row.id) ?? []), row.name])
    const uploads = all("select * from uploads order by id")
    return all("select * from users order by id").map((person) => {
      const notes: string[] = []
      const files = uploads
        .filter((row) => row.user_id === person.id)
        .flatMap((row): SourceFile[] => {
          const source = inside(storage, row.storage_path)
          if (!source) {
            notes.push("Missing from the storage folder: " + row.storage_path)
            return []
          }
          return [{
            id: "xbb3-" + row.id,
            source,
            name: row.filename,
            time: time(row.timestamp),
            shared: !!row.published,
            tags: tags.get(row.id),
            addresses: person.user_code ? [person.user_code + "/" + row.code] : [],
          }]
        })
      return {
        name: person.username,
        email: person.email,
        storageMiB: person.max_disk_quota > 0 ? Math.ceil(person.max_disk_quota / 1048576) : null,
        folders: [],
        files,
        links: [],
        notes,
      }
    })
  })
}

/** Pastes are kept as they are, or compressed when that is shorter. */
function paste(value: string) {
  const packed = Buffer.from(value, "base64")
  if (packed[0] !== 0x1f || packed[1] !== 0x8b) return value
  try {
    return gunzipSync(packed).toString("utf8")
  } catch {
    return value
  }
}

function newer(all: (sql: string) => Row[], storage: string): Person[] {
  const people = all("select * from users order by id")
  const resources = all("select * from resources order by id")
  return people.map((person) => {
    const notes: string[] = []
    const mine = resources.filter((row) => row.user_id === person.id)
    let locked = 0
    const files: SourceFile[] = []
    const links: Person["links"] = []
    for (const row of mine) {
      const expires = row.expires_at ? time(row.expires_at) : null
      if (row.type === "DIRECTORY") continue
      if (row.password) locked++
      if (row.type === "LINK") {
        if (!row.password && !row.is_private && row.code && row.data)
          links.push({ code: row.code, destination: row.data, clicks: row.views, expires, time: time(row.created_at) })
        continue
      }
      const extension = row.extension ? "." + row.extension : ""
      const name = row.filename || (row.name || row.code || "file") + extension
      const source = row.fingerprint ? inside(storage, row.fingerprint)
        : row.data !== null ? { text: paste(row.data) } : undefined
      if (!source) {
        notes.push("Missing from the storage folder: " + name)
        continue
      }
      files.push({
        id: "xbb4-" + row.id,
        source,
        name: typeof source === "string" || extension || row.filename ? name : name + ".txt",
        type: typeof source === "string" ? row.mime ?? undefined : "text/plain",
        time: time(row.published_at ?? row.created_at),
        shared: !row.is_private && !row.password && !!row.code,
        folder: row.parent_id ? "xbb4-" + row.parent_id : null,
        expires,
        // Links from version 3 were /USER/CODE. Version 4 only kept the code.
        addresses: [row.code, ...(row.legacy_code ? ["*/" + row.legacy_code] : [])],
      })
    }
    if (locked) notes.push(`${locked} password-protected items become private or are left out. Their passwords cannot be moved.`)
    return {
      name: person.name,
      email: person.email,
      storageMiB: person.quota > 0 ? Math.ceil(person.quota / 1048576) : null,
      folders: mine
        .filter((row) => row.type === "DIRECTORY")
        .map((row) => ({
          id: "xbb4-" + row.id,
          name: row.name || "Folder",
          parent: row.parent_id ? "xbb4-" + row.parent_id : null,
          time: time(row.created_at),
        })),
      files,
      links,
      notes,
    }
  })
}

/** Chibisafe 7: the database file and the uploads folder. */
export function readChibisafe(file: string, uploads: string): Person[] {
  return open(file, (all, tables) => {
    if (!tables.has("file_metadata"))
      throw Error("This is not a Chibisafe 7 database. Update Chibisafe to version 7 first.")
    const group = (rows: Row[], key: string, value: string) => {
      const map = new Map<number, any[]>()
      for (const row of rows) map.set(row[key], [...(map.get(row[key]) ?? []), row[value]])
      return map
    }
    const tags = group(all("select f.file_id, t.name from files_to_tags f join tags t on t.id = f.tag_id"), "file_id", "name")
    const placed = group(all("select file_id, folder_id from files_to_folders"), "file_id", "folder_id")
    const held = new Set(all("select file_id from quarantine_files").map((row) => row.file_id))
    const folders = all("select * from folders order by id")
    const files = all(`select f.*, m.original_filename, m.mime_type
      from files f left join file_metadata m on m.file_id = f.id order by f.id`)
    return all("select * from users order by id").map((person) => {
      const notes: string[] = []
      const own = folders.filter((row) => row.user_id === person.id)
      const ownIds = new Set(own.map((row) => row.id))
      let extra = 0
      const kept = files
        .filter((row) => row.user_id === person.id)
        .flatMap((row): SourceFile[] => {
          if (held.has(row.id)) {
            notes.push("Left out because it is quarantined: " + row.original_filename)
            return []
          }
          const source = inside(uploads, row.path.replace(/^uploads\//, "")) ?? inside(uploads, row.filename)
          if (!source) {
            notes.push("Missing from the uploads folder: " + row.filename)
            return []
          }
          const places = (placed.get(row.id) ?? []).filter((id) => ownIds.has(id))
          if (places.length > 1) extra++
          return [{
            id: "chibi-" + row.uuid,
            source,
            name: row.original_filename || row.filename,
            type: row.mime_type ?? undefined,
            time: time(row.created_at),
            shared: true,
            tags: tags.get(row.id),
            folder: places.length ? "chibi-" + places[0] : null,
            addresses: [row.filename],
            direct: true,
          }]
        })
      if (extra) notes.push(`${extra} files were in several folders. Each one is kept in the first.`)
      return {
        name: person.username,
        folders: own.map((row) => ({ id: "chibi-" + row.id, name: row.name, time: time(row.created_at) })),
        files: kept,
        links: [],
        notes,
      }
    })
  })
}
