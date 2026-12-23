import { readText } from "./body";

/** Passes a request on to the storage service, which checks who is asking. */
export async function toService(req: Request, path: string, extra: Record<string, string> = {}, body?: string) {
  if (!process.env.HOST_DATABASE_URL) return new Response(null, { status: 404 });
  const headers = new Headers({ "content-type": "application/json", ...extra });
  for (const name of ["cookie", "origin", "x-host-ui"]) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  const sent = req.method === "POST" ? (body ?? (await readText(req, 1048576))) : undefined;
  if (sent === null) return new Response(null, { status: 413 });
  const result = await fetch("http://127.0.0.1:3483" + path + new URL(req.url).search, {
    method: req.method,
    headers,
    body: sent,
    cache: "no-store",
  });
  return new Response(result.status === 204 ? null : result.body, {
    status: result.status,
    headers: { "content-type": "application/json", "cache-control": "private, no-store" },
  });
}
