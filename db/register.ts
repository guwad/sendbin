import { count, eq } from "drizzle-orm"
import { createAuth } from "./auth"
import { record } from "./events"
import { needsSetup } from "./first-run"
import { database } from "./runtime"
import { user } from "./schema"

/** Creates an account without an invite. When it has to be approved, it cannot be used until then. */
export async function register(
  details: { name: string; email: string; password: string },
  ask: boolean,
): Promise<{ status: number; headers?: Headers }> {
  // The first account belongs to whoever has the setup code.
  if (await needsSetup()) return { status: 404 }
  const db = database()
  const email = details.email.toLowerCase()
  const taken = async () => (await db.select({ id: user.id }).from(user).where(eq(user.email, email)))[0]
  if (await taken()) return { status: 409 }
  if (ask) {
    const [{ waiting }] = await db.select({ waiting: count() }).from(user).where(eq(user.pending, true))
    if (waiting >= 100) return { status: 429 }
  }
  try {
    const { headers } = await createAuth(db, process.env.BETTER_AUTH_URL!, process.env.BETTER_AUTH_SECRET!, ask ? "pending" : true)
      .api.signUpEmail({ body: details, returnHeaders: true })
    if (!ask) return { status: 200, headers }
    const made = await taken()
    if (made) await record(db, { user: made.id, kind: "asked" })
    return { status: 202 }
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode
    if (status === 422) return { status: 409 }
    if (status === 400) return { status: 400 }
    throw error
  }
}
export async function countWaiting() {
  const [{ waiting }] = await database().select({ waiting: count() }).from(user).where(eq(user.pending, true))
  return waiting
}
