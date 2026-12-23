import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import sharp from "sharp"
import { eq } from "drizzle-orm"
import { userDir } from "../app/space"
import { database } from "../db/runtime"
import { remoteFiles, user } from "../db/schema"
import { moveFiles } from "./offload"

/** A small S3 stand-in. It checks every checksum and lists two keys at a time. */
export async function fakeBucket() {
  const objects = new Map<string, Buffer>()
  const parts = new Map<string, Buffer[]>()
  const control = { down: false, slow: 0, puts: 0, failOnce: false }
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const url = new URL(req.url!, "http://bucket")
    const no = (status: number, code: string) => res.writeHead(status).end(`<Error><Code>${code}</Code></Error>`)
    if (control.down) return req.socket.destroy()
    if (!req.headers.authorization?.includes("Credential=good-key/")) return no(403, "InvalidAccessKeyId")
    if (req.headers["x-amz-content-sha256"] !== createHash("sha256").update(body).digest("hex")) return no(400, "XAmzContentSHA256Mismatch")
    const [, bucket, ...rest] = url.pathname.split("/")
    if (bucket !== "files-bucket") return no(404, "NoSuchBucket")
    const key = decodeURIComponent(rest.join("/"))
    const upload = url.searchParams.get("uploadId")
    if (!key) {
      const prefix = url.searchParams.get("prefix") ?? ""
      const all = [...objects.keys()].filter((name) => name.startsWith(prefix)).sort()
      const from = Number(url.searchParams.get("continuation-token") ?? 0)
      const more = from + 2 < all.length
      return res.end(`<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${from + 2}</NextContinuationToken>` : ""}${
        all.slice(from, from + 2).map((name) => `<Contents><Key>${name}</Key><Size>${objects.get(name)!.length}</Size></Contents>`).join("")}</ListBucketResult>`)
    }
    if (req.method === "POST" && url.searchParams.has("uploads")) {
      const id = "id+" + parts.size + "/="
      parts.set(id, [])
      return res.end(`<R><UploadId>${id}</UploadId></R>`)
    }
    if (req.method === "POST" && upload) {
      objects.set(key, Buffer.concat(parts.get(upload)!))
      parts.delete(upload)
      return res.end("<CompleteMultipartUploadResult/>")
    }
    if (req.method === "PUT") {
      control.puts++
      if (control.failOnce) {
        control.failOnce = false
        return no(503, "SlowDown")
      }
      if (control.slow) await new Promise((done) => setTimeout(done, control.slow))
      if (upload) parts.get(upload)![Number(url.searchParams.get("partNumber")) - 1] = body
      else objects.set(key, body)
      return res.setHeader("etag", '"tag"').end()
    }
    if (req.method === "DELETE") {
      objects.delete(key)
      return res.writeHead(204).end()
    }
    const found = objects.get(key)
    if (!found) return no(404, "NoSuchKey")
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d+)$/)
    const part = range ? found.subarray(Number(range[1]), Number(range[2]) + 1) : found
    res.writeHead(range ? 206 : 200, { "content-length": part.length })
    res.end(req.method === "HEAD" ? undefined : part)
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const { port } = server.address() as { port: number }
  return {
    objects, control,
    settings: { endpoint: `http://127.0.0.1:${port}`, region: "auto", bucket: "files-bucket", accessKeyId: "good-key", secretAccessKey: "secret" },
    close: () => new Promise((done) => { server.close(done); server.closeAllConnections() }),
  }
}

