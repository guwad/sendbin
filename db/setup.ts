import { NAME } from "../app/brand"
import { Pool } from "pg"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as schema from "./schema"
import { createAuth } from "./auth"
async function setup() {
  const {
    HOST_DATABASE_URL,
    BETTER_AUTH_URL,
    BETTER_AUTH_SECRET,
    HOST_OWNER_EMAIL,
    HOST_INITIAL_PASSWORD,
  } = process.env
  if (
    !HOST_DATABASE_URL ||
    !BETTER_AUTH_URL ||
    !BETTER_AUTH_SECRET ||
    BETTER_AUTH_SECRET.length < 32 ||
    !HOST_OWNER_EMAIL ||
    !HOST_INITIAL_PASSWORD ||
    HOST_INITIAL_PASSWORD.length < 14
  )
    throw Error()
  const pool = new Pool({ connectionString: HOST_DATABASE_URL, max: 1 })
  try {
    const db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: "db/migrations" })
    const existing = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .limit(1)
    if (existing.length) throw Error()
    const result = await createAuth(
      db,
      BETTER_AUTH_URL,
      BETTER_AUTH_SECRET,
      true,
    ).api.signUpEmail({
      body: {
        name: "Owner",
        email: HOST_OWNER_EMAIL,
        password: HOST_INITIAL_PASSWORD,
      },
    })
    await db.update(schema.user).set({ role: "owner" }).where(eq(schema.user.id, result.user.id))
    console.log("HOST_OWNER_ID=" + result.user.id)
  } finally {
    await pool.end()
  }
}
setup().catch(() => {
  console.error(
    `Owner setup failed. Check runtime settings and use an empty ${NAME} database.`,
  )
  process.exitCode = 1
})
