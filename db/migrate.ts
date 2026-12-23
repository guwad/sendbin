import { NAME } from "../app/brand"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { importIndexes } from "./import-index"
import { closePool, database } from "./runtime"

async function run() {
  if (!process.env.HOST_DATABASE_URL) throw Error(`Missing ${NAME} database`)
  try {
    // The database may still be starting, for example after the server reboots.
    for (let attempt = 1; ; attempt++) {
      try {
        await database().execute("select 1")
        break
      } catch (error) {
        if (attempt === 60) throw error
        await new Promise((done) => setTimeout(done, 1000))
      }
    }
    await migrate(database(), { migrationsFolder: "db/migrations" })
    await importIndexes()
  } finally {
    await closePool()
  }
}
run().catch((error) => {
  console.error(`${NAME} database update failed:`, error.cause?.message ?? error.message)
  process.exitCode = 1
})
