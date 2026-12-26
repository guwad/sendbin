import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { eq } from "drizzle-orm"
import { userDir } from "../../app/space"
import { listItems } from "../../db/items"
import { auth, closePool, database } from "../../db/runtime"
import { user } from "../../db/schema"
import { fakeBucket } from "../bucket-check"
import { backupsSettled, startBackups } from "./jobs"
import { newRecoveryKey, open, readRecoveryKey, seal, sealedSize } from "./seal"

const origin = "http://localhost:3481"
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)])
const collect = async (source: AsyncIterable<Uint8Array>) => {
  const parts = []
  for await (const part of source) parts.push(part)
  return Buffer.concat(parts)
}
async function* once(data: Buffer, size = 70000) {
  for (let i = 0; i < data.length; i += size) yield data.subarray(i, i + size)
}

async function checkSeal() {
  const master = readRecoveryKey(newRecoveryKey())!
  for (const size of [0, 1, 1048575, 1048576, 1048577, 2 * 1048576, 3000001]) {
    const data = randomBytes(size)
    const locked = await collect(seal(master, "a", once(data)))
    assert.equal(locked.length, sealedSize(size))
    assert.ok((await collect(open(master, "a", once(locked)))).equals(data))
    await assert.rejects(collect(open(master, "b", once(locked))), "Objects cannot be swapped")
    await assert.rejects(collect(open(readRecoveryKey(newRecoveryKey())!, "a", once(locked))))
    const changed = Buffer.from(locked)
    changed[changed.length - 1] ^= 1
    await assert.rejects(collect(open(master, "a", once(changed))))
    if (size > 1048576)
      await assert.rejects(collect(open(master, "a", once(locked.subarray(0, 22 + 1048576 + 16)))), "Cut off pieces are noticed")
  }
}

