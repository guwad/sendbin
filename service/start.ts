import { NAME } from "../app/brand"
import { createFilesServer, createServer } from "./server"
import { filesOrigin } from "./domains"
import { auth } from "../db/runtime"
import { pendingImports } from "../db/import-index"
import { startBackups } from "./backup/jobs"
import { startMoving } from "./offload"

if (!auth()) throw Error(`Private ${NAME} configuration required`)

/** The database is updated before this starts. This only guards against running it on its own. */
async function ready() {
  for (let attempt = 0; attempt < 300; attempt++) {
    try {
      const { usageOf } = await import("../db/items")
      await usageOf()
      if (!(await pendingImports()).length) return
    } catch (error) {
      if (attempt === 299) throw error
    }
    await new Promise((done) => setTimeout(done, 1000))
  }
  throw Error("The database update did not finish")
}

async function start() {
  await ready()
  // Leaves a moment for the browser to hear that the restore is done. Docker starts Host again.
  const restart = () => void setTimeout(() => process.exit(0), 4000)
  await createServer({ restart }).listen({ host: "127.0.0.1", port: 3483 })
  if (filesOrigin()) await createFilesServer().listen({ host: process.env.HOSTNAME || "127.0.0.1", port: 3482 })
  startMoving()
  startBackups()
  console.log(`${NAME} storage listening on loopback port 3483`)
}
start().catch((error) => {
  console.error(`${NAME} storage could not start:`, error.message)
  process.exit(1)
})
