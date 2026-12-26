import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { eq } from "drizzle-orm"
import { itemByShare } from "../db/items"
import { auth, closePool, database, keyUser } from "../db/runtime"
import { events, items, links, reports as reportRows, session, user } from "../db/schema"
import { createFilesServer } from "./server"

const origin = "http://localhost:3481"
/** The activity log, reports and the separate address for files. */
export async function checkFeatures({ base, cookie, tmp }: { base: string; cookie: string; tmp: string }) {
  const { GET: activity } = await import("../app/api/activity/route")
  const { POST: report } = await import("../app/api/report/route")
  const { createLink, acceptLink } = await import("../db/invites")
  const { policy } = await import("../app/api/library/storage")
  const [owner] = await database().select().from(user).where(eq(user.role, "owner"))
  const join = async (role: "user" | "admin", email: string) => {
    const link = await createLink({ createdBy: owner.id, role, days: 1 })
    const done = await acceptLink(link.split("/").pop()!, { name: email.split("@")[0], email, password: "feature-password" })
    assert.equal(done.status, 200)
    return done.headers!.getSetCookie()[0].split(";")[0]
  }
  const member = await join("user", "fmember@example.org")
  const admin = await join("admin", "fadmin@example.org")
  const add = async (who: string, name: string, more = "&visibility=public", type = "text/plain") => {
    const r = await fetch(base + "?name=" + name + more, { method: "POST", headers: { cookie: who, "x-host-ui": "1", "content-type": type }, body: name + randomBytes(4).toString("hex") })
    assert.equal(r.status, 200)
    return (await r.json()) as { id: string; share: string }
  }
  const log = async (who: string, query = "") => {
    const r = await activity(new Request(origin + "/api/activity" + query, { headers: { cookie: who } }))
    return r.ok ? ((await r.json()) as any[]) : r.status
  }

  await database().delete(events)
  const one = await add(member, "one.txt")
  await add(member, "two.txt")
  const three = await add(member, "three.txt")
  const patch = (action: string, ids: string[], value?: unknown) =>
    fetch(base, { method: "PATCH", headers: { cookie: member, "x-host-ui": "1" }, body: JSON.stringify({ action, ids, value }) })
  await patch("trash", [three.id])
  await patch("purge", [three.id])
  await patch("rename", [one.id], "renamed.txt")
  let rows = (await log(member)) as any[]
  assert.deepEqual(rows.map((row) => [row.kind, row.count]), [["delete", 1], ["trash", 1], ["upload", 3]])
  assert.deepEqual(await log(cookie), [], "Nobody sees somebody else's activity")
  assert.equal(await log(member, "?scope=everyone"), 403)
  assert.equal(await log(""), 401)
  assert.equal(((await log(admin, "?scope=everyone&group=files")) as any[]).length, 3)
  assert.deepEqual(await log(admin, "?scope=everyone&group=security"), [])
  const signIn = (password: string) => auth()!.handler(new Request(origin + "/api/auth/sign-in/email", {
    method: "POST", headers: { origin, "content-type": "application/json", "user-agent": "Mozilla Firefox Windows" }, body: JSON.stringify({ email: "fmember@example.org", password }) }))
  await signIn("wrong-one")
  await signIn("wrong-two")
  assert.equal((await signIn("feature-password")).status, 200)
  rows = (await log(member, "?group=security")) as any[]
  assert.deepEqual(rows.map((row) => [row.kind, row.count]), [["signin", 1], ["signin-failed", 2]])
  assert.match(rows[0].agent, /Firefox/)
  assert.ok(((await log(admin, "?scope=everyone&group=security")) as any[]).every((row) => row.agent === null && row.ip === null))

  // Reports are off until somebody turns them on
  const send = (body: object, headers = {}) => report(new Request(origin + "/api/report", {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ token: one.share, reason: "malware", ...body }) }))
  const rules = path.join(tmp, ".private-library", "rules.json")
  const before = fs.existsSync(rules) ? fs.readFileSync(rules) : null
  assert.equal((await send({})).status, 404)
  fs.writeFileSync(rules, JSON.stringify({ ...policy(), reports: true }))
  assert.equal((await send({ message: "<b>bad</b>" })).status, 204)
  assert.equal((await send({ token: one.share + ".txt", reason: "other" })).status, 204)
  assert.equal((await send({ token: one.share + ".png", reason: "other" })).status, 404, "Wrong extension does not report")
  assert.equal((await send({ token: "not-a-link" })).status, 404)
  assert.equal((await send({ reason: "spam" })).status, 400)
  assert.equal((await send({ message: "x".repeat(1001) })).status, 400)
  assert.equal((await send({}, { "content-type": "text/plain" })).status, 400)
  // Expired, locked and trashed-folder links cannot be reported, and invalid requests do not burn the global limit
  const expired = await add(member, "expired.txt", "&visibility=public&expires=1")
  await database().update(items).set({ shareExpiresAt: Date.now() - 1000 }).where(eq(items.id, expired.id))
  const spent = await add(member, "spent.txt", "&visibility=public&maxViews=1")
  await database().update(items).set({ views: 1 }).where(eq(items.id, spent.id))
  const secretReport = await (await fetch(base + "?name=secret.txt&visibility=public", {
    method: "POST", headers: { cookie: member, "x-host-ui": "1", "content-type": "text/plain", "x-host-lock": "pw" }, body: "secret",
  })).json() as { id: string; share: string }
  const hiddenDir = ((await (await patch("folder", ["root"], "Hidden")).json()) as any[]).find((row) => row.name === "Hidden").id as string
  const inHidden = await add(member, "inside.txt", "&visibility=public&parent=" + hiddenDir)
  await patch("trash", [hiddenDir])
  assert.equal((await send({ token: spent.share })).status, 204, "The last visitor of a view-limited link can report it")
  await database().delete(reportRows).where(eq(reportRows.item, spent.id))
  for (const dead of [expired.share, secretReport.share, inHidden.share])
    assert.equal((await send({ token: dead })).status, 404)
  for (let i = 0; i < 205; i++) assert.equal((await send({ reason: "spam" })).status, 400)
  for (let i = 0; i < 205; i++) assert.equal((await send({ token: "missing-" + i })).status, 404)
  const ownersFile = await add(cookie, "owners.txt")
  assert.equal((await send({ token: ownersFile.share })).status, 204)
  const { GET: list, POST: settle } = await import("../app/api/reports/route")
  const reports = async (who: string) => {
    const r = await list(new Request(origin + "/api/reports", { headers: { cookie: who } }))
    return r.ok ? await r.json() : r.status
  }
  assert.equal(await reports(member), 403)
  const open = await reports(admin)
  assert.equal(open.length, 3)
  assert.deepEqual(open.map((row: any) => row.locked), [true, false, false])
  assert.ok((await reports(cookie)).every((row: any) => !row.locked))
  const act = (who: string, body: object) => fetch(new URL("/api/reports", base), {
    method: "POST", headers: { cookie: who, origin, "x-host-ui": "1" }, body: JSON.stringify(body) }).then((r) => r.status)
  const mine = { owner: open[1].ownerId, item: one.id }
  assert.equal(await act(member, { ...mine, action: "delete" }), 403)
  assert.equal(await act(admin, { owner: owner.id, item: ownersFile.id, action: "delete" }), 409)
  assert.equal(await act(admin, { ...mine, action: "link" }), 204)
  assert.equal(await itemByShare(one.share), undefined)
  assert.equal((await reports(admin)).length, 1)
  assert.equal(((await log(member)) as any[])[0].kind, "file-unshare")
  const dismiss = (who: string) => settle(new Request(origin + "/api/reports", { method: "POST", headers: { cookie: who, origin, "x-host-ui": "1" }, body: JSON.stringify({ owner: owner.id, item: ownersFile.id, action: "dismiss" }) })).then((r) => r.status)
  assert.deepEqual([await dismiss(member), await dismiss(admin), await dismiss(cookie)], [403, 409, 204], "Nobody hides reports about the owner")
  assert.equal((await reports(admin)).length, 0)
  for (let i = 0; i < 12; i++) await send({ token: ownersFile.share })
  assert.equal((await reports(admin)).length, 10, "One file cannot fill the list")
  assert.equal(await act(cookie, { owner: owner.id, item: ownersFile.id, action: "delete" }), 204)
  assert.equal((await reports(admin)).length, 0, "Reports go away with the file")
  if (before) fs.writeFileSync(rules, before)
  else fs.rmSync(rules)

  // The separate address for files serves shared files and nothing else
  const shared = await add(member, "public.txt")
  const viaLock = await fetch(base + "?name=locked.txt&visibility=public", { method: "POST", headers: { cookie: member, "x-host-ui": "1", "content-type": "text/plain", "x-host-lock": "pw" }, body: "locked text" })
  const locked = (await viaLock.json()).share as string
  const files = createFilesServer()
  const at = await files.listen({ host: "127.0.0.1", port: 0 })
  try {
    const got = await fetch(at + "/raw/" + shared.share + ".txt")
    assert.deepEqual([got.status, got.headers.get("access-control-allow-origin"), got.headers.get("content-disposition")], [200, "*", null])
    assert.match(got.headers.get("content-security-policy")!, /sandbox/)
    assert.match(await got.text(), /^public\.txt/)
    assert.match((await fetch(at + "/raw/" + shared.share + "?download")).headers.get("content-disposition")!, /^attachment/)
    const preflight = await fetch(at + "/raw/" + shared.share + ".txt", {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "range" },
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*")
    assert.match(preflight.headers.get("access-control-allow-headers") || "", /Range/i)
    assert.match(preflight.headers.get("access-control-allow-methods") || "", /HEAD/)
    const ranged = await fetch(at + "/raw/" + shared.share, { headers: { origin, range: "bytes=0-2" } })
    assert.equal(ranged.status, 206)
    assert.match(ranged.headers.get("access-control-expose-headers") || "", /Content-Range/i)
    assert.match(ranged.headers.get("access-control-expose-headers") || "", /Content-Length/i)
    const head = await fetch(at + "/raw/" + shared.share, { method: "HEAD" })
    assert.deepEqual([head.status, await head.text()], [200, ""])
    assert.ok(Number(head.headers.get("content-length")) > 0)
    // View-limited video playback works across multiple range requests on the separate files host
    const limitedVideo = await add(member, "reel.mp4", "&visibility=public&maxViews=1", "video/mp4")
    const prevIpHeader = process.env.HOST_IP_HEADER
    process.env.HOST_IP_HEADER = "cf-connecting-ip"
    try {
      assert.equal((await fetch(at + "/raw/" + limitedVideo.share, { method: "HEAD", headers: { "cf-connecting-ip": "1.2.3.4" } })).status, 200)
      assert.equal((await fetch(at + "/raw/" + limitedVideo.share, { headers: { range: "bytes=0-1", "cf-connecting-ip": "1.2.3.4" } })).status, 206)
      assert.equal((await fetch(at + "/raw/" + limitedVideo.share, { headers: { range: "bytes=2-3", "cf-connecting-ip": "1.2.3.4" } })).status, 206)
      assert.equal((await fetch(at + "/raw/" + limitedVideo.share, { headers: { range: "bytes=0-1", "cf-connecting-ip": "5.6.7.8" } })).status, 404)
    } finally {
      if (prevIpHeader === undefined) delete process.env.HOST_IP_HEADER
      else process.env.HOST_IP_HEADER = prevIpHeader
    }
    // Visitors do not get to see queries or paths when something breaks
    const databaseUrl = process.env.HOST_DATABASE_URL!
    const report = console.error
    await closePool()
    process.env.HOST_DATABASE_URL = "postgres://nobody:x@127.0.0.1:1/none"
    console.error = () => {}
    try {
      const broken = await fetch(at + "/raw/" + shared.share)
      assert.equal(broken.status, 500)
      assert.doesNotMatch(await broken.text(), /select|query|127\.0\.0\.1/i)
    } finally {
      console.error = report
      await closePool()
      process.env.HOST_DATABASE_URL = databaseUrl
    }
    for (const url of ["/", "/login", "/raw/" + locked, "/raw/nothing-here", "/api/library", "/api/auth/get-session"])
      assert.equal((await fetch(at + url, { headers: { cookie } })).status, 404, url)
  } finally {
    files.server.closeAllConnections()
    await files.close()
  }
  // Colors: everybody has their own, shared pages use the file owner's, and only administrators set the default
  const { PUT: paint } = await import("../app/api/theme/route")
  const { contrast, PRESETS, themeCss, themeVars } = await import("../app/theme")
  const { deadLink } = await import("../app/dead-link")
  const { PUT: rebrand, GET: branding } = await import("../app/api/brand/route")
  const call = (who: string, body: object, from = origin) => rebrand(new Request(origin + "/api/brand", { method: "PUT", headers: { cookie: who, origin: from, "x-host-ui": "1" }, body: JSON.stringify(body) }))
  const color = (who: string, body: object, from = origin) => paint(new Request(origin + "/api/theme", { method: "PUT", headers: { cookie: who, origin: from, "x-host-ui": "1" }, body: JSON.stringify(body) })).then((r) => r.status)
  const ocean = PRESETS.Ocean
  assert.deepEqual([await color("", { theme: ocean }), await color(member, { theme: ocean }, "https://evil.example"), await color(member, { theme: { accent: "red;}", background: "#000000" } }), ], [401, 403, 400])
  assert.equal(await color(member, { theme: ocean }), 204)
  const about = async (token: string) => (await (await fetch(new URL("/public/" + token + "?metadata", base))).json()) as any
  assert.deepEqual((await about(shared.share)).theme, ocean)
  const page = (at: string | null) => deadLink(new Request(origin + "/s/x", { headers: at ? { accept: at } : {} }))
  assert.ok(!(await page("text/html").text()).includes(themeCss(ocean)))
  assert.equal((await call(admin, { name: "", message: "", theme: PRESETS.Rose })).status, 200)
  assert.ok((await page("text/html").text()).includes(themeCss(PRESETS.Rose)))
  assert.equal(await page(null).text(), "")
  assert.deepEqual((await about(shared.share)).theme, ocean, "A personal choice wins")
  fs.rmSync(path.join(tmp, ".private-library", "theme.json"))
  for (const theme of Object.values(PRESETS)) {
    const vars = themeVars(theme)
    assert.ok(contrast(vars["--ink"], theme.background) > 12 && contrast(vars["--on-accent"], theme.accent) >= 4.5 && contrast(vars["--accent-text"], vars["--accent-muted"]) >= 4.4)
  }

  // A shared page keeps to the address it was opened on, but only if links may use it
  const { openPage } = await import("../app/open-share")
  const domains = process.env.HOST_ALLOWED_DOMAINS
  process.env.HOST_ALLOWED_DOMAINS = "second.example"
  // The storage listens on another port in this test
  const realFetch = globalThis.fetch
  globalThis.fetch = (at, options) => realFetch(String(at).replace("http://127.0.0.1:3483", new URL(base).origin), options)
  for (const [host, expected] of [["localhost:3481", origin], ["second.example", "https://second.example"], ["evil.example", origin]])
    assert.ok((await (await openPage(new Request(origin + "/s/" + shared.share, { headers: { host } }), shared.share)).text()).includes(`"${expected}/s/${shared.share}?raw`), host)
  globalThis.fetch = realFetch
  if (domains === undefined) delete process.env.HOST_ALLOWED_DOMAINS
  else process.env.HOST_ALLOWED_DOMAINS = domains

  // Branding: only administrators, only real pictures, and names people picked themselves stay
  const { GET: logo } = await import("../app/brand-logo/route")
  const { PUT: embeds, GET: embedsNow } = await import("../app/api/embeds/route")
  const { POST: profile } = await import("../app/api/sharex/route")
  const { challenge } = await import("../app/link-access")
  const { loadBrand } = await import("../app/brand-store")
  const sharp = (await import("sharp")).default
  const png = "data:image/png;base64," + (await sharp({ create: { width: 40, height: 20, channels: 4, background: "#f00" } }).png().toBuffer()).toString("base64")
  const own = { name: "Zoë's \"Files\": <b>", message: "Hello & welcome" }
  const refused = [await call("", own), await call(member, own), await call(admin, own, "https://evil.example"), await call(admin, { ...own, name: "x".repeat(41) }), await call(admin, { ...own, name: "a\nb" }), await call(admin, { ...own, name: "a\u202eb" }), await call(admin, { name: "x" }), await call(admin, { ...own, logo: "data:image/svg+xml;base64,PHN2Zy8+" }), await call(admin, { ...own, logo: "data:image/png;base64,PHN2Zy8+" })]
  assert.deepEqual(refused.map((r) => r.status), [401, 403, 403, 400, 400, 400, 400, 400, 400])
  assert.equal(loadBrand().name, "Sendbin")
  assert.equal((await logo(new Request(origin + "/brand-logo"))).status, 302)
  const siteOf = async () => (await about(shared.share)).view?.site
  const pick = async (site: string) => {
    // Some proxies pass their own address on as the host. The origin is what counts.
    const r = await embeds(new Request(origin + "/api/embeds", { method: "PUT", headers: { cookie: member, origin, host: "sendbin:3481", "x-host-ui": "1", "content-type": "application/json" }, body: JSON.stringify({ ...(await (await embedsNow(new Request(origin + "/api/embeds", { headers: { cookie: member } }))).json()), site }) }))
    assert.ok(r.ok, "embeds " + r.status)
  }
  const saved = await call(admin, { ...own, logo: png })
  assert.equal(saved.status, 200)
  assert.match((await saved.json()).logo, /^[0-9a-f]{12}$/)
  const drawn = await logo(new Request(origin + "/brand-logo?v=1"))
  const { width, height, format } = await sharp(Buffer.from(await drawn.arrayBuffer())).metadata()
  assert.deepEqual([width, height, format], [256, 256, "png"])
  assert.ok((await page("text/html").text()).includes("/brand-logo?v=" + loadBrand().logo))
  assert.equal(await siteOf(), own.name)
  await pick(own.name)
  assert.equal((await call(admin, { name: "Second", message: "" })).status, 200)
  assert.equal(await siteOf(), "Second", "An unchanged name follows the installation")
  assert.ok(loadBrand().logo, "Leaving the logo out keeps it")
  await pick("Mine")
  assert.equal((await call(admin, { name: "ßß", message: "", logo: null })).status, 200)
  assert.equal(await siteOf(), "Mine")
  assert.equal(loadBrand().logo, "")
  assert.match(challenge("abc").headers.get("www-authenticate")!, /^Basic realm="sendbin file abc"/)
  assert.equal((await call(admin, own)).status, 200)
  assert.match(challenge("abc").headers.get("www-authenticate")!, /^Basic realm="Zoe's Files: <b> file abc"/)
  const profiled = await profile(new Request(origin + "/api/sharex", { method: "POST", headers: { cookie: member, origin, "x-host-ui": "1", "content-type": "application/json" }, body: JSON.stringify({ tool: "ShareX" }) }))
  assert.equal(profiled.status, 200)
  assert.match(profiled.headers.get("content-disposition")!, /filename="zoe-s-files-b.sxcu"/)
  assert.equal(((await profiled.json()) as any).Name, own.name)
  assert.equal((await call(admin, { name: "Sendbin", message: "", logo: null })).status, 200)
  assert.deepEqual((await database().select().from(events).where(eq(events.kind, "brand"))).map((row) => [row.subject, row.count]), [["Sendbin", 6]])

  // Link previews: people follow the defaults for everything they did not change themselves
  const look = (who: string) => branding(new Request(origin + "/api/brand", { headers: { cookie: who } }))
  assert.deepEqual([(await look("")).status, (await look(member)).status, (await look(admin)).status], [401, 403, 200])
  const [{ id: memberId }] = await database().select().from(user).where(eq(user.email, "fmember@example.org"))
  const plain = { name: "", message: "" }
  const embed = { title: "{name} here", description: "", color: "#123456", media: false }
  assert.deepEqual([(await call(admin, { ...plain, embed: { ...embed, color: "red" } })).status, (await call(admin, { ...plain, embed: { ...embed, title: " " } })).status, (await call(admin, { ...plain, theme: { accent: "x", background: "y" } })).status, (await call(member, { ...plain, embed })).status], [400, 400, 400, 403])
  const file = path.join(tmp, ".private-library", createHash("sha256").update(memberId).digest("hex"), "embed.json")
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const old = { site: "", title: "{name}", description: "Mine", color: "#998456", media: true, enabled: true }
  fs.writeFileSync(file, JSON.stringify(old))
  assert.equal((await call(admin, { ...plain, embed })).status, 200)
  const seen = async () => { const { title, description, color, media } = (await about(shared.share)).view; return { title, description, color, media } }
  assert.deepEqual(await seen(), { ...embed, description: "Mine" }, "Only what was changed counts as picked in older files")
  await pick("")
  const kept = JSON.parse(fs.readFileSync(file, "utf8"))
  assert.deepEqual([kept.title, kept.color, kept.media, kept.description, kept.site], [undefined, undefined, undefined, "Mine", ""])
  assert.equal((await call(admin, { ...plain, embed: { ...embed, color: "#654321" } })).status, 200)
  assert.equal((await seen()).color, "#654321")
  // Picking the program's own color on purpose keeps it
  fs.writeFileSync(file, JSON.stringify({ ...kept, color: "#998456" }))
  assert.equal((await seen()).color, "#998456")
  // Choosing the colors everybody has means following them
  assert.equal((await call(admin, { ...plain, theme: PRESETS.Rose })).status, 200)
  assert.equal(await color(member, { theme: PRESETS.Rose }), 204)
  assert.equal((await call(admin, { ...plain, theme: PRESETS.Paper })).status, 200)
  assert.deepEqual((await about(shared.share)).theme, PRESETS.Paper)
  for (const name of ["theme.json", "embed-defaults.json"]) fs.rmSync(path.join(tmp, ".private-library", name))

  // Joining without an invite is off until somebody turns it on
  const { POST: joining } = await import("../app/api/register/route")
  const { POST: people } = await import("../app/api/users/route")
  const { countWaiting } = await import("../db/register")
  const ask = (email: string, more = {}) => joining(new Request(origin + "/api/register", { method: "POST", headers: { origin, "x-host-ui": "1" }, body: JSON.stringify({ name: "New", email, password: "register-password", ...more }) }))
  const manage = (who: string, body: object) => people(new Request(origin + "/api/users", { method: "POST", headers: { cookie: who, origin, "x-host-ui": "1" }, body: JSON.stringify(body) })).then((r) => r.status)
  const enter = (email: string) => auth()!.handler(new Request(origin + "/api/auth/sign-in/email", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email, password: "register-password" }) }))
  assert.equal((await ask("early@example.org")).status, 404)
  assert.deepEqual([await manage(member, { action: "signup", value: "open" }), await manage(admin, { action: "signup", value: "all" }), await manage(admin, { action: "signup", value: "ask" })], [403, 400, 204])
  const asked = await ask("Asked@example.org", { role: "owner", disabled: false, pending: false })
  assert.deepEqual([asked.status, asked.headers.getSetCookie()], [202, []])
  const [waiting] = await database().select().from(user).where(eq(user.email, "asked@example.org"))
  assert.deepEqual([waiting.role, waiting.disabled, waiting.pending, await countWaiting()], ["user", true, true, 1])
  const early = await enter("asked@example.org")
  assert.deepEqual([early.status, (await early.json()).message, early.headers.getSetCookie().filter((c) => /session_token=[^;]/.test(c))], [403, "Account pending", []])
  assert.equal((await ask("asked@example.org")).status, 409)
  assert.equal(await manage(member, { action: "approve", id: waiting.id }), 403)
  assert.equal(await manage(admin, { action: "approve", id: waiting.id }), 204)
  assert.equal((await enter("asked@example.org")).status, 200)
  assert.equal(await countWaiting(), 0)
  assert.equal(await manage(admin, { action: "signup", value: "open" }), 204)
  const joined = await ask("open@example.org")
  assert.equal(joined.status, 200)
  assert.match(joined.headers.getSetCookie().join(), /session_token=/)
  assert.equal((await ask("bad", { password: "short" })).status, 400)
  const crowded = await Promise.all(Array.from({ length: 70 }, (_, i) => ask("not-an-email-" + i)))
  assert.ok(crowded.some((r) => r.status === 429), "Nobody can make accounts without end")
  const direct = await auth()!.handler(new Request(origin + "/api/auth/sign-up/email", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ name: "x", email: "direct@example.org", password: "register-password" }) }))
  assert.equal(direct.status, 400, "The built-in address stays closed")
  // Saving the upload rules keeps this choice
  const { PUT: saveRules } = await import("../app/api/admin/route")
  assert.equal((await saveRules(new Request(origin + "/api/admin", { method: "PUT", headers: { cookie: admin, origin, "x-host-ui": "1" }, body: JSON.stringify({ limit: 0, blocked: [], chunk: 25, storage: 0, files: 0 }) }))).status, 204)
  assert.equal(policy().signup, "open")
  assert.equal(await manage(admin, { action: "signup", value: "invite" }), 204)
  for (const email of ["asked@example.org", "open@example.org"]) {
    const [row] = await database().select().from(user).where(eq(user.email, email))
    await fetch(new URL("/api/users/" + row.id, base), { method: "DELETE", headers: { cookie, origin, "x-host-ui": "1" } })
  }
  await database().delete(events)

  // Public files keep a tag, so a browser that has one only asks whether it is still allowed
  const visit = async (token: string, headers: Record<string, string> = {}) => {
    const r = await fetch(new URL("/public/" + token, base), { headers })
    await r.arrayBuffer()
    return r
  }
  const tag = (await visit(shared.share)).headers.get("etag")!
  assert.equal((await visit(shared.share, { "if-none-match": tag })).status, 304)
  assert.equal((await visit(shared.share, { "if-none-match": '"other"' })).status, 200)
  const once = await add(member, "once.txt", "&visibility=public&maxViews=2")
  assert.equal((await visit(once.share, { "if-none-match": tag })).headers.get("etag"), null)
  assert.deepEqual([(await visit(once.share)).status, (await visit(once.share)).status], [200, 404], "Every view counts")
  const changeFiles = (ids: string[], action: string) => fetch(base, { method: "PATCH", headers: { cookie: member, "x-host-ui": "1", "content-type": "application/json" }, body: JSON.stringify({ action, ids }) })
  const linkOf = async (id: string) => (await database().select().from(items).where(eq(items.id, id)))[0]
  assert.equal((await changeFiles([once.id], "rename")).status, 400)
  assert.equal((await linkOf(once.id)).views, 2)
  for (const action of ["revoke", "publish"]) assert.equal((await changeFiles([once.id], action)).status, 200)
  const again = await linkOf(once.id)
  assert.deepEqual([again.views, again.share === once.share], [0, false])
  assert.deepEqual([(await visit(again.share!)).status, (await visit(again.share!)).status, (await visit(again.share!)).status], [200, 200, 404], "A new link has all of its views")

  // One visitor's pieces of a video are one view, but only where visitors can be told apart
  const clip = await add(member, "clip.mp4", "&visibility=public&maxViews=2&type=video")
  await database().update(items).set({ type: "video/mp4" }).where(eq(items.id, clip.id))
  const clipRow = await linkOf(clip.id)
  const clipThumb = path.join(path.dirname(file), ".thumbs", clipRow.blob + ".webp")
  fs.mkdirSync(path.dirname(clipThumb), { recursive: true })
  fs.writeFileSync(clipThumb, "RIFFxxxxWEBPVP8 ")
  assert.equal((await visit(clip.share + "?poster")).status, 404, "View-limited videos do not expose posters")
  const { sharePage } = await import("../app/share-page")
  const { defaults } = await import("../app/embed")
  assert.ok(!(await sharePage({ name: "clip.mp4", type: "video/mp4", size: 10, limited: true }, "https://example.org/raw/x", defaults, { theme: PRESETS.Midnight }).text()).includes("?poster"))
  const piece = async (visitor?: string) => (await visit(clip.share, { range: "bytes=0-1", ...(visitor ? { "x-host-visitor": visitor } : {}) })).status
  assert.deepEqual([await piece("a"), await piece("a"), await piece("a"), await piece("b"), await piece("c"), await piece("a"), await piece()], [206, 206, 206, 206, 404, 206, 404])
  assert.equal((await linkOf(clip.id)).views, 2)
  assert.equal((await changeFiles([clip.id], "revoke")).status, 200)
  assert.equal(await piece("a"), 404, "Taking the link away stops everybody")
  const plain2 = await add(member, "plain2.txt", "&visibility=public&maxViews=1")
  assert.deepEqual([(await visit(plain2.share, { "x-host-visitor": "a" })).status, (await visit(plain2.share, { "x-host-visitor": "a" })).status], [200, 404], "Other files count every time")

  // Asking about a file does not open it and is not a view
  const peek = await add(member, "peek.txt", "&visibility=public&maxViews=1")
  const { openRaw } = await import("../app/open-share")
  const sent: string[] = []
  globalThis.fetch = (at, options) => {
    sent.push(options?.method ?? "GET")
    return realFetch(String(at).replace("http://127.0.0.1:3483", new URL(base).origin), options)
  }
  const asked2 = await openRaw(new Request(origin + "/raw/" + peek.share, { method: "HEAD" }), peek.share)
  globalThis.fetch = realFetch
  assert.deepEqual([asked2.status, asked2.body, asked2.headers.get("content-length"), sent], [200, null, "16", ["HEAD"]])
  assert.deepEqual([(await visit(peek.share)).status, (await visit(peek.share)).status], [200, 404])
  // HEAD requests on short links do not consume clicks or maxClicks
  await database().insert(links).values({ code: "oneclick", owner: memberId, destination: "https://example.org/once", maxClicks: 1 })
  const { GET: shortRoute } = await import("../app/s/[token]/route")
  const { GET: rootRoute } = await import("../app/[first]/route")
  assert.equal((await shortRoute(new Request(origin + "/s/oneclick", { method: "HEAD" }), { params: Promise.resolve({ token: "oneclick" }) })).status, 302)
  assert.equal((await rootRoute(new Request(origin + "/oneclick", { method: "HEAD" }), { params: Promise.resolve({ first: "oneclick" }) })).status, 302)
  assert.equal((await database().select().from(links).where(eq(links.code, "oneclick")))[0].clicks, 0)
  assert.equal((await shortRoute(new Request(origin + "/s/oneclick"), { params: Promise.resolve({ token: "oneclick" }) })).status, 302)
  globalThis.fetch = (at, options) => realFetch(String(at).replace("http://127.0.0.1:3483", new URL(base).origin), options)
  try {
    assert.equal((await shortRoute(new Request(origin + "/s/oneclick"), { params: Promise.resolve({ token: "oneclick" }) })).status, 404)
  } finally {
    globalThis.fetch = realFetch
  }

  // Thousands of files with one name still make a ZIP quickly, and every name is different
  const { GET: archive } = await import("../app/api/export/route")
  const { applyChanges } = await import("../db/items")
  const { blob, size } = (await itemByShare(peek.share))!.item
  const same = Array.from({ length: 6000 }, (_, i) => ({ id: "same-" + i, name: i % 2 ? "image.png" : "IMAGE.png", parent: "root", type: "image/png", size, time: Date.now(), blob }))
  await applyChanges(memberId, same)
  const beganZip = performance.now()
  const zip = await archive(new Request(origin + "/api/export", { headers: { cookie: member } }))
  const tookZip = performance.now() - beganZip
  assert.equal(zip.status, 200)
  const whole2 = Buffer.from(await zip.arrayBuffer()).toString("latin1")
  assert.equal(new Set(whole2.match(/Files\/image( \(\d+\))?\.png/gi)!.map((name) => name.toLowerCase())).size, 6000)
  assert.ok(tookZip < 1000, "Export started after " + Math.round(tookZip) + " ms")
  await applyChanges(memberId, [], same.map((row) => row.id))

  // Link passwords can only be guessed a few times, for each visitor on their own
  const guess = async (password: string, visitor: string) => (await visit(locked, { "x-host-password": password, "x-host-visitor": visitor })).status
  assert.equal(await guess("pw", "1.1.1.1"), 200)
  for (let i = 0; i < 10; i++) assert.equal(await guess("wrong" + i, "2.2.2.2"), 401)
  assert.equal(await guess("pw2", "2.2.2.2"), 429)
  assert.equal(await guess("pw", "3.3.3.3"), 200)
  // Revoking or trashing clears link passwords, and restoring from Trash never exposes an unlocked link
  const addLocked = async (name: string, more = "") => (await (await fetch(base + "?name=" + name + "&visibility=public" + more, {
    method: "POST", headers: { cookie: member, "x-host-ui": "1", "content-type": "text/plain", "x-host-lock": "pw" }, body: name,
  })).json()) as { id: string; share: string }
  const lockRevoke = await addLocked("lock-revoke.txt")
  assert.equal((await visit(lockRevoke.share)).status, 401)
  assert.equal((await changeFiles([lockRevoke.id], "revoke")).status, 200)
  assert.deepEqual([(await linkOf(lockRevoke.id)).share, (await linkOf(lockRevoke.id)).passwordHash], [null, null])
  assert.equal((await changeFiles([lockRevoke.id], "publish")).status, 200)
  assert.equal((await visit((await linkOf(lockRevoke.id)).share!)).status, 200)
  const lockTrash = await addLocked("lock-trash.txt")
  assert.equal((await changeFiles([lockTrash.id], "trash")).status, 200)
  assert.equal((await visit(lockTrash.share)).status, 404)
  assert.equal((await changeFiles([lockTrash.id], "trash")).status, 200)
  assert.deepEqual([(await linkOf(lockTrash.id)).trash, (await linkOf(lockTrash.id)).share, (await linkOf(lockTrash.id)).passwordHash], [false, null, null])
  assert.equal((await visit(lockTrash.share)).status, 404, "Restoring a trashed file never restores a public link")
  const vault = ((await (await patch("folder", ["root"], "Vault")).json()) as any[]).find((row) => row.name === "Vault").id as string
  const lockInVault = await addLocked("lock-vault.txt", "&parent=" + vault)
  assert.equal((await changeFiles([vault], "trash")).status, 200)
  assert.equal((await visit(lockInVault.share)).status, 404)
  assert.equal((await changeFiles([vault], "trash")).status, 200)
  assert.equal((await visit(lockInVault.share)).status, 401, "Restoring a trashed folder keeps the child file password")
  assert.equal((await visit(lockInVault.share, { "x-host-password": "pw" })).status, 200)
  // Interrupted uploads from earlier checks leave a dead connection in the pool. This uses it up.
  await Promise.allSettled(Array.from({ length: 12 }, () => visit("nothing-here")))
  const crowd = await Promise.all(Array.from({ length: 12 }, (_, i) => guess("many" + i, "4.4.4." + i)))
  assert.ok(crowd.includes(429) && crowd.includes(401), "Only a few checks run at once")

  // Data that was being read when its file was deleted goes right after
  const { default: draw } = await import("sharp")
  const noise = await draw(randomBytes(3000 * 3000 * 3), { raw: { width: 3000, height: 3000, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer()
  const busy = (await (await fetch(base + "?name=noise.png", { method: "POST", headers: { cookie: member, "x-host-ui": "1", "content-type": "image/png" }, body: new Uint8Array(noise) })).json()).id as string
  const data = path.join(path.dirname(file), createHash("sha256").update(noise).digest("hex"))
  assert.ok(fs.existsSync(data))
  const drawing = fetch(base + "?thumb=1&id=" + busy, { headers: { cookie: member } }).then((r) => r.arrayBuffer())
  await new Promise((done) => setTimeout(done, 30))
  await patch("trash", [busy])
  await patch("purge", [busy])
  await drawing
  for (let i = 0; i < 40 && fs.existsSync(data); i++) await new Promise((done) => setTimeout(done, 50))
  assert.ok(!fs.existsSync(data), "Deleted for good means gone from the disk")

  // Requests are small, so a large one is refused before it is read
  const { POST: join2 } = await import("../app/api/invite/route")
  const { POST: storageRoute } = await import("../app/api/storage/route")
  const { POST: authRoute } = await import("../app/api/auth/[...all]/route")
  const flood = (url: string) => {
    let sent = 0
    const body = new ReadableStream({ pull(c) { sent += 65536; if (sent > 50e6) c.close(); else c.enqueue(new Uint8Array(65536).fill(97)) } })
    return { request: new Request(origin + url, { method: "POST", headers: { origin, "x-host-ui": "1", "content-type": "application/json" }, body, duplex: "half" } as RequestInit), sent: () => sent }
  }
  for (const [route, url, status] of [[join2, "/api/invite", 400], [storageRoute, "/api/storage", 413], [authRoute, "/api/auth/sign-in/email", 413]] as const) {
    const { request, sent } = flood(url)
    assert.equal((await route(request)).status, status)
    assert.ok(sent() < 3e6, url + " stops reading early")
  }

  // Changes since a revision add up to the whole list
  const revision = async (query = "") => fetch(base + query, { headers: { cookie: member } })
  const start = await revision()
  const mirror = new Map<string, any>(((await start.json()) as any[]).map((row) => [row.id, row]))
  let known2 = start.headers.get("x-host-revision")
  const folderOf = async (name: string, parent = "root") => {
    const r = await fetch(base, { method: "PATCH", headers: { cookie: member, "x-host-ui": "1" }, body: JSON.stringify({ action: "folder", ids: [parent], value: name }) })
    return ((await r.json()) as any[]).find((row) => row.name === name).id as string
  }
  const outer = await folderOf("Outer"), inner = await folderOf("Inner", outer)
  const deep = await add(member, "deep.txt", "&parent=" + inner)
  assert.equal((await patch("move", [outer], inner)).status, 400, "A folder cannot go into itself")
  assert.equal((await patch("move", [shared.id], inner)).status, 200)
  await patch("star", [deep.id])
  await patch("trash", [outer])
  await patch("purge", [outer])
  await add(member, "after.txt")
  const more = await revision("?revision=" + known2)
  assert.equal(more.headers.get("x-host-delta"), "1")
  const { items: changed, removed } = (await more.json()) as any
  for (const row of changed) mirror.set(row.id, row)
  for (const id of removed) mirror.delete(id)
  known2 = more.headers.get("x-host-revision")
  const whole = (await (await revision()).json()) as any[]
  const sorted = (rows: any[]) => rows.map((row) => JSON.stringify(Object.entries(row).sort())).sort()
  assert.deepEqual(sorted([...mirror.values()]), sorted(whole))
  assert.ok(![outer, inner, deep.id, shared.id].some((id) => mirror.has(id)), "Everything inside the folder is gone")
  assert.equal((await revision("?revision=" + known2)).status, 204)
  assert.equal((await fetch(base, { method: "PATCH", headers: { cookie: member, "x-host-ui": "1" }, body: '{"action":"trash","ids":"all"}' })).status, 400)

  // Administrators cannot act on the owner through an import or a report
  const importing = async (who: string, body: object) => {
    const r = await fetch(new URL("/api/import?scope=everyone", base), { method: "POST", headers: { cookie: who, origin, "x-host-ui": "1" }, body: JSON.stringify(body) })
    return { status: r.status, body: (await r.json()) as any }
  }
  const { body: job } = await importing(admin, { action: "begin" })
  const line = Buffer.from("code,url\nstolen,https://example.org/\n" + "?".repeat(200000) + ",https://example.org/\n")
  const meta = Object.entries({ import: job.id, role: "source", path: "links.csv" }).map(([k, v]) => k + " " + Buffer.from(v).toString("base64")).join(",")
  const tus = { cookie: admin, "Tus-Resumable": "1.0.0" }
  const made = await fetch(new URL("/api/tus", base), { method: "POST", headers: { ...tus, "Upload-Length": String(line.length), "Upload-Metadata": meta } })
  await fetch(new URL(made.headers.get("location")!, base), { method: "PATCH", headers: { ...tus, "Upload-Offset": "0", "Content-Type": "application/offset+octet-stream" }, body: line })
  const began = Date.now()
  assert.equal((await importing(admin, { action: "preview", id: job.id, service: "links" })).status, 200)
  assert.ok(Date.now() - began < 1500, "Odd lists are read quickly")
  assert.equal((await importing(admin, { action: "start", id: job.id, targets: [owner.email.toUpperCase()] })).status, 403)
  await importing(admin, { action: "cancel" })

  // A password reset ends every other way in
  const { apikey } = await import("../db/schema")
  const [who] = await database().select().from(user).where(eq(user.email, "fmember@example.org"))
  const { key } = await auth()!.api.createApiKey({ body: { name: "Left behind", userId: who.id } })
  // Upload keys have no daily limit, and neither do ones made while they had
  await database().update(apikey).set({ rateLimitEnabled: true, rateLimitMax: 10, rateLimitTimeWindow: 86400000 }).where(eq(apikey.referenceId, who.id))
  for (let i = 0; i < 15; i++) assert.equal(await keyUser("Bearer " + key), who.id)
  const reset = await createLink({ createdBy: owner.id, userId: who.id, days: 1 })
  assert.equal((await acceptLink(reset.split("/").pop()!, { password: "another-password" })).status, 200)
  assert.equal((await database().select().from(apikey).where(eq(apikey.referenceId, who.id))).length, 0)

  // Guessing one account slows down, and the right password still works afterwards
  const attempt = (password: string) => signIn(password).then((r) => r.status)
  for (let i = 0; i < 10; i++) assert.equal(await attempt("nope" + i), 401)
  assert.equal(await attempt("another-password"), 429)
  await new Promise((done) => setTimeout(done, 5100))
  const back = await signIn("another-password")
  assert.equal(back.status, 200)

  // Signing out everywhere else reaches all of them, however many there are
  const later = new Date(Date.now() + 86400000)
  await database().insert(session).values(Array.from({ length: 130 }, (_, i) => ({ id: "many" + i, userId: who.id, token: "many-" + i, expiresAt: later })))
  const out = await auth()!.handler(new Request(origin + "/api/auth/revoke-other-sessions", {
    method: "POST", headers: { origin, "content-type": "application/json", cookie: back.headers.getSetCookie()[0].split(";")[0] }, body: "{}" }))
  assert.equal(out.status, 200)
  assert.equal((await database().select().from(session).where(eq(session.userId, who.id))).length, 1)

  // A picture that cannot be compressed is kept as it is, without leftovers
  await add(cookie, "broken.png", "&compression=50", "image/png")
  assert.ok(!fs.readdirSync(tmp, { recursive: true }).some((name) => String(name).endsWith(".comp")))

  const { filesOrigin } = await import("./domains")
  process.env.HOST_FILES_URL = origin
  assert.equal(filesOrigin(), null, "Never the address people sign in on")
  process.env.HOST_FILES_URL = "https://files.example/x"
  assert.equal(filesOrigin(), "https://files.example")
  delete process.env.HOST_FILES_URL
  for (const email of ["fmember@example.org", "fadmin@example.org"]) {
    const [row] = await database().select().from(user).where(eq(user.email, email))
    await fetch(new URL("/api/users/" + row.id, base), { method: "DELETE", headers: { cookie, origin, "x-host-ui": "1" } })
  }
  assert.deepEqual(((await log(cookie, "?group=admin")) as any[]).map((row) => [row.kind, row.count]), [["account-delete", 2]])
  console.log("Activity log, reports and the separate address for files passed")
}