const origin = "http://localhost:3481"
export async function checkBuckets({ base, cookie, tmp }: { base: string; cookie: string; tmp: string }) {
  const fake = await fakeBucket()
  const headers = { cookie, "x-host-ui": "1", "content-type": "application/octet-stream" }
  const [owner] = await database().select().from(user).where(eq(user.role, "owner"))
  const dir = path.join(tmp, userDir(owner.id))
  const blobs = () => fs.readdirSync(dir).filter((name) => /^[a-f0-9]{64}$/.test(name))
  const url = new URL("/api/storage", base)
  const call = async (body?: object, who = cookie) => {
    const r = await fetch(url, { method: body ? "POST" : "GET", headers: { cookie: who, origin, "x-host-ui": "1" }, body: body && JSON.stringify(body) })
    return { status: r.status, body: await r.json() }
  }
  const add = async (name: string, data: Buffer, type = "application/octet-stream", more = "") => {
    const r = await fetch(base + "?name=" + name + more, { method: "POST", headers: { ...headers, "content-type": type }, body: new Uint8Array(data) })
    assert.equal(r.status, 200)
    return (await r.json()) as { id: string; share?: string }
  }
  const load = async (id: string, range?: string) => {
    const r = await fetch(base + "?id=" + id, { headers: { cookie, ...(range ? { range } : {}) } })
    return { status: r.status, data: Buffer.from(await r.arrayBuffer()) }
  }
  const patch = (action: string, ids: string[], value?: unknown) =>
    fetch(base, { method: "PATCH", headers, body: JSON.stringify({ action, ids, value }) })
  const everywhere = () => [...fake.objects.keys()].map((key) => key.split("/").pop()!)
  const bucketFiles = () => [...fake.objects.keys()].filter((key) => key.includes(path.basename(dir))).map((key) => key.split("/").pop()!).sort()

  const { createLink, acceptLink } = await import("../db/invites")
  const invite = await createLink({ createdBy: owner.id, role: "admin", days: 1 })
  const accepted = await acceptLink(invite.split("/").pop()!, { name: "Second", email: "bucket-admin@example.org", password: "second-password" })
  const admin = accepted.headers!.getSetCookie()[0].split(";")[0]
  try {
    assert.equal((await call(undefined, "")).status, 401)
    assert.equal((await call(undefined, admin)).status, 403)
    assert.equal((await call({ action: "connect", bucket: fake.settings }, admin)).status, 403)
    assert.equal((await call({ action: "connect", bucket: { ...fake.settings, accessKeyId: "bad" } })).body.message, "The access key is not right.")
    assert.equal((await call({ action: "connect", bucket: { ...fake.settings, bucket: "nope" } })).body.message, "There is no bucket with that name.")
    assert.equal((await call({ action: "connect", bucket: { ...fake.settings, bucket: "../x" } })).status, 400)
    assert.equal((await call()).body.target, "disk")

    const big = randomBytes(40 * 1048576 + 7)
    const picture = await sharp({ create: { width: 900, height: 500, channels: 3, background: "#268" } }).png().toBuffer()
    const large = await add("large.bin", big)
    const image = await add("picture.png", picture, "image/png", "&visibility=public")
    const before = blobs()
    fake.control.failOnce = true
    const connected = await call({ action: "connect", bucket: fake.settings })
    assert.equal(connected.status, 200)
    assert.ok(!JSON.stringify(connected.body).includes("secret\""), "The secret stays on the server")
    await moveFiles()
    let state = (await call()).body
    assert.deepEqual([state.moved.files, state.error, state.busy], [state.total.files, "", false])
    assert.deepEqual(bucketFiles(), before.sort())
    assert.deepEqual(blobs(), [])

    assert.ok((await load(large.id)).data.equals(big))
    assert.deepEqual((await load(large.id, "bytes=20000000-20000099")).data, big.subarray(20000000, 20000100))
    assert.deepEqual((await load(large.id, "bytes=-9")).data, big.subarray(-9))
    const link = await fetch(new URL("/public/" + image.share, base))
    assert.deepEqual(Buffer.from(await link.arrayBuffer()), picture)
    // A lost preview is made again from the bucket
    fs.rmSync(path.join(dir, ".thumbs"), { recursive: true })
    const thumb = await fetch(base + "?id=" + image.id + "&thumb", { headers })
    assert.equal(thumb.headers.get("content-type"), "image/webp")
    await thumb.arrayBuffer()
    assert.ok(!fs.readdirSync(dir).some((name) => name.endsWith(".part")))

    // The same file again, then removing one copy and later the other
    const puts = fake.control.puts
    const again = await add("again.bin", big)
    await moveFiles()
    assert.equal(fake.control.puts, puts, "Known data is not sent twice")
    assert.deepEqual(blobs(), [])
    const name = createHash("sha256").update(big).digest("hex")
    for (const [id, left] of [[large.id, true], [again.id, false]] as const) {
      await patch("trash", [id])
      await patch("purge", [id])
      await moveFiles()
      assert.equal(bucketFiles().includes(name), left)
    }

    // Uploads keep working without the bucket
    fake.control.down = true
    const offline = await add("offline.txt", Buffer.from("made offline"), "text/plain")
    assert.equal((await load(offline.id)).data.toString(), "made offline")
    assert.equal((await load(image.id)).status, 502)
    fake.control.down = false
    await moveFiles()
    assert.equal((await load(offline.id)).data.toString(), "made offline")
    assert.deepEqual(blobs(), [])

    // Deleted while it is on its way
    fake.control.slow = 400
    const quick = await add("quick.bin", randomBytes(5000))
    const moving = moveFiles()
    await new Promise((done) => setTimeout(done, 200))
    await patch("trash", [quick.id])
    await patch("purge", [quick.id])
    await moving
    fake.control.slow = 0
    await moveFiles()
    state = (await call()).body
    assert.equal(fake.objects.size, state.total.files)
    assert.equal(state.moved.files, state.total.files)

    // The storage check looks inside the bucket, and an export reads from it
    const { GET: check } = await import("../app/api/admin/route")
    const issues = async () => (await (await check(new Request(origin + "/api/admin?check", { headers: { cookie } }))).json()).issues.map((row: any) => row.reason)
    const missingBefore = await issues()
    const key = [...fake.objects.keys()].find((entry) => entry.endsWith(createHash("sha256").update("made offline").digest("hex")))!
    const kept = fake.objects.get(key)!
    fake.objects.delete(key)
    assert.equal((await issues()).length, missingBefore.length + 1)
    fake.objects.set(key, kept)
    const { GET: exported } = await import("../app/api/export/route")
    const zip = Buffer.from(await (await exported(new Request(origin + "/api/export", { headers: { cookie } }))).arrayBuffer())
    assert.ok(zip.includes(picture) && zip.includes("made offline"))

    // Another bucket is refused while files are in this one, and a deleted account leaves nothing behind
    assert.equal((await call({ action: "connect", bucket: { ...fake.settings, bucket: "other" } })).status, 409)
    const theirs = await fetch(base + "?name=theirs.txt", { method: "POST", headers: { ...headers, cookie: admin }, body: "belongs to second" })
    assert.equal(theirs.status, 200)
    await moveFiles()
    const theirBlob = createHash("sha256").update("belongs to second").digest("hex")
    assert.ok(everywhere().includes(theirBlob))
    const [second] = await database().select().from(user).where(eq(user.email, "bucket-admin@example.org"))
    await fetch(new URL("/api/users/" + second.id, base), { method: "DELETE", headers: { cookie, origin, "x-host-ui": "1" } })
    await moveFiles()
    assert.ok(!everywhere().includes(theirBlob))

    // And back again
    const all = bucketFiles()
    assert.equal((await call({ action: "disk" })).status, 200)
    await moveFiles()
    await moveFiles()
    assert.deepEqual(blobs().sort(), all)
    assert.equal(fake.objects.size, 0)
    assert.equal((await database().select().from(remoteFiles)).length, 0)
    assert.equal((await load(offline.id)).data.toString(), "made offline")
    assert.equal((await call({ action: "forget" })).body.bucket, null)
    console.log("Bucket storage, outages, deduplication, cleanup and moving back passed")
  } finally {
    await fake.close()
  }
}
