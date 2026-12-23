import { brandSlug } from "../../brand";
import { loadBrand } from "../../brand-store";
import { readJson } from "../../body";
import { uploaderScript } from "./script";
import { auth, identity } from "../../../db/runtime";
import { resolveLinkOrigin } from "../../../service/domains";
async function manage(req: Request) {
  const api = auth()?.api;
  if (!api || !(await identity(req.headers)))
    return new Response(null, { status: 401 });
  const headers = req.headers;
  if (req.method === "GET") {
    const { apiKeys } = await api.listApiKeys({ headers });
    return Response.json(
      apiKeys.map(({ id, name, createdAt }) => ({ id, name, createdAt })),
      { headers: { "cache-control": "no-store" } },
    );
  }
  if (
    headers.get("x-host-ui") !== "1" ||
    headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin
  )
    return new Response(null, { status: 403 });
  if (req.method === "DELETE") {
    const { keyId } = (await readJson(req)) ?? {};
    if (typeof keyId !== "string") return new Response(null, { status: 400 });
    await api.deleteApiKey({ headers, body: { keyId } });
    return new Response(null, { status: 204 });
  }
  const { password, tool = "ShareX" } = (await readJson(req)) ?? {};
  const reqUrl = new URL(req.url);
  const privateOnly = reqUrl.searchParams.get("visibility") === "private";
  const requestedDomain = reqUrl.searchParams.get("domain");
  if (requestedDomain && !resolveLinkOrigin(requestedDomain)) {
    return Response.json({ error: "Unverified link domain" }, { status: 400 });
  }
  if (!["ShareX", "ShareX links", "Shell", "Flameshot"].includes(tool) ||
      (password !== undefined && typeof password !== "string"))
    return new Response(null, { status: 400 });
  const { name: site } = loadBrand();
  const slug = brandSlug();
  const name = (privateOnly ? `${site} private` : site) + (tool === "ShareX" ? "" : " " + tool);
  const direct = process.env.HOST_SHAREX_ORIGIN;
  const uploadUrl = new URL("/api/upload", direct || process.env.BETTER_AUTH_URL!);
  if (direct && (uploadUrl.protocol !== "https:" || uploadUrl.origin !== direct)) {
    return Response.json({ error: "Invalid upload origin" }, { status: 503 });
  }
  const token = await api.createApiKey({ headers, body: { name: name.slice(0, 32) } });
  for (const k of [
    "visibility",
    "domain",
    "format",
    "expires",
    "maxViews",
    "compression",
    "compressionFormat",
    "embedMode",
    "parent",
    "slug",
  ]) {
    const v = reqUrl.searchParams.get(k);
    if (v) uploadUrl.searchParams.set(k, v);
  }
  if (tool === "ShareX links") {
    const address = new URL("/api/shorten", process.env.BETTER_AUTH_URL!);
    if (requestedDomain) address.searchParams.set("domain", requestedDomain);
    return Response.json(
      {
        Name: `${site} links`,
        Version: "14.1.0",
        DestinationType: "URLShortener",
        RequestMethod: "POST",
        RequestURL: address.href,
        Headers: { Authorization: "Bearer " + token.key },
        Body: "JSON",
        Data: JSON.stringify({ url: "{input}" }),
        URL: "{json:url}",
      },
      { headers: { "cache-control": "no-store", "Content-Disposition": `attachment; filename="${slug}-links.sxcu"` } },
    );
  }
  if (tool !== "ShareX") {
    const headers: Record<string, string> = { Authorization: "Bearer " + token.key };
    if (password) headers["X-Host-Lock"] = encodeURIComponent(password);
    return new Response(uploaderScript(uploadUrl.href, headers, tool === "Flameshot",
      direct ? undefined : new URL("/api/tus", process.env.BETTER_AUTH_URL!).href), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${slug}-${tool.toLowerCase()}.sh"`,
      },
    });
  }
  return Response.json(
    {
      Name: requestedDomain ? `${name} (${requestedDomain})` : name,
      Version: "14.1.0",
      DestinationType: "ImageUploader, FileUploader",
      RequestMethod: "POST",
      RequestURL: uploadUrl.href,
      Headers: {
        ...(password ? { "X-Host-Lock": encodeURIComponent(password) } : {}),
        Authorization: "Bearer " + token.key,
      },
      Body: "MultipartFormData",
      FileFormName: "file",
      URL: "{json:url}",
    },
    {
      headers: {
        "cache-control": "no-store",
        "Content-Disposition": `attachment; filename="${slug}.sxcu"`,
      },
    },
  );
}
export { manage as GET, manage as POST, manage as DELETE };
