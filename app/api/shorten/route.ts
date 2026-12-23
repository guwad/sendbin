import { readJson } from "../../body";
import { keyUser } from "../../../db/runtime";
import { shorten } from "../../../db/links";
import { resolveLinkOrigin } from "../../../service/domains";

/** Shortens a link for ShareX and scripts, using an upload key. */
export async function POST(req: Request) {
  const user = process.env.HOST_DATABASE_URL && (await keyUser(req.headers.get("authorization")));
  if (!user) return new Response(null, { status: 401 });
  const data = (await readJson(req)) ?? {};
  const origin = resolveLinkOrigin(new URL(req.url).searchParams.get("domain"));
  if (!origin) return new Response(null, { status: 400 });
  const code = await shorten({ owner: user, destination: data.url, code: data.code, days: data.days });
  if (typeof code === "number") return new Response(null, { status: code });
  return Response.json({ url: origin + "/s/" + code }, { headers: { "cache-control": "no-store" } });
}
