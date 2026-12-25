import { NAME } from "../../app/brand"
import { count, eq } from "drizzle-orm"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { blocked, diskFull, exclusive, overLimit, policy, safeType, usage, type Item, type Limits } from "../../app/api/library/storage"
import { userDir, withUser } from "../../app/space"
import { generateSlug } from "../../app/upload-options"
import { createAuth } from "../../db/auth"
import { createLink } from "../../db/invites"
import { applyChanges, itemByShare, listItems, nameTaken } from "../../db/items"
import { MAX_LINKS, siteFile, webAddress } from "../../db/links"
import { database } from "../../db/runtime"
import { legacyFiles, links, user } from "../../db/schema"

/** What every importer turns its own format into. */
export type Person = {
  name: string
  email?: string
  storageMiB?: number | null
  fileLimit?: number | null
  folders: { id: string; name: string; parent?: string | null; time: number }[]
  files: SourceFile[]
  links: ShortLink[]
  /** Things worth telling the person running the import. */
  notes: string[]
}
export type SourceFile = {
  id: string
  /** A path on disk, or the text of a paste. */
  source: string | { text: string }
  name: string
  type?: string
  time: number
  shared: boolean
  star?: boolean
  tags?: string[]
  folder?: string | null
  views?: number
  maxViews?: number | null
  expires?: number | null
  /** Where the file used to be reachable, such as "abc.png" or "user/abc". */
  addresses?: string[]
  /** The old address gave the file itself instead of a page around it. */
  direct?: boolean
}
export type ShortLink = {
  code: string
  destination: string
  clicks?: number
  maxClicks?: number | null
  expires?: number | null
  time?: number
}
export type Options = {
  log: (line: string) => void
  step?: () => void
  /** Somebody importing into their own library. Upload rules apply, and old addresses are left alone. */
  self?: boolean
  /** Whether the owner started this. Nobody else may add things to the owner's library. */
  byOwner?: boolean
  /** Who ran the import, so generated setup links end if their access does. */
  actor?: string
  limits?: Limits
}

const TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif",
  mp4: "video/mp4", webm: "video/webm", ogv: "video/ogg",
  mp3: "audio/mpeg", wav: "audio/wav", flac: "audio/flac", ogg: "audio/ogg", aac: "audio/aac", m4a: "audio/mp4",
  txt: "text/plain", log: "text/plain", md: "text/plain", pdf: "application/pdf",
}
export const typeOf = (name: string) =>
  TYPES[path.extname(name).slice(1).toLowerCase()] ?? "application/octet-stream"

/** A file inside a folder, or nothing when it is missing or tries to point elsewhere. */
export function inside(root: string, relative: string) {
  try {
    const base = fs.realpathSync(root)
    const found = fs.realpathSync(path.join(base, relative))
    return found.startsWith(base + path.sep) && fs.statSync(found).isFile() ? found : undefined
  } catch {
    return undefined
  }
}

