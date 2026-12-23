export async function POST(req: Request) {
  if (!process.env.HOST_DATABASE_URL || !req.headers.get("authorization"))
    return new Response(null, { status: 401 });
  const headers = new Headers();
  for (const name of ["authorization", "x-host-lock", "content-type"]) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  const r = await fetch(
    "http://127.0.0.1:3483/api/upload" + new URL(req.url).search,
    {
      method: "POST",
      headers,
      body: req.body,
      duplex: "half",
      signal: req.signal,
      redirect: "error",
    } as RequestInit,
  );
  return new Response(r.body, {
    status: r.status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}
