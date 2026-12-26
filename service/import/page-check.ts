import { eq } from "drizzle-orm"
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { ZipFile } from "yazl"
import { acceptLink, createLink, findLink } from "../../db/invites"
import { itemByShare, listItems } from "../../db/items"
import { followLink, shorten } from "../../db/links"
import { closePool, database } from "../../db/runtime"
import { links, user } from "../../db/schema"
import { fixtures } from "./check"
import { expireImports } from "./jobs"

const zip = (files: Record<string, string | Buffer>, mode?: number) =>
  new Promise<Buffer>((done, failed) => {
    const archive = new ZipFile()
    for (const [name, text] of Object.entries(files))
      archive.addBuffer(Buffer.isBuffer(text) ? text : Buffer.from(text), name, { mtime: new Date(2024, 0, 2), ...(mode ? { mode } : {}) })
    archive.end()
    const parts: Buffer[] = []
    archive.outputStream.on("data", (part) => parts.push(part as Buffer)).on("end", () => done(Buffer.concat(parts))).on("error", failed)
  })

/** Drives imports the way the dashboard does, as an administrator and as a member. */
export async function checkImportPage({ base, cookie, tmp }: { base: string; cookie: string; tmp: string }) {
  const origin = "http://localhost:3481"
  const [owner] = await database().select().from(user).where(eq(user.role, "owner"))
  const url = await createLink({ createdBy: owner.id, days: 1 })
  const joined = await acceptLink(url.split("/invite/")[1], { name: "Mover", email: "mover@example.org", password: "mover-password" })
  const member = joined.headers!.getSetCookie()[0].split(";")[0]
  const [mover] = await database().select().from(user).where(eq(user.email, "mover@example.org"))

  const call = async (who: string, scope: string, body?: object, extra: object = {}) => {
    const r = await fetch(new URL("/api/import?scope=" + scope, base), {
      method: body ? "POST" : "GET",
      headers: { cookie: who, origin, "x-host-ui": "1", ...extra },
      body: body && JSON.stringify(body),
    })
    return { status: r.status, body: await r.json().catch(() => ({})) }
  }
  const b64 = (value: string) => Buffer.from(value).toString("base64")
  const send = (who: string, id: string, role: string, name: string, data: Buffer) =>
    fetch(new URL("/api/tus", base), {
      method: "POST",
      headers: {
        cookie: who, "Tus-Resumable": "1.0.0", "Upload-Length": String(data.length), "Content-Type": "application/offset+octet-stream",
        "Upload-Metadata": Object.entries({ filename: "x", import: id, role, path: name, modified: "1700000000000" }).map(([k, v]) => k + " " + b64(v)).join(","),
      },
      body: data as any,
    })
  const finish = async (who: string, scope: string) => {
    for (let i = 0; i < 200; i++) {
      const { body } = await call(who, scope)
      if (body.phase === "done" || body.phase === "failed") return body
      await new Promise((r) => setTimeout(r, 50))
    }
    throw Error("Import did not finish")
  }
  /** Sends one file and imports it, or returns why that was refused. */
  const mine = async (service: string, data: Buffer) => {
    const { body } = await call(member, "mine", { action: "begin" })
    const sent = await send(member, body.id, "source", "source", data)
    if (sent.status !== 201) return { refused: await sent.text() }
    const ready = await call(member, "mine", { action: "preview", id: body.id, service })
    if (ready.status !== 200) return { refused: ready.body.message }
    assert.equal((await call(member, "mine", { action: "start", id: body.id })).status, 200)
    const result = await finish(member, "mine")
    assert.equal(result.phase, "done")
    return { lines: result.results[0].lines.join("\n") as string, ready: ready.body }
  }
  const items = () => listItems(mover.id)

  // Who may do what
  assert.equal((await fetch(new URL("/api/import", base))).status, 401)
  assert.equal((await call(member, "everyone")).status, 403)
  assert.equal((await call(member, "everyone", { action: "begin" })).status, 403)
  assert.equal((await call(member, "mine", { action: "begin" }, { origin: "https://evil.example" })).status, 403)
  assert.equal((await call(member, "mine")).body.shelf, undefined)
  const { body: open } = await call(member, "mine", { action: "begin" })
  assert.equal((await send(cookie, open.id, "file", "a.txt", Buffer.from("x"))).status, 413, "Not somebody else's import")
  for (const bad of ["../up.txt", "a/../../up.txt", "/abs.txt", "a\\b.txt", ""])
    assert.equal((await send(member, open.id, "file", bad, Buffer.from("x"))).status, 413, bad)
  assert.equal((await send(member, open.id, "file", "good/one.txt", Buffer.from("one"))).status, 201)
  for (const service of ["zipline", "xbackbone", "chibisafe", "toString", "__proto__"])
    assert.equal((await call(member, "mine", { action: "preview", id: open.id, service })).status, 400, service)
  assert.equal((await call(member, "mine", { action: "preview", id: open.id, service: "folder", from: "server", folder: "x" })).status, 403)
  const folder = await call(member, "mine", { action: "preview", id: open.id, service: "folder" })
  assert.deepEqual([folder.body.phase, folder.body.people[0].files, folder.body.people[0].folders], ["ready", 1, 1])
  await call(member, "mine", { action: "start", id: open.id, targets: ["mover@example.org", owner.email] })
  await finish(member, "mine")
  assert.deepEqual((await items()).map((row) => row.name).sort(), ["good", "one.txt"])
  assert.equal((await items()).find((row) => row.name === "one.txt")!.time, 1700000000000)

  // ZIP files, including Host's own export
  const first = await mine("zip", await zip({ "shot.png": "a", "deep/er/note.txt": "b" }))
  assert.match(first.lines!, /Added 2 files, 2 folders/)
  assert.ok((await items()).every((row) => !row.share && !row.legacyPublic))
  assert.match((await mine("zip", await zip({ "shot.png": "a", "deep/er/note.txt": "b" }))).lines!, /Added 0 files/)
  assert.match((await mine("zip", await zip({ "shot.png": "different" }))).lines!, /Added 1 files/)
  assert.match((await mine("zip", await zip({ "manifest.json": "[]", "Files/kept.txt": "ours" }))).lines!, /Added 1 files, 0 folders/)
  assert.ok(!(await items()).some((row) => row.name === "Files" || row.name === "manifest.json"))
  const evil = await zip({ "xx/evil.txt": "out" })
  for (let at = evil.indexOf("xx/evil"); at >= 0; at = evil.indexOf("xx/evil")) evil.write("..", at)
  assert.match((await mine("zip", evil)).refused!, /unsafe|damaged/)
  assert.ok(!fs.existsSync(path.join(tmp, ".private-library", "imports", "evil.txt")))
  assert.match((await mine("zip", await zip({ "link.txt": "/etc/passwd" }, 0o120777))).lines!, /Added 0 files/)
  assert.match((await mine("zip", Buffer.from("not a zip"))).refused!, /not a ZIP/)
  const twice = await zip({ "same-1.txt": "a", "same-2.txt": "b" })
  for (let at = twice.indexOf("same-2"); at >= 0; at = twice.indexOf("same-2")) twice.write("same-1", at)
  assert.equal((await mine("zip", twice)).refused, "That file could not be read.", "No paths on the server")
  // The database goes away while the file is read
  {
    const { body: broken } = await call(member, "mine", { action: "begin" })
    await send(member, broken.id, "source", "source", await zip({ "a.txt": "a" }))
    const { statfs } = fs.promises
    const databaseUrl = process.env.HOST_DATABASE_URL!
    fs.promises.statfs = (async (...given: Parameters<typeof statfs>) => {
      fs.promises.statfs = statfs
      await closePool()
      process.env.HOST_DATABASE_URL = "postgres://nobody:x@127.0.0.1:1/none"
      return statfs(...given)
    }) as typeof statfs
    try {
      const answer = await call(member, "mine", { action: "preview", id: broken.id, service: "zip" })
      assert.equal(answer.body.message, "That file could not be read.")
    } finally {
      fs.promises.statfs = statfs
      await closePool()
      process.env.HOST_DATABASE_URL = databaseUrl
    }
  }
  const count = (await items()).length

  // Rules and limits
  await database().update(user).set({ storageLimit: 1 }).where(eq(user.id, mover.id))
  assert.match((await mine("zip", await zip({ "bomb.txt": "0".repeat(5 * 1048576) }))).refused!, /larger than the space/)
  assert.equal((await mine("zip", Buffer.alloc(2 * 1048576))).refused, "storage-limit")
  await database().update(user).set({ storageLimit: null, fileLimit: (await items()).filter((row) => row.type !== "folder").length + 1 }).where(eq(user.id, mover.id))
  assert.match((await mine("zip", await zip({ "x.txt": "1", "y.txt": "2" }))).refused!, /more files/)
  await database().update(user).set({ fileLimit: null }).where(eq(user.id, mover.id))
  const rules = path.join(tmp, ".private-library", "rules.json")
  const before = fs.existsSync(rules) ? fs.readFileSync(rules) : null
  fs.writeFileSync(rules, JSON.stringify({ limit: 1, blocked: ["exe"], chunk: 5 }))
  const ruled = await mine("zip", await zip({ "tool.exe": "MZ", "big.txt": "0".repeat(1048577), "ok.txt": "ok" }))
  assert.match(ruled.lines!, /Added 1 files/)
  assert.match(ruled.lines!, /1 files have a type that is not allowed/)
  assert.match(ruled.lines!, /1 files are over the size limit/)
  // An import ZIP larger than one file's limit still uploads while each file inside fits
  const bundle = await zip({ "a.bin": randomBytes(650 * 1024), "b.bin": randomBytes(650 * 1024) })
  assert.ok(bundle.length > 1048576)
  assert.match((await mine("zip", bundle)).lines!, /Added 2 files/)
  for (const more of ["", ",import"]) assert.equal((await fetch(new URL("/api/tus", base), {
    method: "POST",
    headers: { cookie: member, "Tus-Resumable": "1.0.0", "Upload-Length": "1048577", "Upload-Metadata": "filename " + b64("over.bin") + more },
  })).status, 413, "Normal tus uploads still honor the single-file size limit")
  if (before) fs.writeFileSync(rules, before)
  else fs.rmSync(rules)
  assert.equal((await items()).length, count + 3)

  // Copying stops before the disk is full, because the database needs room too
  const { body: tight } = await call(member, "mine", { action: "begin" })
  await send(member, tight.id, "source", "source", await zip({ "heavy.txt": "heavy" }))
  assert.equal((await call(member, "mine", { action: "preview", id: tight.id, service: "zip" })).status, 200)
  const statfs = fs.promises.statfs
  fs.promises.statfs = (async (at: string) => ({ ...(await statfs(at)), bavail: 1000, bsize: 1024 })) as unknown as typeof statfs
  try {
    await call(member, "mine", { action: "start", id: tight.id })
    const { results } = await finish(member, "mine")
    assert.match(results[0].lines.join(" "), /Added 0 files[^]*1 files were left out because this server is full/)
  } finally {
    fs.promises.statfs = statfs
  }
  assert.equal((await items()).length, count + 3)

  // Imported links never take over one that already works
  const listed = await (await fetch(base + "?format=name&name=taken.txt&visibility=public&slug=taken-share", {
    method: "POST", headers: { cookie, "x-host-ui": "1", "content-type": "text/plain" }, body: "real" })).json()
  assert.equal(await shorten({ owner: owner.id, destination: "https://example.org/real", code: "taken-link" }), "taken-link")
  const csv = await mine("links", Buffer.from("code,url\ntaken-share,https://evil.example/\ntaken-link,https://evil.example/\nmine-only,https://example.org/ok\nrobots.txt,https://evil.example/\nfavicon.ico,https://evil.example/\nx,https://example.org/short\nstraße,https://example.org/street\n"))
  assert.match(csv.lines!, /2 short links were left out because/)
  assert.match(csv.lines!, /2 short links could not be used/)
  assert.equal(await followLink("taken-share"), undefined)
  assert.equal(await followLink("taken-link"), "https://example.org/real")
  assert.equal(await followLink("mine-only"), "https://example.org/ok")
  assert.equal(await followLink("robots.txt"), undefined)
  assert.equal(await followLink("x"), "https://example.org/short")
  assert.equal(await followLink("straße"), "https://example.org/street")
  // Only an administrator's link answers at an address that stands for the whole site
  await database().insert(links).values([
    { code: "robots.txt", owner: mover.id, destination: "https://evil.example/robots" },
    { code: "ads.txt", owner: owner.id, destination: "https://example.org/admin" },
  ])
  const { GET: topRoute } = await import("../../app/[first]/route")
  assert.equal((await topRoute(new Request(origin + "/robots.txt"), { params: Promise.resolve({ first: "robots.txt" }) })).status, 404)
  const adminDot = await topRoute(new Request(origin + "/ads.txt"), { params: Promise.resolve({ first: "ads.txt" }) })
  assert.deepEqual([adminDot.status, adminDot.headers.get("location")], [302, "https://example.org/admin"])
  await database().delete(links).where(eq(links.code, "ads.txt"))
  // Links that members got from an administrator's import keep their dots
  const { importPerson } = await import("./core")
  const old = (code: string) => ({ code, destination: "https://example.org/old" })
  const lines: string[] = []
  await importPerson({ name: "Mover", folders: [], files: [], notes: [], links: [old("notes.v2"), old("sitemap.xml")] }, "mover@example.org", { log: (line) => lines.push(line) })
  assert.match(lines.join(), /1 short links could not be used/)
  assert.equal(await followLink("notes.v2"), "https://example.org/old")
  assert.equal(await followLink("sitemap.xml"), undefined)
  await importPerson({ name: "Owner", folders: [], files: [], notes: [], links: [old("owner.v2")] }, owner.email, { log: () => {}, self: true })
  assert.equal(await followLink("owner.v2"), "https://example.org/old", "Administrators can still import codes with dots for themselves")

  // An administrator moving everybody
  const root = fixtures(path.join(tmp, "page-fixtures"))
  const { body: big } = await call(cookie, "everyone", { action: "begin" })
  assert.equal((await send(cookie, big.id, "source", "export.json", fs.readFileSync(path.join(root, "zipline/export.json")))).status, 201)
  for (const name of fs.readdirSync(path.join(root, "zipline/uploads")))
    assert.equal((await send(cookie, big.id, "file", name, fs.readFileSync(path.join(root, "zipline/uploads", name)))).status, 201)
  const preview = await call(cookie, "everyone", { action: "preview", id: big.id, service: "zipline" })
  assert.deepEqual(preview.body.people.map((row: any) => [row.name, row.files, row.links]), [["Zed", 4, 3], ["Yan", 1, 0]])
  assert.equal((await call(cookie, "everyone", { action: "start", id: big.id, targets: ["", ""] })).status, 400)
  assert.equal((await call(cookie, "everyone", { action: "start", id: big.id, targets: ["nope", ""] })).status, 400)
  assert.equal((await call(cookie, "everyone", { action: "start", id: big.id, targets: ["newzed@example.org", ""] })).status, 200)
  const moved = await finish(cookie, "everyone")
  assert.equal(moved.results.length, 1)
  assert.match(moved.results[0].link, /\/invite\//)
  assert.equal((await itemByShare("taken-share"))?.item.id, listed.id)
  // The folder goes right after the result is shown
  for (let i = 0; i < 50 && fs.readdirSync(path.join(tmp, ".private-library", "imports")).length; i++) await new Promise((done) => setTimeout(done, 100))
  assert.deepEqual(fs.readdirSync(path.join(tmp, ".private-library", "imports")), [])
  await call(cookie, "everyone", { action: "cancel" })

  // Setup links from an import end when the administrator who ran it loses access
  const adminInvite = await createLink({ createdBy: owner.id, role: "admin", days: 1 })
  const adminJoined = await acceptLink(adminInvite.split("/invite/")[1], { name: "ImpAdmin", email: "impadmin@example.org", password: "impadmin-password" })
  const impAdminCookie = adminJoined.headers!.getSetCookie()[0].split(";")[0]
  const [impAdmin] = await database().select().from(user).where(eq(user.email, "impadmin@example.org"))
  const { body: adminJob } = await call(impAdminCookie, "everyone", { action: "begin" })
  assert.equal((await send(impAdminCookie, adminJob.id, "source", "export.json", fs.readFileSync(path.join(root, "zipline/export.json")))).status, 201)
  for (const name of fs.readdirSync(path.join(root, "zipline/uploads")))
    assert.equal((await send(impAdminCookie, adminJob.id, "file", name, fs.readFileSync(path.join(root, "zipline/uploads", name)))).status, 201)
  assert.equal((await call(impAdminCookie, "everyone", { action: "preview", id: adminJob.id, service: "zipline" })).status, 200)
  assert.equal((await call(impAdminCookie, "everyone", { action: "start", id: adminJob.id, targets: ["", "impyan@example.org"] })).status, 200)
  const adminMoved = await finish(impAdminCookie, "everyone")
  const setupToken = adminMoved.results[0].link.split("/invite/")[1]
  assert.ok(await findLink(setupToken))
  const { POST: manageUsers } = await import("../../app/api/users/route")
  assert.equal((await manageUsers(new Request(origin + "/api/users", {
    method: "POST",
    headers: { cookie, origin, "x-host-ui": "1", "content-type": "application/json" },
    body: JSON.stringify({ action: "role", id: impAdmin.id, value: "user" }),
  }))).status, 204)
  assert.equal(await findLink(setupToken), null, "Demoting the importing admin revokes their setup links")
  assert.equal((await acceptLink(setupToken, { password: "new-password-123" })).status, 410)
  for (const email of ["impadmin@example.org", "impyan@example.org"]) {
    const [row] = await database().select().from(user).where(eq(user.email, email))
    assert.equal((await fetch(new URL("/api/users/" + row.id, base), { method: "DELETE", headers: { cookie, origin, "x-host-ui": "1" } })).status, 204)
  }

  // Nobody came back
  const { body: idle } = await call(member, "mine", { action: "begin" })
  await send(member, idle.id, "file", "left.txt", Buffer.from("x"))
  expireImports(Date.now() + 2 * 86400000)
  assert.equal((await call(member, "mine")).body.phase, "idle")
  assert.deepEqual(fs.readdirSync(path.join(tmp, ".private-library", "imports")), [])

  for (const email of ["mover@example.org", "newzed@example.org"]) {
    const [row] = await database().select().from(user).where(eq(user.email, email))
    assert.equal((await fetch(new URL("/api/users/" + row.id, base), { method: "DELETE", headers: { cookie, origin, "x-host-ui": "1" } })).status, 204)
  }
  console.log("Dashboard imports, ZIP safety, member limits and link protection passed")
}
