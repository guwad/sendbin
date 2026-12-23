import { SLUG } from "./brand"
import { loadBrand } from "./brand-store"

/** Headers only carry plain letters. */
const asHeader = (name: string) => name.normalize("NFKD").replace(/[^\x20-\x7e]|["\\]/g, "").trim() || SLUG
export function linkHeaders(req: Request, raw: boolean) {
  const headers = new Headers();
  // Lets the storage service count wrong passwords for each visitor.
  const header = process.env.HOST_IP_HEADER;
  const visitor = header && req.headers.get(header);
  if (visitor) headers.set("x-host-visitor", visitor.slice(0, 100));
  const known = req.headers.get("if-none-match");
  if (raw && known) headers.set("if-none-match", known);
  if (raw && req.headers.has("range"))
    headers.set("range", req.headers.get("range")!);
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Basic ")) {
    const pair = Buffer.from(auth.slice(6), "base64").toString("utf8");
    headers.set(
      "x-host-password",
      encodeURIComponent(pair.slice(pair.indexOf(":") + 1)),
    );
  }
  return headers;
}
export function challenge(token: string) {
  return new Response("Enter the link password with any username.", {
    status: 401,
    headers: {
      "WWW-Authenticate":
        `Basic realm="${asHeader(loadBrand().name)} file ${token}", charset="UTF-8"`,
      "Cache-Control": "private, no-store",
    },
  });
}
