import { eq } from "drizzle-orm"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { exclusive, usage, type Limits } from "../../app/api/library/storage"
import { instanceDir, moveFile, withUser } from "../../app/space"
import { limitsFor } from "../../db/limits"
import { record } from "../../db/events"
import { database } from "../../db/runtime"
import { user } from "../../db/schema"
import { importPerson, type Person } from "./core"
import { needs, readSource, type Service } from "./sources"
import { safeParts, unzip } from "./unzip"

/** Administrators can import for everybody. Anyone can import into their own library. */
export type Scope = "everyone" | "mine"
type Job = {
  id: string
  owner: string
  scope: Scope
  phase: "collecting" | "reading" | "ready" | "running" | "done" | "failed"
  service?: Service
  people?: Person[]
  files: number
  bytes: number
  pending: Map<string, number>
  done: number
  total: number
  current?: string
  error?: string
  results: { name: string; email: string; lines: string[]; link?: string }[]
  touched: number
}
const jobs = new Map<string, Job>()
const key = (owner: string, scope: Scope) => owner + ":" + scope

const staging = (job?: Job) => path.join(instanceDir(), "imports", job?.id ?? "")
/** Files that are already on the server can be dropped here instead of uploading them. */
const shelf = process.env.HOST_IMPORT_DIR || "/import"
/** Services whose export belongs to one person. The others contain everybody's data. */
const personal: Service[] = ["zip", "folder", "links"]

const isEmail = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 254 && /^[^@\s]+@[^@\s]+$/.test(value)

/** Leftovers from imports that a restart interrupted. */
export function clearStaging(job?: Job) {
  fs.rmSync(staging(job), { recursive: true, force: true })
}

/** Clears imports nobody came back to within a day. */
export function expireImports(now = Date.now()) {
  for (const [slot, job] of jobs)
    if (["collecting", "ready"].includes(job.phase) && job.touched < now - 86400000) {
      clearStaging(job)
      jobs.delete(slot)
    }
}

function onShelf() {
  const files: string[] = []
  const folders: string[] = []
  const walk = (relative: string, depth: number) => {
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(path.join(shelf, relative), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length + folders.length >= 300) return
      const child = relative ? relative + "/" + entry.name : entry.name
      if (entry.isDirectory()) {
        folders.push(child)
        if (depth < 3) walk(child, depth + 1)
      } else if (entry.isFile() && /\.(json|db|sqlite3?|sql|csv|zip)$/i.test(entry.name)) files.push(child)
    }
  }
  walk("", 0)
  return { files, folders }
}

export function describe(owner: string, scope: Scope) {
  const job = jobs.get(key(owner, scope))
  const extra = scope === "everyone" && (!job || job.phase === "collecting") ? { shelf: onShelf() } : {}
  if (!job) return { phase: "idle", ...extra }
  const { people, owner: _owner, touched: _touched, pending: _pending, ...rest } = job
  return {
    ...rest,
    ...extra,
    people: people?.map((person) => ({
      name: person.name,
      email: person.email ?? "",
      files: person.files.length,
      folders: person.folders.length,
      links: person.links.length,
      notes: person.notes.slice(0, 50),
      more: Math.max(0, person.notes.length - 50),
    })),
  }
}

/** Space this person still has, counting what they already sent for an import. */
async function room(job: Job) {
  // However much somebody may store, the server itself has to keep some room.
  const disk = await fs.promises.statfs(instanceDir())
  const free = Math.max(0, disk.bavail * disk.bsize - 1073741824)
  if (job.scope === "everyone") return { bytes: free, files: Infinity }
  const limits = await limitsFor(job.owner)
  const used = await withUser(job.owner, () => usage())
  return {
    bytes: limits.bytes ? Math.min(free, limits.bytes - used.bytes) : free,
    files: limits.files ? limits.files - used.files : Infinity,
  }
}

const collecting = (owner: string, id: unknown) =>
  [...jobs.values()].find((job) => job.owner === owner && job.id === id && job.phase === "collecting")

/** Checks one part of an import before it is sent. Returns why it cannot be, or nothing. */
export async function refusal(owner: string, meta: Record<string, string | null>, size?: number, uploadId?: string) {
  return withUser(owner, () => exclusive(async () => {
    const job = collecting(owner, meta.import)
    if (!job || !safeParts(meta.path ?? "")) return "import-closed"
    if (size === undefined) return "size-required"
    const left = await room(job)
    let pendingBytes = 0
    for (const [id, bytes] of job.pending) if (id !== uploadId) pendingBytes += bytes
    const pendingFiles = job.pending.size - (uploadId && job.pending.has(uploadId) ? 1 : 0)
    if (job.bytes + pendingBytes + size > left.bytes) return "storage-limit"
    // A ZIP or list is one upload, so its contents are counted when it is read.
    if (job.files + pendingFiles + 1 > Math.max(1, left.files)) return "file-limit"
    job.touched = Date.now()
    if (uploadId) job.pending.set(uploadId, size)
    else {
      job.bytes += size
      job.files++
    }
  }))
}

/** Releases a reserved import upload when it is canceled or fails before finishing. */
export function unreserve(owner: string, uploadId: string) {
  for (const job of jobs.values())
    if (job.owner === owner) job.pending.delete(uploadId)
}

