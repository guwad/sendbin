import { auth } from "../../../../db/runtime"
import { readText } from "../../../body"

/** Checking a password takes real work, so only a few happen at once and the rest wait their turn. */
let checking = 0
const waiting: (() => void)[] = []

async function handle(req: Request) {
  const service = auth()
  if (!service) return new Response(null, { status: 503 })
  if (req.method === "GET") return service.handler(req)
  const body = await readText(req)
  if (body === null) return new Response(null, { status: 413 })
  const copy = new Request(req.url, { method: req.method, headers: req.headers, body })
  if (!/\/(sign-in|two-factor|change-password)/.test(new URL(req.url).pathname)) return service.handler(copy)
  if (checking >= 4) {
    if (waiting.length >= 40) return new Response(null, { status: 429 })
    await new Promise<void>((next) => waiting.push(next))
  }
  checking++
  try {
    return await service.handler(copy)
  } finally {
    checking--
    waiting.shift()?.()
  }
}
export { handle as GET, handle as POST }