type Setup = { base: string; cookie: string; tmp: string; cwd: string; email: string; password: string }
export async function checkBackups({ base, cookie, tmp, cwd, email, password }: Setup) {
  await checkSeal()
  const shelf = path.join(tmp, "backup-shelf")
  fs.mkdirSync(shelf)
  process.env.HOST_BACKUP_DIR = shelf
  process.env.HOST_MIGRATIONS = path.join(cwd, "db/migrations")
  const call = async (body?: object, who = cookie) => {
    const r = await fetch(new URL("/api/backups", base), { method: body ? "POST" : "GET", headers: { cookie: who, origin, "x-host-ui": "1" }, body: body && JSON.stringify(body) })
    return { status: r.status, body: await r.json() }
  }
  const add = async (name: string, data: string) => {
    const r = await fetch(base + "?visibility=public&name=" + encodeURIComponent(name), { method: "POST", headers: { cookie, "x-host-ui": "1", "content-type": "text/plain" }, body: data })
    return (await r.json()).id as string
  }
  const backUp = async () => {
    // Backups are named after the second they were made in
    await new Promise((done) => setTimeout(done, 1100))
    await call({ action: "run" })
    await backupsSettled()
    const { body } = await call()
    assert.equal(body.error, undefined)
    return body
  }
  assert.equal((await call(undefined, "")).status, 401)
  assert.equal((await call({ action: "run" })).status, 400)
  const secret = "text that must not be readable " + randomBytes(8).toString("hex")
  await add("odd \u2028 name é.txt", secret)
  const passing = await add("passing.txt", "only in the first backups")

  // Somebody without any files has settings too
  await database().insert(user).values({ id: "quiet", name: "Quiet", email: "quiet@example.org" })
  const quiet = path.join(userDir("quiet"), "theme.json")
  fs.mkdirSync(path.dirname(quiet), { recursive: true })
  fs.writeFileSync(quiet, '{"accent":"#123456","background":"#654321"}')

  const saved = await call({ action: "save", kind: "folder", every: 1, keep: 3 })
  assert.equal(saved.status, 200)
  const key = saved.body.key as string
  assert.match(key, /^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/)
  assert.ok(!("key" in (await call()).body), "The key is only shown when asked for")
  const first = await backUp()
  assert.equal(first.last.missing, 0)
  assert.ok(first.last.files > 1)
  for (const file of files(shelf)) {
    const data = fs.readFileSync(file)
    assert.ok(!data.includes(secret) && !data.includes(email) && !data.includes("passing"))
  }
  // An interrupted backup leaves these. One that may still be written is not touched.
  const beside = files(shelf).find((file) => file.includes(path.sep + "files" + path.sep))!
  for (const age of ["old", "new"]) fs.writeFileSync(beside + "." + age + ".part", "x")
  fs.utimesSync(beside + ".old.part", new Date(0), new Date(0))
  assert.equal((await backUp()).last.added, 0, "Nothing is sent twice")
  assert.ok(!fs.existsSync(beside + ".old.part") && fs.existsSync(beside + ".new.part"))
  fs.rmSync(beside + ".new.part")
  const stored = () => files(shelf).filter((file) => file.includes(path.sep + "files" + path.sep)).length
  const count = stored()
  const patch = (action: string) =>
    fetch(base, { method: "PATCH", headers: { cookie, "x-host-ui": "1" }, body: JSON.stringify({ action, ids: [passing] }) })
  await patch("trash")
  await patch("purge")
  await backUp()
  assert.equal(stored(), count, "Older backups still need it")
  await backUp()
  const last = await backUp()
  assert.equal(last.times.length, 3)
  assert.equal(stored(), count - 1, "Unused data is cleaned up")

  // A network drive that fails for a moment must not make a good backup look unfinished, because those are removed
  const snapshotFolders = () => files(shelf).filter((file) => path.basename(file) === "index").map((file) => path.basename(path.dirname(file))).sort()
  const readdir = fs.promises.readdir
  let failing: { name: string; code: string } | undefined
  fs.promises.readdir = (async (at: string, how: any) => {
    if (path.basename(String(at)) === failing?.name) {
      const { code } = failing
      failing = undefined
      throw Object.assign(Error("i/o error"), { code })
    }
    return readdir(at, how)
  }) as unknown as typeof readdir
  const log = console.error
  console.error = () => {}
  try {
    // Some drives say that a folder is not there while they are away
    for (const [name, code] of [["", "EIO"], ["", "ENOENT"], ["snapshots", "ENOENT"]]) {
      const before = snapshotFolders()
      failing = { name: name || before.at(-1)!, code }
      await new Promise((done) => setTimeout(done, 1100))
      await call({ action: "run" })
      await backupsSettled()
      assert.equal(failing, undefined)
      assert.deepEqual(snapshotFolders().filter((stamp) => before.includes(stamp)), before, "Backups are kept when a folder could not be read")
      assert.match((await call()).body.error, /tried again/)
    }
    await new Promise((done) => setTimeout(done, 1100))
    await call({ action: "run" })
    await backupsSettled()
    assert.equal((await call()).body.error, undefined)
    // With a full disk the outcome cannot be saved either, and the server keeps running
    const blockedBy = path.join(tmp, ".private-library", "backup.json.tmp")
    fs.mkdirSync(blockedBy)
    failing = { name: "files", code: "EIO" }
    await call({ action: "run" })
    await backupsSettled()
    const unsaved = (await call()).body
    assert.equal(unsaved.running, null)
    assert.match(unsaved.error, /tried again/, "The failure is shown, and the next try waits")
    fs.rmdirSync(blockedBy)
    await backUp()
    // Settings that cannot be read do not stop the server when the next backup is looked for
    const file = path.join(tmp, ".private-library", "backup.json")
    const kept = fs.readFileSync(file)
    const { setTimeout: later, setInterval: often } = globalThis
    const due: (() => void)[] = []
    globalThis.setTimeout = globalThis.setInterval = ((work: () => void) => (due.push(work), { unref() {} })) as any
    try {
      startBackups()
    } finally {
      Object.assign(globalThis, { setTimeout: later, setInterval: often })
    }
    fs.writeFileSync(file, "")
    try {
      for (const work of due) assert.doesNotThrow(work)
    } finally {
      fs.writeFileSync(file, kept)
    }
    // The database restarts halfway. Any stray exception ends this process.
    const { dumpTables } = await import("./tables")
    const dump = dumpTables()
    await dump.next()
    await database().execute("select pg_terminate_backend(pid) from pg_stat_activity where pid <> pg_backend_pid() and state like 'idle in transaction%'")
    await new Promise((done) => setTimeout(done, 200))
    await assert.rejects(async () => { for await (const _ of dump); })
    // The same while a change is being saved
    await assert.rejects(database().transaction(async (tx) => {
      await tx.execute("select 1")
      await database().execute("select pg_terminate_backend(pid) from pg_stat_activity where pid <> pg_backend_pid() and state like 'idle in transaction%'")
      await new Promise((done) => setTimeout(done, 200))
      await tx.execute("select 1")
    }))
  } finally {
    fs.promises.readdir = readdir
    console.error = log
  }
  await backUp()

  // The same install also backs up to a bucket, with the same key
  const fake = await fakeBucket()
  assert.equal((await call({ action: "save", kind: "bucket", bucket: fake.settings, every: 7, keep: 3 })).status, 200)
  assert.ok(!JSON.stringify((await call()).body).includes(fake.settings.secretAccessKey + '"'))
  await backUp()

  const [owner] = await database().select().from(user).where(eq(user.role, "owner"))
  const items = await listItems(owner.id)
  const blobs = (root: string) => fs.readdirSync(path.join(root, userDir(owner.id))).filter((name) => /^[a-f0-9]{64}$/.test(name)).sort()
  const original = blobs(tmp).filter((blob) => items.some((item) => item.blob === blob))

  // A new server with its own secret and an empty database
  const before = { url: process.env.HOST_DATABASE_URL!, secret: process.env.BETTER_AUTH_SECRET! }
  const { Client } = await import("pg")
  const client = new Client({ connectionString: before.url })
  await client.connect()
  const { changeRestore, restoreProgress } = await import("./jobs")
  const { POST: restoreRoute } = await import("../../app/api/restore/route")
  try {
    for (const [name, place] of [["folder", { kind: "folder" }], ["bucket", { kind: "bucket", bucket: fake.settings }]] as const) {
      await client.query(`create database restored_${name}`)
      await closePool()
      process.env.HOST_DATABASE_URL = before.url.replace(/postgres$/, "restored_" + name)
      process.env.BETTER_AUTH_SECRET = randomBytes(48).toString("hex")
      const root = path.join(tmp, "restored-" + name)
      fs.mkdirSync(path.join(root, ".private-library"), { recursive: true })
      execFileSync(process.execPath, ["--import", "tsx", "db/migrate.ts"], { cwd, env: process.env })
      process.chdir(root)
      const refused = await restoreRoute(new Request(origin + "/api/restore", {
        method: "POST", headers: { origin, "x-host-ui": "1" }, body: JSON.stringify({ code: "WRONG", key, action: "find" }) }))
      assert.equal(refused.status, 403)
      const nothing = () => {}
      assert.equal((await changeRestore({ ...place, key: newRecoveryKey(), action: "find" }, nothing)).status, 404)
      assert.equal((await changeRestore({ ...place, key: "short", action: "find" }, nothing)).status, 400)
      const found: any = await changeRestore({ ...place, key: key.toLowerCase().replaceAll("-", " "), action: "find" }, nothing)
      assert.equal(found.body.backups.length, name === "folder" ? 3 : 1)
      let restarted = false
      const run = async () => {
        const started: any = await changeRestore({ ...place, key, action: "start", stamp: found.body.backups[0].stamp }, () => { restarted = true })
        assert.equal(started.status, 200)
        while (restoreProgress(started.body.id)!.phase === "running") await new Promise((done) => setTimeout(done, 50))
        return restoreProgress(started.body.id)!
      }
      if (name === "folder") {
        // One damaged file stops the restore, and it can be repeated once the file is back
        const broken = files(shelf).filter((file) => file.includes(path.sep + "files" + path.sep)).at(-1)!
        const data = fs.readFileSync(broken)
        fs.writeFileSync(broken, Buffer.concat([data.subarray(0, -1), Buffer.from([data.at(-1)! ^ 1])]))
        const failed = await run()
        assert.equal(failed.phase, "failed")
        assert.match(failed.error!, /damaged/)
        assert.ok(!fs.existsSync(path.join(".private-library", "auth-secret")))
        fs.writeFileSync(broken, data)
      }
      assert.deepEqual(await run().then(({ phase, error }) => ({ phase, error })), { phase: "done", error: undefined })
      assert.ok(restarted)
      assert.equal(fs.readFileSync(path.join(".private-library", "auth-secret"), "utf8"), before.secret)
      assert.deepEqual(blobs(root), original)
      assert.match(fs.readFileSync(quiet, "utf8"), /#654321/)
      assert.deepEqual(await listItems(owner.id), items)
      await closePool()
      process.env.BETTER_AUTH_SECRET = before.secret
      const signedIn = await auth()!.api.signInEmail({ body: { email, password }, asResponse: true })
      assert.equal(signedIn.status, 200)
      assert.equal((await changeRestore({ ...place, key, action: "find" }, nothing)).status, 410)
    }

    // A backup from before the newest database update
    await client.query("create database restored_older")
    await closePool()
    process.env.HOST_DATABASE_URL = before.url.replace(/postgres$/, "restored_older")
    execFileSync(process.execPath, ["--import", "tsx", "db/migrate.ts"], { cwd, env: process.env })
    const { loadTables } = await import("./tables")
    const line = Buffer.from('{"table":"users"}\n{"id":"old","name":"Old","email":"old@example.org","role":"owner","revision":4,"disabled":false,"email_verified":false,"two_factor_enabled":false,"created_at":"2026-01-01T00:00:00+00:00","updated_at":"2026-01-01T00:00:00+00:00"}\n')
    await loadTables(once(line, 7), 9)
    await assert.rejects(database().execute("select 1 from passkeys"))
    execFileSync(process.execPath, ["--import", "tsx", "db/migrate.ts"], { cwd, env: process.env })
    await database().execute("select 1 from passkeys")
    assert.equal((await database().select().from(user))[0].name, "Old")
  } finally {
    await closePool()
    process.env.HOST_DATABASE_URL = before.url
    process.env.BETTER_AUTH_SECRET = before.secret
    process.chdir(tmp)
    await client.end()
    await fake.close()
  }
  console.log("Encrypted backups, cleanup, damage detection and restoring to a new install passed")
}
