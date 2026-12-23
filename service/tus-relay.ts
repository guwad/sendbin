export async function relayTus(request: Request, storageOrigin: string) {
  const { pathname } = new URL(request.url);
  if (!/^\/api\/tus(?:\/[a-zA-Z0-9_-]+)?$/.test(pathname))
    return new Response(null, { status: 404 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(process.env.BETTER_AUTH_URL!).origin)
    return new Response(null, { status: 403 });
  const headers = new Headers();
  for (const name of [
    "x-host-lock",
    "authorization",
    "cookie",
    "content-type",
    "tus-resumable",
    "upload-length",
    "upload-offset",
    "upload-metadata",
    "upload-defer-length",
    "upload-checksum",
  ]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const result = await fetch(storageOrigin + pathname, {
    method: request.method,
    headers,
    body: request.body,
    duplex: "half",
    signal: request.signal,
    cache: "no-store",
    redirect: "error",
  } as RequestInit);
  const output = new Headers({ "cache-control": "private, no-store" });
  result.headers.forEach((v, k) => {
    if (/^(tus-|upload-|x-host-)/.test(k)) output.set(k, v);
  });
  const location = result.headers.get("location");
  if (location)
    output.set("location", new URL(location, storageOrigin).pathname);
  return new Response(result.body, { status: result.status, headers: output });
}
