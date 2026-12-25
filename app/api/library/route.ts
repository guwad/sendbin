import * as storage from "./storage"
import { identity } from "../../../db/runtime"
function protect(method: "GET" | "POST" | "PATCH") {
  return async (req: Request) => {
    if (!process.env.HOST_DATABASE_URL) {
      if (!(await identity(req.headers)))
        return new Response(null, { status: 401 })
      return storage[method](req)
    }
    const headers = new Headers()
    for (const name of [
      "cookie",
      "content-type",
      "content-length",
      "range",
      "origin",
      "x-host-ui","x-host-lock",
    ]) {
      const value = req.headers.get(name)
      if (value) headers.set(name, value)
    }
    const upstream = await fetch(
      "http://127.0.0.1:3483/api/library" + new URL(req.url).search,
      {
        headers,
        method,
        body: req.body,
        duplex: "half",
        redirect: "error",
        signal: req.signal,
        cache: "no-store",
      } as RequestInit,
    )
    const result = new Headers(upstream.headers)
    for (const key of ["connection", "keep-alive", "transfer-encoding"])
      result.delete(key)
    return new Response(upstream.body, {
      status: upstream.status,
      headers: result,
    })
  }
}
export const GET = protect("GET"),
  POST = protect("POST"),
  PATCH = protect("PATCH")