/** Copies a file into a library under its checksum. */
async function store(source: SourceFile["source"], dir: string) {
  const hash = createHash("sha256")
  let size = 0
  const tmp = path.join(dir, randomUUID() + ".part")
  try {
    await pipeline(
      typeof source === "string" ? fs.createReadStream(source) : Readable.from([Buffer.from(source.text)]),
      new Transform({
        transform(chunk, _, done) {
          hash.update(chunk)
          size += chunk.length
          done(null, chunk)
        },
      }),
      fs.createWriteStream(tmp),
    )
    const blob = hash.digest("hex")
    const target = path.join(dir, blob)
    if (!fs.existsSync(target)) fs.renameSync(tmp, target)
    return { blob, size }
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

async function account(name: string, email: string, byOwner: boolean) {
  const address = email.toLowerCase()
  const find = async () =>
    (await database().select({ id: user.id, role: user.role }).from(user).where(eq(user.email, address)))[0]
  const existing = await find()
  if (existing?.role === "owner" && !byOwner) throw Error("Only the owner can import into the owner's library.")
  if (existing) return { id: existing.id, role: existing.role, created: false }
  const [{ total }] = await database().select({ total: count() }).from(user)
  if (!total) throw Error(`Open ${NAME} in your browser and create the owner account first.`)
  await createAuth(
    database(),
    process.env.BETTER_AUTH_URL!,
    process.env.BETTER_AUTH_SECRET!,
    true,
  ).api.signUpEmail({
    body: { name: name.slice(0, 60) || address, email: address, password: randomBytes(32).toString("hex") },
  })
  return { ...(await find())!, created: true }
}

/** Adds one person's files and links to the account with this email. Safe to run again. */
export async function importPerson(person: Person, email: string, { log, step, self, byOwner, actor, limits }: Options) {
  const target = await account(person.name, email, !!byOwner || !!self)
  const owner = target.id
  const dir = path.resolve(userDir(owner))
  fs.mkdirSync(dir, { recursive: true })
  const have = new Set((await listItems(owner)).map((item) => item.id))

  const folderIds = new Set(person.folders.map((row) => row.id))
  const parents = new Map(person.folders.map((row) => [row.id, row.parent && row.parent !== row.id ? row.parent : null]))
  const safeParent = (id: string) => {
    const first = parents.get(id)
    if (!first || !parents.has(first)) return "root"
    const seen = new Set([id])
    for (let p: string | null | undefined = first; p && parents.has(p); p = parents.get(p)) {
      if (p === id) {
        parents.set(id, null)
        return "root"
      }
      // Leads into a cycle further up, which is broken at one of its own folders.
      if (seen.has(p)) break
      seen.add(p)
    }
    return first
  }
  await applyChanges(
    owner,
    person.folders
      .filter((row) => !have.has(row.id))
      .map((row) => ({
        id: row.id,
        name: row.name.trim().slice(0, 255) || "Folder",
        parent: safeParent(row.id),
        type: "folder",
        size: 0,
        time: row.time,
      })),
  )

  const rules = policy()
  let added = 0
  let taken = 0
  const held = { rule: 0, big: 0, full: 0, disk: 0 }
  for (const file of person.files) {
    step?.()
    if (have.has(file.id)) continue
    const bytes = typeof file.source === "string" ? fs.statSync(file.source).size : Buffer.byteLength(file.source.text)
    if (self && blocked(file.name, rules)) {
      held.rule++
      continue
    }
    if (self && rules.limit && bytes > rules.limit * 1048576) {
      held.big++
      continue
    }
    // The database shares this disk and must not run out of space.
    if (await diskFull(bytes)) {
      held.disk++
      continue
    }
    let fits = true
    // One at a time with other changes to this library, so a cleanup cannot remove data in between.
    await withUser(owner, () => exclusive(async () => {
      if (limits?.bytes || limits?.files) {
        fits = !overLimit(limits, await usage(), bytes)
        if (!fits) return
      }
      const { blob, size } = await store(file.source, dir)
      let share: string | undefined
      while (file.shared && (!share || (await nameTaken(share)))) share = generateSlug("random", "")
      const item: Item = {
        id: file.id,
        name: file.name.slice(-255),
        parent: file.folder && folderIds.has(file.folder) ? file.folder : "root",
        type: safeType(file.type ?? typeOf(file.name)),
        size,
        time: file.time,
        blob,
        ...(file.star ? { star: true } : {}),
        ...(file.tags?.length ? { tags: [...new Set(file.tags.map((tag) => tag.trim().slice(0, 40)).filter(Boolean))] } : {}),
        ...(share
          ? {
              share,
              legacyPublic: true,
              ...(file.maxViews ? { maxViews: file.maxViews, views: file.views ?? 0 } : {}),
              ...(file.expires ? { shareExpiresAt: file.expires } : {}),
            }
          : {}),
      }
      await applyChanges(owner, [item])
    }))
    if (!fits) {
      held.full++
      continue
    }
    if (file.shared && !self)
      for (const name of new Set(file.addresses)) {
        // Never in front of a link that already works on Host.
        if (!name.includes("/") && (await itemByShare(name.replace(/\.[a-z0-9]{1,12}$/i, "")))) {
          taken++
          continue
        }
        const saved = await database()
          .insert(legacyFiles)
          .values({ name, owner, item: file.id, direct: !!file.direct })
          .onConflictDoNothing()
          .returning({ name: legacyFiles.name })
        if (!saved.length) taken++
      }
    if (++added % 100 === 0) log(`  ${added} of ${person.files.length} files copied`)
  }

  let shortened = 0
  let refused = 0
  let used = 0
  let space = self && person.links.length
    ? MAX_LINKS - (await database().select({ total: count() }).from(links).where(eq(links.owner, owner)))[0].total
    : Infinity
  // A member's link must not answer for the whole site. Other codes with dots only come in with an administrator's import.
  const trusted = target.role === "owner" || target.role === "admin"
  for (const link of person.links) {
    if (space <= 0) {
      refused++
      continue
    }
    const destination = webAddress(link.destination)
    const validCode = !!link.code && link.code.length <= 200 && !/[/?#\s]/.test(link.code) &&
      (trusted || !(self ? link.code.includes(".") : siteFile(link.code)))
    if (!destination || !validCode) {
      refused++
      continue
    }
    if (self ? await nameTaken(link.code) : await itemByShare(link.code)) {
      used++
      continue
    }
    const saved = await database()
      .insert(links)
      .values({
        code: link.code,
        owner,
        destination,
        clicks: link.clicks ?? 0,
        maxClicks: link.maxClicks ?? null,
        expiresAt: link.expires ? new Date(link.expires) : null,
        ...(link.time ? { createdAt: new Date(link.time) } : {}),
      })
      .onConflictDoNothing()
      .returning({ code: links.code })
    if (saved.length) {
      shortened++
      space--
    } else used++
  }

  if (target.created && (person.storageMiB || person.fileLimit))
    await database()
      .update(user)
      .set({ storageLimit: person.storageMiB || null, fileLimit: person.fileLimit || null })
      .where(eq(user.id, owner))

  log(`  Added ${added} files, ${person.folders.length} folders and ${shortened} short links`)
  if (taken) log(`  ${taken} old addresses already belong to another file and were left out`)
  if (used) log(`  ${used} short links were left out because their ending is already used`)
  if (held.rule) log(`  ${held.rule} files have a type that is not allowed here and were left out`)
  if (held.big) log(`  ${held.big} files are over the size limit and were left out`)
  if (held.full) log(`  ${held.full} files did not fit in the storage limit and were left out`)
  if (held.disk) log(`  ${held.disk} files were left out because this server is full. Make room and run the import again`)
  if (refused) log(`  ${refused} short links could not be used and were left out`)
  return {
    link: target.created ? await createLink({ createdBy: actor ?? owner, userId: owner, days: 7 }) : undefined,
  }
}
