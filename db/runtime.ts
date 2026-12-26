import { Pool } from "pg"
let pool: Pool | undefined
export async function closePool() {
  await pool?.end()
  pool = undefined
  service = undefined
}
import { createAuth, type Providers } from "./auth"
import * as schema from "./schema"
import { drizzle } from "drizzle-orm/node-postgres"
import { eq } from "drizzle-orm"
export function providers() {
  const result: Providers = {}
  for (const key of ["discord", "google"] as const) {
    const prefix = key.toUpperCase()
    const clientId = process.env[prefix + "_CLIENT_ID"],
      clientSecret = process.env[prefix + "_CLIENT_SECRET"]
    if (clientId && clientSecret) result[key] = { clientId, clientSecret }
  }
  return result
}
let service: ReturnType<typeof createAuth> | undefined
function connect() {
  const made = new Pool({ connectionString: process.env.HOST_DATABASE_URL })
  // Without this, a database restart would stop Host. The pool opens a new connection by itself.
  made.on("error", (error) => console.error("Database connection lost:", error.message))
  // The pool does not listen while a connection is used for several steps in a row. The running step fails by itself.
  made.on("connect", (client) => client.on("error", () => {}))
  return made
}
export function database() {
  return drizzle((pool ??= connect()), { schema })
}
export function auth() {
  const {
    HOST_DATABASE_URL,
    BETTER_AUTH_URL,
    BETTER_AUTH_SECRET,
  } = process.env
  if (
    !HOST_DATABASE_URL ||
    !BETTER_AUTH_URL ||
    !BETTER_AUTH_SECRET ||
    BETTER_AUTH_SECRET.length < 32
  )
    return null
  return (service ??= createAuth(
    database(),
    BETTER_AUTH_URL,
    BETTER_AUTH_SECRET,
    false,
    providers(),
  ))
}
/** Sign-in is set up again on next use, for example with a new name. */
export function forgetAuth() {
  service = undefined
}
/** Resolves an upload key to the user it belongs to. */
export async function keyUser(authorization?: string | null) {
  const key = authorization?.match(/^Bearer ([^ ]+)$/)?.[1]
  if (!key) return null
  const result = await auth()?.api.verifyApiKey({
    body: { key, permissions: { files: ["upload"] } },
  })
  if (!result?.valid || !result.key) return null
  const [owner] = await database()
    .select({ disabled: schema.user.disabled })
    .from(schema.user)
    .where(eq(schema.user.id, result.key.referenceId))
  return owner && !owner.disabled ? result.key.referenceId : null
}
export async function identity(headers: Headers) {
  const instance = auth()
  if (!instance) {
    if (
      process.env.HOST_LOCAL_DEMO === "1" &&
      !process.env.HOST_DATABASE_URL &&
      /^(host\.localhost|localhost|127\.0\.0\.1):3481$/.test(
        headers.get("host") || "",
      )
    )
      return { id: "demo", name: "Demo", demo: true, admin: true, owner: true }
    return null
  }
  const session = await instance.api.getSession({ headers })
  return session && !session.user.disabled
    ? {
        id: session.user.id,
        name: session.user.name,
        demo: false,
        admin: ["owner", "admin"].includes(session.user.role ?? ""),
        owner: session.user.role === "owner",
      }
    : null
}
