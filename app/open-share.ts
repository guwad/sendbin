import { legacyLink } from "../db/items";
import { deadLink } from "./dead-link";
import { challenge, linkHeaders } from "./link-access";
import { sharePage } from "./share-page";
import { filesOrigin, resolveLinkOrigin } from "../service/domains";

const ready = (token: string) =>
  !!process.env.HOST_DATABASE_URL &&
  !!process.env.BETTER_AUTH_URL &&
  /^[a-zA-Z0-9_-]{2,64}(?:\.[a-zA-Z0-9]{1,12})?$/.test(token);
const service = "http://127.0.0.1:3483/public/";

/** Next.js also answers HEAD with these. The file must not be opened then, because nobody would read it. */
const methodOf = (req: Request) => (req.method === "HEAD" ? "HEAD" : "GET");

function passOn(result: Response) {
  const headers = new Headers(result.headers);
  for (const key of ["connection", "keep-alive", "transfer-encoding"]) headers.delete(key);
  if (!headers.has("cache-control")) headers.set("cache-control", "private,no-store");
  return headers;
}

/** Sends the browser to the separate address for files, if there is one and the link has no password. */
async function onFilesAddress(req: Request, token: string, download: boolean) {
  const files = filesOrigin();
  if (!files || req.headers.has("authorization")) return undefined;
  // Asking for the details does not count as a view.
  const about = await fetch(service + token + "?metadata", { cache: "no-store" });
  // Read, not cancelled. Next.js keeps a copy of the answer, and cancelling waits for that copy forever.
  await about.arrayBuffer();
  if (!about.ok) return undefined;
  return new Response(null, {
    status: 302,
    headers: { location: files + "/raw/" + token + (download ? "?download" : ""), "cache-control": "no-store" },
  });
}

/** The page people see when they open a shared file or folder. */
export async function openPage(req: Request, token: string) {
  if (!ready(token)) return deadLink(req);
  const query = new URL(req.url).searchParams;
  const poster = query.has("poster");
  const download = query.has("download");
  const raw = query.has("raw") || download || poster;
  if (raw && !poster) {
    const elsewhere = await onFilesAddress(req, token, download);
    if (elsewhere) return elsewhere;
  }
  const result = await fetch(
    service + token + (poster ? "?poster" : download ? "?download" : raw ? "" : "?metadata"),
    { cache: "no-store", method: raw ? methodOf(req) : "GET", headers: linkHeaders(req, raw) },
  );
  if (result.status === 401) return challenge(token);
  if (result.status >= 400) return deadLink(req, result.status);
  if (raw)
    return new Response(result.body, { headers: passOn(result), status: result.status });
  const { view, reports, theme, ...file } = await result.json();
  // The browser only plays files from the address the page is on, so other allowed domains keep their own.
  const here = req.headers.get("host");
  const page = new URL("/s/" + token, (here && resolveLinkOrigin(here)) || process.env.BETTER_AUTH_URL).href;
  // A link with a password keeps to this address, because the browser only sends it here.
  const files = req.headers.has("authorization") ? null : filesOrigin();
  return sharePage(file, files ? files + "/raw/" + token + "?raw" : page + "?raw", view, { page, theme, token: reports && !req.headers.has("authorization") ? token : undefined });
}

/** The file itself. Shown in the browser where that is safe, unless a download is asked for. */
export async function openRaw(
  req: Request,
  token: string,
  download = new URL(req.url).searchParams.has("download"),
) {
  if (!ready(token)) return deadLink(req);
  const elsewhere = await onFilesAddress(req, token, download);
  if (elsewhere) return elsewhere;
  const result = await fetch(service + token + (download ? "?download" : ""), {
    cache: "no-store",
    method: methodOf(req),
    headers: linkHeaders(req, true),
  });
  if (result.status === 401) return challenge(token);
  if (result.status >= 400 && result.status !== 416) return deadLink(req, result.status);
  const headers = passOn(result);
  if (!download && /^(image|audio|video)\/|^text\/plain/.test(headers.get("content-type") || ""))
    headers.delete("content-disposition");
  return new Response(result.body, { headers, status: result.status });
}

/** Opens an address from before an import, or returns nothing when there is none. */
export async function oldAddress(req: Request, address: string, kind: "page" | "raw" | "download" = "page") {
  if (!process.env.HOST_DATABASE_URL || address.length > 300) return undefined;
  const found = await legacyLink(address);
  if (!found) return undefined;
  if (kind === "page" && !found.direct) return openPage(req, found.token);
  return openRaw(req, found.token, kind === "download" || undefined);
}