export async function receive(file: string, owner: string, meta: Record<string, string | null>, uploadId?: string) {
  const job = collecting(owner, meta.import)
  const parts = safeParts(meta.path ?? "")
  if (!job || !parts) throw Error("Import is no longer open")
  const target = meta.role === "source" ? path.join(staging(job), "source") : path.join(staging(job), "files", ...parts)
  await fs.promises.mkdir(path.dirname(target), { recursive: true })
  await moveFile(file, target)
  const modified = Number(meta.modified) / 1000
  if (modified > 0) await fs.promises.utimes(target, modified, modified)
  if (uploadId && job.pending.delete(uploadId)) {
    job.bytes += (await fs.promises.stat(target)).size
    job.files++
  }
}

const fail = (status: number, message: string) => ({ status, body: { message } as object })

export async function act(owner: string, scope: Scope, data: Record<string, any>, byOwner = false) {
  const slot = key(owner, scope)
  let job = jobs.get(slot)
  const busy = job?.phase === "running" || job?.phase === "reading"
  const answer = () => ({ status: 200, body: describe(owner, scope) as object })
  if (data.action === "begin" || data.action === "cancel") {
    if (busy) return fail(409, "An import is already running.")
    if (job) clearStaging(job)
    jobs.delete(slot)
    if (data.action === "begin") {
      job = { id: randomUUID(), owner, scope, phase: "collecting", files: 0, bytes: 0, pending: new Map(), done: 0, total: 0, results: [], touched: Date.now() }
      jobs.set(slot, job)
    }
    return answer()
  }
  if (!job || job.id !== data.id) return fail(409, "This import was closed. Start again.")

  if (data.action === "preview" && job.phase === "collecting") {
    const service = data.service as Service
    const wanted = Object.hasOwn(needs, String(service)) ? needs[service] : undefined
    if (!wanted || (scope === "mine" && !personal.includes(service))) return fail(400, "Choose what to import.")
    let file = path.join(staging(job), "source")
    let folder = path.join(staging(job), "files")
    if (data.from === "server") {
      if (scope === "mine") return fail(403, "Upload the files from this device.")
      const available = onShelf()
      if ((wanted.source && !available.files.includes(data.file)) || (wanted.folder && !available.folders.includes(data.folder)))
        return fail(400, "Choose what to import.")
      file = path.join(shelf, String(data.file))
      folder = path.join(shelf, String(data.folder))
    }
    if (wanted.source && !fs.existsSync(file)) return fail(400, "The file is missing.")
    if (wanted.folder && !fs.existsSync(folder)) return fail(400, "The files are missing.")
    job.phase = "reading"
    try {
      if (service === "zip") {
        folder = path.join(staging(job), "unpacked")
        await unzip(file, folder, await room(job))
      }
      job.people = readSource(service, file, folder)
      job.service = service
      job.phase = "ready"
      return answer()
    } catch (error) {
      clearStaging(job)
      jobs.delete(slot)
      // Errors with a code or a cause are not our own and can contain paths on the server or database queries.
      const foreign = error instanceof SyntaxError || !!(error as NodeJS.ErrnoException).code || !!(error as Error).cause
      return fail(400, foreign ? "That file could not be read." : (error as Error).message)
    }
  }

  if (data.action === "start" && job.phase === "ready") {
    let chosen: { person: Person; email: string }[]
    if (scope === "mine") {
      const [me] = await database().select({ email: user.email }).from(user).where(eq(user.id, owner))
      chosen = [{ person: job.people![0], email: me.email }]
    } else {
      const targets = Array.isArray(data.targets) ? data.targets : []
      chosen = job.people!.flatMap((person, index) => {
        const email = typeof targets[index] === "string" ? targets[index].trim() : ""
        return email ? [{ person, email }] : []
      })
      if (!chosen.length) return fail(400, "Choose an account for at least one person.")
      if (!chosen.every(({ email }) => isEmail(email))) return fail(400, "One of the email addresses is not valid.")
      const [first] = await database().select({ email: user.email }).from(user).where(eq(user.role, "owner"))
      if (!byOwner && chosen.some(({ email }) => email.toLowerCase() === first?.email))
        return fail(403, "Only the owner can import into the owner's library.")
    }
    job.phase = "running"
    job.total = chosen.reduce((sum, { person }) => sum + person.files.length, 0)
    void work(job, chosen, byOwner)
    return answer()
  }
  return fail(400, "That is not possible right now.")
}

async function work(job: Job, chosen: { person: Person; email: string }[], byOwner: boolean) {
  try {
    const limits: Limits | undefined = job.scope === "mine" ? await limitsFor(job.owner) : undefined
    for (const { person, email } of chosen) {
      job.current = person.name
      const lines: string[] = []
      const { link } = await importPerson(person, email, {
        log: (line) => lines.push(line.trim()),
        step: () => job.done++,
        self: job.scope === "mine",
        byOwner,
        actor: job.owner,
        limits,
      })
      job.results.push({ name: person.name, email, lines, link })
    }
    job.phase = "done"
    await record(database(), { user: job.owner, kind: "import", subject: job.scope === "everyone" ? "Everybody" : undefined, count: Math.max(1, job.total) })
  } catch (error) {
    console.error("Import stopped:", error)
    job.phase = "failed"
    job.error = "Something went wrong. What was already imported is kept, and it is safe to run the import again."
  } finally {
    job.people = undefined
    job.current = undefined
    clearStaging(job)
  }
}
