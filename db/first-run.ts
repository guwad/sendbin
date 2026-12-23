import { NAME } from "../app/brand"
import { eq } from "drizzle-orm"
import { createHmac, randomInt, timingSafeEqual } from "node:crypto"
import { createAuth } from "./auth"
import { database } from "./runtime"
import { user } from "./schema"

type Details = { code: string; name: string; email: string; password: string }
type Result = { status: number; headers?: Headers }

// Kept on globalThis because the page and the API are bundled separately.
type State = { code?: string; misses: number; busy?: Promise<unknown> }
const key = Symbol.for("host.first-run")
const state = ((globalThis as unknown as Record<symbol, State>)[key] ??= { misses: 0 })

export async function needsSetup() {
  if (!process.env.HOST_DATABASE_URL) return false
  return !(await database().select({ id: user.id }).from(user).limit(1)).length
}

/** Printed to the server log, so only someone who runs the server can claim a new install. */
export function announceCode() {
  if (state.code) return
  const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
  const part = () => Array.from({ length: 5 }, () => letters[randomInt(letters.length)]).join("")
  state.code = part() + "-" + part()
  state.misses = 0
  console.log(`${NAME} setup code: ` + state.code)
}

function matches(code: string) {
  const given = Buffer.from(code.trim().toUpperCase())
  const wanted = Buffer.from(state.code ?? "")
  if (wanted.length && given.length === wanted.length && timingSafeEqual(given, wanted)) return true
  if (++state.misses >= 20) {
    state.code = undefined
    announceCode()
  }
  return false
}

/** For restoring a backup on a new install. The storage service only listens to this process. */
export function codeAccepted(code: string) {
  return matches(code) ? setupPass() : undefined
}
export const setupPass = () =>
  createHmac("sha256", process.env.BETTER_AUTH_SECRET!).update("host-setup").digest("hex")

export async function firstRun(details: Details): Promise<Result> {
  // One at a time, so two people cannot both become the owner.
  while (state.busy) await state.busy.catch(() => {})
  const work = claim(details)
  state.busy = work
  try {
    return await work
  } finally {
    state.busy = undefined
  }
}

async function claim({ code, ...body }: Details): Promise<Result> {
  if (!(await needsSetup())) return { status: 410 }
  if (!matches(code)) return { status: 403 }
  const db = database()
  try {
    const { headers, response } = await createAuth(
      db,
      process.env.BETTER_AUTH_URL!,
      process.env.BETTER_AUTH_SECRET!,
      true,
    ).api.signUpEmail({ body, returnHeaders: true })
    await db.update(user).set({ role: "owner" }).where(eq(user.id, response.user.id))
    state.code = undefined
    return { status: 200, headers }
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 400) return { status: 400 }
    throw error
  }
}
