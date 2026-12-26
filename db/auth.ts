import { loadBrand } from "../app/brand-store"
import { apiKey } from "@better-auth/api-key"
import { passkey } from "@better-auth/passkey"
import { twoFactor } from "better-auth/plugins/two-factor"
import { betterAuth } from "better-auth"
import { APIError, createAuthMiddleware } from "better-auth/api"
import { and, eq } from "drizzle-orm"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import type { PgDatabase } from "drizzle-orm/pg-core"
import { record, type Kind } from "./events"
import * as schema from "./schema"
export function createAuth(
  db: PgDatabase<any, typeof schema>,
  baseURL: string,
  secret: string,
  /** Whether accounts can be made. "pending" makes ones that an administrator has to approve first. */
  bootstrap: boolean | "pending" = false,
  providers: Providers = {},
) {
  const { name } = loadBrand()
  return betterAuth({
    plugins: [
      // Some authenticator apps split at a colon.
      twoFactor({ issuer: name.replaceAll(":", " ") }),
      // The device always checks a fingerprint, face or PIN, so a passkey is two factors by itself.
      passkey({
        rpName: name,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      }),
      apiKey({
        permissions: { defaultPermissions: { files: ["upload"] } },
        enableSessionForAPIKeys: false,
        // The plugin allows 10 uploads a day per key unless this is off.
        rateLimit: { enabled: false },
      }),
    ],
    database: drizzleAdapter(db, { provider: "pg", schema }),
    baseURL,
    secret,
    advanced: {
      // Lists stop at 100 rows unless this is higher, so signing out everywhere else would leave the rest signed in.
      database: { defaultFindManyLimit: 100000 },
      // Only name a header your proxy overwrites. A client-supplied one lets visitors dodge the sign-in limit.
      ...(process.env.HOST_IP_HEADER ? { ipAddress: { ipAddressHeaders: [process.env.HOST_IP_HEADER] } } : {}),
    },
    // input: false stops people changing these through the profile or sign-up endpoints.
    user: {
      additionalFields: {
        role: { type: "string", required: false, defaultValue: "user", input: false },
        disabled: { type: "boolean", required: false, defaultValue: false, input: false },
        pending: { type: "boolean", required: false, defaultValue: false, input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (made) =>
            bootstrap === "pending" ? { data: { ...made, disabled: true, pending: true } } : undefined,
        },
        update: {
          before: async (change) => {
            if (
              (change.name !== undefined && (!change.name?.trim() || change.name.length > 60)) ||
              (change.image && change.image.length > 2048)
            )
              throw new APIError("BAD_REQUEST", { message: "Invalid profile" })
          },
        },
      },
      session: {
        create: {
          before: async (session, ctx) => {
            const [row] = await db
              .select({ disabled: schema.user.disabled, pending: schema.user.pending })
              .from(schema.user)
              .where(eq(schema.user.id, session.userId))
            if (row?.disabled)
              throw new APIError("FORBIDDEN", { message: row.pending ? "Account pending" : "Account disabled" })
            // Checking a password takes a moment. If it was replaced meanwhile, the old one must not open a session any more.
            if (ctx?.path !== "/sign-in/email") return
            const [login] = await db
              .select({ hash: schema.account.password, changed: schema.account.updatedAt })
              .from(schema.account)
              .where(and(eq(schema.account.userId, session.userId), eq(schema.account.providerId, "credential")))
            if (
              login?.hash && Date.now() - login.changed.getTime() < 60000 &&
              !(await ctx.context.password.verify({ hash: login.hash, password: String(ctx.body?.password) }))
            )
              throw new APIError("UNAUTHORIZED", { message: "Invalid email or password" })
          },
        },
      },
    },
    hooks: {
      // Slows down guessing for one account, wherever the guesses come from. It never locks anybody out.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return
        const wait = pauseFor((ctx.body as { email?: unknown } | undefined)?.email)
        if (wait) throw new APIError("TOO_MANY_REQUESTS", { message: "Too many tries. Wait a few seconds." })
      }),
      after: createAuthMiddleware(async (ctx) => {
        const { session, newSession, returned } = ctx.context
        const failed = returned instanceof APIError
        if (ctx.path === "/sign-in/email" && (!failed || returned.statusCode === 401))
          countTry((ctx.body as { email?: unknown } | undefined)?.email, failed)
        const signedIn = newSession?.user.id
        const who = session?.user.id ?? signedIn
        const header = process.env.HOST_IP_HEADER
        const note = (user: string | undefined, kind: Kind) =>
          user && record(db, {
            user, kind,
            ip: header ? ctx.headers?.get(header) : null,
            agent: ctx.headers?.get("user-agent"),
          })
        if (ctx.path === "/sign-in/email" && failed) {
          const given = (ctx.body as { email?: unknown } | undefined)?.email
          const email = typeof given === "string" ? given.toLowerCase() : ""
          const [known] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email))
          return void (await note(known?.id, "signin-failed"))
        }
        if (failed) return
        // With two-factor on, a right password is only the first half.
        if (ctx.path === "/sign-in/email" && (newSession?.user as { twoFactorEnabled?: boolean })?.twoFactorEnabled) return
        if (ctx.path === "/two-factor/verify-totp" && session) await note(who, "2fa-on")
        else if (signedIn && /^\/(sign-in\/email|two-factor\/verify-|passkey\/verify-authentication|callback\/)/.test(ctx.path))
          await note(signedIn, "signin")
        else if (ctx.path === "/sign-up/email") await note(signedIn, "joined")
        else if (ctx.path === "/two-factor/disable") await note(who, "2fa-off")
        else if (ctx.path === "/change-password") await note(who, "password")
        else if (ctx.path === "/passkey/verify-registration") await note(who, "passkey-add")
        else if (ctx.path === "/passkey/delete-passkey") await note(who, "passkey-remove")
        else if (ctx.path === "/api-key/create") await note(who, "key-add")
        else if (ctx.path === "/api-key/delete") await note(who, "key-remove")
      }),
    },
    socialProviders: providerOptions(providers),
    account: {
      accountLinking: { enabled: true, disableImplicitLinking: true },
    },
    emailAndPassword: { enabled: true, disableSignUp: !bootstrap, autoSignIn: bootstrap !== "pending" },
  })
}
const tries = new Map<string, { misses: number; last: number }>()
const nameOf = (email: unknown) => (typeof email === "string" ? email.trim().toLowerCase().slice(0, 254) : "")
function pauseFor(email: unknown) {
  const row = tries.get(nameOf(email))
  return !!row && row.misses >= 10 && Date.now() - row.last < 5000
}
function countTry(email: unknown, failed: boolean) {
  const key = nameOf(email)
  if (!failed) return void tries.delete(key)
  const now = Date.now()
  if (tries.size > 10000) for (const [name, row] of tries) if (now - row.last > 900000) tries.delete(name)
  const row = tries.get(key)
  tries.set(key, { misses: row && now - row.last < 900000 ? row.misses + 1 : 1, last: now })
}
export type Providers = Partial<
  Record<"discord" | "google", { clientId: string; clientSecret: string }>
>
export function providerOptions(config: Providers) {
  return Object.fromEntries(
    Object.entries(config).map(([name, credentials]) => [
      name,
      { ...credentials, disableSignUp: true },
    ]),
  )
}
