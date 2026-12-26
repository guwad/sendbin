import { and, eq, gt, isNull, ne } from "drizzle-orm"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { createAuth } from "./auth"
import { auth, database } from "./runtime"
import { account, apikey, invites, passkey, user, verification } from "./schema"

const digest = (token: string) => createHash("sha256").update(token).digest("hex")
const usable = (token: string) =>
  and(
    eq(invites.tokenHash, digest(token)),
    isNull(invites.usedAt),
    gt(invites.expiresAt, new Date()),
  )

/** Only the hash is stored, so the link can be shown once and never read back. */
export async function createLink(options: {
  createdBy: string
  role?: "user" | "admin"
  userId?: string
  days: number
}) {
  const token = randomBytes(32).toString("base64url")
  const db = database()
  if (options.userId)
    await db.delete(invites).where(eq(invites.userId, options.userId))
  await db.insert(invites).values({
    id: randomUUID(),
    tokenHash: digest(token),
    userId: options.userId,
    role: options.role ?? "user",
    createdBy: options.createdBy,
    expiresAt: new Date(Date.now() + options.days * 86400000),
  })
  return new URL("/invite/" + token, process.env.BETTER_AUTH_URL).href
}

export async function findLink(token: string) {
  const [row] = await database()
    .select({ reset: invites.userId, email: user.email })
    .from(invites)
    .leftJoin(user, eq(user.id, invites.userId))
    .where(usable(token))
  return row ? { reset: !!row.reset, email: row.email } : null
}

/** Claims the link first, so two people opening it at once cannot both use it. */
export async function acceptLink(
  token: string,
  details: { name?: string; email?: string; password: string },
): Promise<{ status: number; headers?: Headers }> {
  const db = database()
  const [invite] = await db
    .update(invites)
    .set({ usedAt: new Date() })
    .where(usable(token))
    .returning()
  if (!invite) return { status: 410 }
  try {
    if (invite.userId) {
      const { password, internalAdapter } = await auth()!.$context
      const hash = await password.hash(details.password)
      const accounts = await internalAdapter.findAccounts(invite.userId)
      if (accounts.some((row) => row.providerId === "credential"))
        await internalAdapter.updatePassword(invite.userId, hash)
      else
        await internalAdapter.linkAccount({
          userId: invite.userId,
          accountId: invite.userId,
          providerId: "credential",
          password: hash,
        })
      await internalAdapter.deleteUserSessions(invite.userId)
      // A reset means someone lost control of the account, so every other way in ends too.
      await db.delete(passkey).where(eq(passkey.userId, invite.userId))
      // Sign-ins with the old password that wait for an authenticator code, and devices that may skip it.
      await db.delete(verification).where(eq(verification.value, invite.userId))
      await db.delete(apikey).where(eq(apikey.referenceId, invite.userId))
      await db.delete(account).where(and(eq(account.userId, invite.userId), ne(account.providerId, "credential")))
      return { status: 200 }
    }
    const signUp = createAuth(
      db,
      process.env.BETTER_AUTH_URL!,
      process.env.BETTER_AUTH_SECRET!,
      true,
    )
    const { headers, response } = await signUp.api.signUpEmail({
      body: {
        name: details.name!,
        email: details.email!,
        password: details.password,
      },
      returnHeaders: true,
    })
    if (invite.role === "admin")
      await db.update(user).set({ role: "admin" }).where(eq(user.id, response.user.id))
    return { status: 200, headers }
  } catch (error) {
    await db.update(invites).set({ usedAt: null }).where(eq(invites.id, invite.id))
    const status = (error as { statusCode?: number }).statusCode
    if (status === 422) return { status: 409 }
    if (status === 400) return { status: 400 }
    throw error
  }
}
