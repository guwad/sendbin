/** Reads a small request. Stops as soon as it is too large, so nobody can fill the memory with one. */
export async function readText(req: Request, limit = 65536): Promise<string | null> {
  if (Number(req.headers.get("content-length")) > limit) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts).toString();
    bytes += value.length;
    if (bytes > limit) {
      void reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
}
/** The same for JSON. Anything that is not an object comes back as null. */
export async function readJson(req: Request, limit?: number): Promise<any> {
  try {
    const value = JSON.parse((await readText(req, limit)) || "null");
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}
