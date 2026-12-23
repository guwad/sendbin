import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { migrate } from "drizzle-orm/pglite/migrator"
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { createAuth } from "./auth"
import * as schema from "./schema"
import { eq } from "drizzle-orm"
async function test() {
  const client = new PGlite()
  try {
    const db = drizzle(client, { schema })
    await migrate(db, { migrationsFolder: "db/migrations" })
    const base = "http://localhost:3481",
      secret = randomBytes(48).toString("base64"),
      body = {
        name: "Test",
        email: "owner@example.org",
        password: randomBytes(24).toString("hex"),
      }
    const { user } = await createAuth(db, base, secret, true).api.signUpEmail({
      body,
    })
    const credentials = { clientId: "fixture", clientSecret: "fixture" }
    const auth = createAuth(db, base, secret, false, {
      google: credentials,
      discord: credentials,
    })
    for (const provider of ["google", "discord"] as const) {
      const social = await auth.api.signInSocial({
        body: { provider, callbackURL: "/", disableRedirect: true },
        headers: new Headers({ origin: base }),
      })
      assert.equal(
        new URL(social.url!).hostname,
        provider === "google" ? "accounts.google.com" : "discord.com",
      )
      const configured = (await auth.$context).socialProviders.find(
        (p) => p.id === provider,
      )
      assert.equal(configured?.options?.disableSignUp, true)
      const start = await auth.api.signInSocial({
        body: {
          provider,
          callbackURL: "/",
          requestSignUp: true,
          disableRedirect: true,
        },
        headers: new Headers({ origin: base }),
        asResponse: true,
      })
      const state = new URL((await start.json()).url).searchParams.get("state")!
      const cookie = start.headers
        .getSetCookie()
        .map((v) => v.split(";")[0])
        .join("; ")
      Object.assign(configured!, {
        validateAuthorizationCode: async () => ({ accessToken: "mock" }),
        getUserInfo: async () => ({
          user: {
            id: "unknown",
            email: "unknown@example.org",
            name: "Unknown",
            emailVerified: true,
          },
          data: { id: "123456789123456789", sub: "123456789123456789" },
        }),
      })
      const callback = await auth.handler(
        new Request(
          base +
            "/api/auth/callback/" +
            provider +
            "?code=mock&state=" +
            encodeURIComponent(state),
          { headers: { cookie } },
        ),
      )
      assert.equal(
        new URL(callback.headers.get("location")!, base).searchParams.get(
          "error",
        ),
        "signup_disabled",
      )
      assert.equal((await db.select().from(schema.user)).length, 1)
    }

    await assert.rejects(
      auth.api.signUpEmail({ body: { ...body, email: "other@example.org" } }),
    )
    assert.equal(await auth.api.getSession({ headers: new Headers() }), null)
    const res = await auth.api.signInEmail({ body, asResponse: true })
    const headers = new Headers({
      cookie: res.headers.get("set-cookie")!.split(";")[0],
    })
    assert.equal((await auth.api.getSession({ headers }))?.user.id, user.id)
    const second=await auth.api.signInEmail({body,asResponse:true})
    const secondHeaders=new Headers({cookie:second.headers.get("set-cookie")!.split(";")[0]})
    assert.ok((await auth.api.listSessions({headers})).length>=2)
    assert.ok((await auth.api.listUserAccounts({headers})).some(account=>account.providerId==="credential"))
    await auth.api.revokeOtherSessions({headers})
    assert.equal(await auth.api.getSession({headers:secondHeaders}),null)
    assert.equal((await auth.api.listSessions({headers})).length,1)
    await auth.api.signOut({ headers })
    assert.equal(await auth.api.getSession({ headers }), null)
    await db
      .insert(schema.user)
      .values({ id: "other", email: "other@example.org", name: "Other" })
    const item = { id: "a", parent: "root", name: "test", type: "text/plain", size: 1, time: 1 }
    await db.insert(schema.items).values([
      { ...item, owner: user.id, share: "taken" },
      { ...item, owner: "other" },
    ])
    await assert.rejects(
      db.insert(schema.items).values({ ...item, id: "b", owner: "other", share: "taken" }).execute(),
      (e: any) => e.cause?.code === "23505",
    )
    await db.delete(schema.user).where(eq(schema.user.id, "other"))
    assert.deepEqual((await db.select().from(schema.items)).map((row) => row.owner), [user.id])
    console.log(
      "Migration, closed registration, session lifecycle and owner constraints passed",
    )
  } finally {
    await client.close()
  }
}
test().catch((e) => {
  console.error(e.message.slice(0, 90), e.cause?.code)
  process.exitCode = 1
})
